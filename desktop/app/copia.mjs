// Backup e restauração do CRM Imob instalado.
//
// O backup é um arquivo só (.crmbackup) com a pasta de dados inteira: o banco, os arquivos
// enviados e os segredos da instalação. É feito com o CRM desligado, para sair inteiro.
//
// Ele sai cifrado com uma senha que a pessoa escolhe (AES-256-GCM, chave tirada da senha por
// scrypt). É o arquivo que vai para HD externo, nuvem e pen drive: aberto, entregaria todos os
// clientes a quem o achasse. Sem a senha não há como abrir, nem por nós. Backup antigo, sem
// senha (.tar.gz), continua sendo restaurado.
//
// Restaurar troca a pasta de dados pela do backup; a pasta que estava em uso não é apagada,
// fica ao lado, com a data, para o caso de a restauração ter sido um engano.
//
// Limite: o backup volta em computador do mesmo tipo em que foi feito (Mac com chip da
// Apple para Mac com chip da Apple, Windows para Windows) e na mesma versão do banco.
//
// Este arquivo não depende do Electron: as funções recebem os caminhos e podem ser testadas
// com o Node (desktop/testes/copia.sh e copia-de-pasta.mjs).

import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";

const FORA_DO_BACKUP = ["logs", "em-execucao.json", path.join("banco", "postmaster.pid")];
const MARCA = "crm-imob-backup.json";

// Cabeçalho do arquivo cifrado: 8 bytes de identificação, 16 de sal e 12 de vetor inicial.
// No fim, 16 bytes que provam que nada foi trocado no caminho.
const ASSINATURA = Buffer.from("CRMIMOB1");
const CABECALHO = ASSINATURA.length + 16 + 12;
const PROVA = 16;
const CUSTO = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };

export const SENHA_MINIMA = 10;

const chaveDaSenha = (senha, sal) => crypto.scryptSync(senha.normalize("NFC"), sal, 32, CUSTO);

/** Diz se o arquivo é um backup com senha. */
export function temSenha(arquivo) {
  const leitor = fs.openSync(arquivo, "r");
  try {
    const inicio = Buffer.alloc(ASSINATURA.length);
    fs.readSync(leitor, inicio, 0, inicio.length, 0);
    return inicio.equals(ASSINATURA);
  } finally {
    fs.closeSync(leitor);
  }
}

/** Abre um backup com senha em `destino`. Só devolve se a senha é a certa e o arquivo está inteiro. */
async function abrirCifrado(arquivo, senha, destino) {
  const tamanho = fs.statSync(arquivo).size;
  if (tamanho <= CABECALHO + PROVA) throw new Error("o backup está incompleto.");
  const leitor = fs.openSync(arquivo, "r");
  const inicio = Buffer.alloc(CABECALHO);
  const prova = Buffer.alloc(PROVA);
  fs.readSync(leitor, inicio, 0, CABECALHO, 0);
  fs.readSync(leitor, prova, 0, PROVA, tamanho - PROVA);
  fs.closeSync(leitor);
  const sal = inicio.subarray(ASSINATURA.length, ASSINATURA.length + 16);
  const decifra = crypto.createDecipheriv("aes-256-gcm", chaveDaSenha(senha, sal), inicio.subarray(ASSINATURA.length + 16));
  decifra.setAAD(inicio);
  decifra.setAuthTag(prova);
  try {
    await pipeline(
      fs.createReadStream(arquivo, { start: CABECALHO, end: tamanho - PROVA - 1 }),
      decifra,
      fs.createWriteStream(destino, { mode: 0o600 }),
    );
  } catch (erro) {
    fs.rmSync(destino, { force: true });
    if (erro.code) throw erro; // disco cheio, arquivo sumiu
    throw new Error("a senha não abre este backup, ou o arquivo está danificado.");
  }
}

// O tar do próprio sistema, pelo caminho inteiro. Pelo nome, o Windows pegaria o primeiro que
// achasse, inclusive um posto por outra pessoa numa pasta qualquer; o que vem com o Git, por
// exemplo, lê "C:" como nome de outro computador.
const TAR =
  process.platform === "win32" ? path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe")
  : process.platform === "darwin" ? "/usr/bin/tar"
  : "tar";

/** Roda o tar dentro de `pasta`, lendo `arquivo` pela entrada: nenhum caminho passa pela linha de comando. */
function tar(argumentos, arquivo, pasta) {
  const leitor = fs.openSync(arquivo, "r");
  let resultado;
  try {
    resultado = spawnSync(TAR, argumentos, { cwd: pasta, encoding: "utf8", windowsHide: true, stdio: [leitor, "pipe", "pipe"] });
  } finally {
    fs.closeSync(leitor);
  }
  if (resultado.error) throw new Error(`não consegui rodar o tar: ${resultado.error.message}`);
  if (resultado.status !== 0) throw new Error((resultado.stderr || "o tar falhou").trim().slice(-400));
  return resultado.stdout;
}

function carimbo(data = new Date()) {
  const dois = (n) => String(n).padStart(2, "0");
  return `${data.getFullYear()}-${dois(data.getMonth() + 1)}-${dois(data.getDate())}-${dois(data.getHours())}${dois(data.getMinutes())}`;
}

export function nomeDoBackup(data = new Date()) {
  return `CRM-Imob-backup-${carimbo(data)}.crmbackup`;
}

/** Diz se a pasta de dados está em uso (o banco ligado deixa um arquivo de trava). */
export function emUso(dados) {
  return fs.existsSync(path.join(dados, "banco", "postmaster.pid"));
}

/**
 * Grava o backup de `dados` em `destino`, cifrado com `senha`. O CRM tem de estar desligado.
 * Devolve o tamanho do arquivo em bytes.
 */
export async function criarBackup(dados, destino, senha, versao = "") {
  if (typeof senha !== "string" || senha.length < SENHA_MINIMA) {
    throw new Error(`a senha do backup precisa de pelo menos ${SENHA_MINIMA} caracteres.`);
  }
  if (!fs.existsSync(path.join(dados, "config.json")) || !fs.existsSync(path.join(dados, "banco", "PG_VERSION"))) {
    throw new Error("a pasta de dados ainda não tem um CRM para guardar.");
  }
  if (emUso(dados)) throw new Error("o CRM está ligado. O backup é feito com ele desligado.");

  const banco = fs.readFileSync(path.join(dados, "banco", "PG_VERSION"), "utf8").trim();
  fs.writeFileSync(
    path.join(dados, MARCA),
    JSON.stringify({ feitoEm: new Date().toISOString(), versao, banco, sistema: process.platform, processador: process.arch }, null, 2),
  );
  const parcial = `${destino}.incompleto`;
  fs.rmSync(parcial, { force: true });
  try {
    const sal = crypto.randomBytes(16);
    const vetor = crypto.randomBytes(12);
    const inicio = Buffer.concat([ASSINATURA, sal, vetor]);
    const cifra = crypto.createCipheriv("aes-256-gcm", chaveDaSenha(senha, sal), vetor);
    cifra.setAAD(inicio);
    fs.writeFileSync(parcial, inicio, { mode: 0o600 });
    // O pacote passa direto do tar para a cifra: nenhuma cópia aberta fica no disco.
    const pacote = spawn(
      TAR,
      ["-czf", "-", ...FORA_DO_BACKUP.flatMap((caminho) => ["--exclude", `./${caminho.split(path.sep).join("/")}`]), "."],
      { cwd: dados, stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
    );
    let queixa = "";
    pacote.stderr.on("data", (d) => (queixa = `${queixa}${d}`.slice(-400)));
    const fim = new Promise((resolve, reject) => {
      pacote.on("error", (erro) => reject(new Error(`não consegui rodar o tar: ${erro.message}`)));
      pacote.on("close", (codigo) => (codigo === 0 ? resolve() : reject(new Error(queixa.trim() || "o tar falhou"))));
    });
    await Promise.all([pipeline(pacote.stdout, cifra, fs.createWriteStream(parcial, { flags: "a" })), fim]);
    fs.appendFileSync(parcial, cifra.getAuthTag());
    fs.renameSync(parcial, destino);
  } finally {
    fs.rmSync(parcial, { force: true });
    fs.rmSync(path.join(dados, MARCA), { force: true });
  }
  return fs.statSync(destino).size;
}

/** Lê a ficha de um pacote já aberto, sem restaurar. Erro se o arquivo não for um backup do CRM Imob. */
function lerPacote(arquivo) {
  let ficha;
  try {
    ficha = JSON.parse(tar(["-xzOf", "-", `./${MARCA}`], arquivo, path.dirname(arquivo)));
  } catch {
    throw new Error("este arquivo não é um backup do CRM Imob, ou está danificado.");
  }
  try {
    // Pergunta só pelos dois: a lista inteira, com milhares de fotos, não caberia na resposta.
    tar(["-tzf", "-", "./config.json", "./banco/PG_VERSION"], arquivo, path.dirname(arquivo));
  } catch {
    throw new Error("o backup está incompleto: falta o banco ou a configuração.");
  }
  return ficha;
}

/**
 * Abre e confere um backup, com ou sem senha. Devolve a ficha e o caminho do pacote aberto.
 * Quem chama avisa com `descartar()` quando terminar: o pacote aberto não fica no disco.
 */
export async function abrirBackup(dados, arquivo, senha) {
  const cifrado = temSenha(arquivo);
  const aberto = cifrado ? `${dados}.abrindo-backup` : arquivo;
  const descartar = () => {
    if (cifrado) fs.rmSync(aberto, { force: true });
  };
  try {
    if (cifrado) await abrirCifrado(arquivo, senha ?? "", aberto);
    return { ficha: lerPacote(aberto), pacote: aberto, descartar };
  } catch (erro) {
    descartar();
    throw erro;
  }
}

/**
 * Troca a pasta de dados pela do backup aberto por `abrirBackup`. O CRM tem de estar desligado.
 * Devolve o caminho onde ficou guardada a pasta que estava em uso (ou null se não havia).
 */
export function restaurarBackup(dados, { ficha, pacote: arquivo }) {
  if (ficha.sistema !== process.platform || ficha.processador !== process.arch) {
    throw new Error(`este backup foi feito em outro tipo de computador (${ficha.sistema}, ${ficha.processador}) e não abre neste (${process.platform}, ${process.arch}).`);
  }
  if (emUso(dados)) throw new Error("o CRM está ligado. A restauração é feita com ele desligado.");

  const nova = `${dados}.restaurando`;
  fs.rmSync(nova, { recursive: true, force: true });
  fs.mkdirSync(nova, { recursive: true });
  try {
    tar(["-xzf", "-"], arquivo, nova);
    fs.rmSync(path.join(nova, MARCA), { force: true });
    if (!fs.existsSync(path.join(nova, "config.json")) || !fs.existsSync(path.join(nova, "banco", "PG_VERSION"))) {
      throw new Error("o backup não trouxe o banco ou a configuração.");
    }
    // O banco só abre se a pasta dele for só do dono; o resto também não é para outros usuários.
    if (process.platform !== "win32") for (const pasta of [nova, path.join(nova, "banco")]) fs.chmodSync(pasta, 0o700);
    // Os ajustes do banco voltam ao de fábrica: num arquivo adulterado, seriam o jeito de mandar o
    // banco rodar um programa. O CRM passa os dele na linha de comando.
    fs.writeFileSync(path.join(nova, "banco", "postgresql.auto.conf"), "");
  } catch (erro) {
    fs.rmSync(nova, { recursive: true, force: true });
    throw erro;
  }

  let guardada = null;
  if (fs.existsSync(dados)) {
    guardada = `${dados}.antes-de-restaurar-${carimbo()}`;
    fs.renameSync(dados, guardada);
  }
  try {
    fs.renameSync(nova, dados);
  } catch (erro) {
    // Não deu para pôr a restaurada no lugar: devolve a que estava.
    if (guardada) fs.renameSync(guardada, dados);
    fs.rmSync(nova, { recursive: true, force: true });
    throw erro;
  }
  return guardada;
}
