// Prova do backup e da restauração em qualquer sistema, sobre uma pasta de dados já pronta.
//
//   node desktop/testes/copia-de-pasta.mjs <pasta de dados com o CRM desligado> <pasta de trabalho>
//
// Copia os dados para <pasta de trabalho>/João da Silva/dados (nome com acento e espaço, como o de
// muito usuário de Windows), junta milhares de arquivos, faz o backup, estraga, restaura e compara
// arquivo por arquivo. A pasta restaurada fica lá, para o motor ser ligado nela em seguida.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { abrirBackup, criarBackup, restaurarBackup } from "../app/copia.mjs";

const [origem, trabalho] = process.argv.slice(2);
if (!origem || !trabalho) throw new Error("uso: copia-de-pasta.mjs <dados> <pasta de trabalho>");
const casa = path.join(path.resolve(trabalho), "João da Silva");
const dados = path.join(casa, "dados");
const destino = path.join(casa, "Cópia de segurança.crmbackup");
const senha = crypto.randomBytes(12).toString("hex");
let falhas = 0;
const t = (nome, certo, detalhe = "") => {
  if (!certo) falhas++;
  console.log(`  ${certo ? "ok  " : "FALHOU"} ${nome}${certo || !detalhe ? "" : ` (${detalhe})`}`);
};
const recusa = async (tarefa) => {
  try {
    await tarefa();
    return "";
  } catch (erro) {
    return erro.message;
  }
};
/** Caminho e resumo de cada arquivo, menos o que o backup deixa de fora e o que a restauração zera. */
function retrato(pasta) {
  const mapa = new Map();
  for (const item of fs.readdirSync(pasta, { recursive: true, withFileTypes: true })) {
    if (!item.isFile()) continue;
    const inteiro = path.join(item.parentPath, item.name);
    const nome = path.relative(pasta, inteiro).split(path.sep).join("/");
    if (/^logs\/|^em-execucao\.json$|^banco\/(postmaster\.pid|postgresql\.auto\.conf)$/.test(nome)) continue;
    mapa.set(nome, crypto.createHash("sha256").update(fs.readFileSync(inteiro)).digest("hex"));
  }
  return mapa;
}

fs.rmSync(casa, { recursive: true, force: true });
fs.cpSync(origem, dados, { recursive: true });
const fotos = path.join(dados, "arquivos", "prova-de-volume", "pasta-com-nome-comprido-como-os-do-servico-de-arquivos");
fs.mkdirSync(fotos, { recursive: true });
for (let i = 0; i < 9000; i++) fs.writeFileSync(path.join(fotos, `${String(i).padStart(6, "0")}-${"f".repeat(40)}.jpg`), String(i));
const antes = retrato(dados);

const tamanho = await criarBackup(dados, destino, senha, "prova");
t(`backup gravado: ${antes.size} arquivos em ${Math.round(tamanho / 1048576)} MB`, tamanho > 1048576);
t("não deixa resto na pasta de dados", !fs.existsSync(path.join(dados, "crm-imob-backup.json")) && !fs.existsSync(`${destino}.incompleto`));
const naSenha = /a senha não abre/;
t("senha errada é recusada", naSenha.test(await recusa(() => abrirBackup(dados, destino, `${senha}x`))));
const mexido = `${destino}.mexido`;
const bytes = fs.readFileSync(destino);
bytes[bytes.length >> 1] ^= 1;
fs.writeFileSync(mexido, bytes);
t("arquivo adulterado é recusado", naSenha.test(await recusa(() => abrirBackup(dados, mexido, senha))));
fs.rmSync(mexido);
t("nenhuma cópia aberta sobra", !fs.existsSync(`${dados}.abrindo-backup`));

fs.rmSync(fotos, { recursive: true });
fs.writeFileSync(path.join(dados, "config.json"), "{}");
const aberto = await abrirBackup(dados, destino, senha);
t("a ficha diz de que computador veio", aberto.ficha.sistema === process.platform && aberto.ficha.versao === "prova");
const guardada = restaurarBackup(dados, aberto);
aberto.descartar();
t("os dados que estavam em uso ficam guardados ao lado", fs.readFileSync(path.join(guardada, "config.json"), "utf8") === "{}");
const depois = retrato(dados);
const diferentes = [...antes].filter(([nome, resumo]) => depois.get(nome) !== resumo).map(([nome]) => nome);
t("tudo volta idêntico", diferentes.length === 0 && depois.size === antes.size, `${depois.size} de ${antes.size}; ${diferentes.slice(0, 3)}`);
t("nenhuma cópia aberta sobra depois de restaurar", !fs.existsSync(`${dados}.abrindo-backup`) && !fs.existsSync(`${dados}.restaurando`));
fs.rmSync(guardada, { recursive: true, force: true });

console.log(`\nRESUMO: backup em pasta com acento, ${falhas} falha(s).`);
process.exit(falhas === 0 ? 0 : 1);
