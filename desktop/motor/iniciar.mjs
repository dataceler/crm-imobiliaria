#!/usr/bin/env node
// Motor do CRM Imob sem Docker.
//
// Sobe, como programas comuns, tudo de que o CRM precisa: o banco, o login,
// a API do banco, os arquivos e o próprio sistema. Na frente fica um
// "porteiro", que atende em um endereço só e encaminha cada pedido à peça
// certa. É o que o aplicativo de instalar roda por dentro; também dá para
// rodar à mão, para testar:
//
//   node desktop/motor/iniciar.mjs --dados ~/crm-imob-dados --porta 4810
//
// Opções (ou variáveis de ambiente):
//   --dados  CRM_DADOS   pasta onde ficam o banco, os arquivos e os segredos
//   --porta  CRM_PORTA   porta em que o CRM atende (padrão 4810)
//   --rede   CRM_REDE    "local" (só este computador, padrão) ou "todos" (rede)
//   --pecas  CRM_PECAS   pasta com os programas (padrão: desktop/vendor/<sistema>)
//   --sistema CRM_SISTEMA pasta do sistema construído (padrão: next-desktop/standalone)
//   --migracoes CRM_MIGRACOES pasta das migrações (padrão: supabase/migrations)
//   --nomes  CRM_NOMES   nomes a mais pelos quais o CRM atende, separados por vírgula (túnel, por exemplo)
//   --controle CRM_CONTROLE "entrada": fecha quando recebe "sair" ou a entrada se fecha
//
// Nunca imprime segredo. Os segredos ficam em <dados>/config.json (só o dono lê).

import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { certificadoDaRede } from "./certificado.mjs";
import { CHAVE_PUBLICA_FIXA, criarPorteiro, girarRegistro } from "./porteiro.mjs";
import { criarTempoReal } from "./tempo-real.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(AQUI, "..", "..");
const WINDOWS = process.platform === "win32";
const EXE = WINDOWS ? ".exe" : "";

function opcao(nome, env, padrao) {
  const i = process.argv.indexOf(`--${nome}`);
  if (i !== -1 && process.argv[i + 1]) return process.argv[i + 1];
  return process.env[env] ?? padrao;
}

const DADOS = path.resolve(opcao("dados", "CRM_DADOS", path.join(os.homedir(), "CRM Imob")));
const PORTA = Number(opcao("porta", "CRM_PORTA", "4810"));
const REDE = opcao("rede", "CRM_REDE", "local");
const PECAS = path.resolve(
  opcao("pecas", "CRM_PECAS", path.join(RAIZ, "desktop", "vendor", `${process.platform}-${process.arch}`)),
);
const SISTEMA = path.resolve(opcao("sistema", "CRM_SISTEMA", path.join(RAIZ, "next-desktop", "standalone")));
const MIGRACOES = path.resolve(opcao("migracoes", "CRM_MIGRACOES", path.join(RAIZ, "supabase", "migrations")));
const NOMES_EXTRAS = opcao("nomes", "CRM_NOMES", "").split(",").map((n) => n.trim().toLowerCase()).filter(Boolean);
const NODE = opcao("node", "CRM_NODE", process.execPath);

const PG = path.join(PECAS, "postgres", "bin");
// No Windows, as bibliotecas de que as peças precisam ficam na pasta do banco.
const CAMINHO = [PG, path.join(PECAS, "postgres", "lib"), process.env.PATH ?? ""].join(path.delimiter);
const LOGS = path.join(DADOS, "logs");
const EM_EXECUCAO = path.join(DADOS, "em-execucao.json");
const filhos = [];
let encerrando = false;
let noAr = false;

// Tudo o que o motor e as peças criarem só o dono do computador lê.
if (!WINDOWS) process.umask(0o077);

function dizer(texto) {
  process.stdout.write(`${texto}\n`);
}

/** Erro que interrompe a subida. Quem chama `abortar` não segue adiante. */
class Falha extends Error {}

function abortar(texto) {
  throw new Falha(texto);
}

/** Para avisos que chegam fora da sequência (um programa que morreu, por exemplo). */
function falhar(texto) {
  if (encerrando) return;
  process.stderr.write(`ERRO: ${texto}\n`);
  encerrar(1);
}

// ---------------------------------------------------------------- segredos

function base64url(valor) {
  return Buffer.from(valor).toString("base64url");
}

/** Chave da API (JWT HS256) para um papel, assinada com o segredo desta instalação. */
function chaveDaApi(papel, segredo) {
  const agora = Math.floor(Date.now() / 1000);
  const corpo = `${base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }))}.${base64url(
    JSON.stringify({ role: papel, iss: "crm-imob", iat: agora, exp: agora + 20 * 365 * 24 * 3600 }),
  )}`;
  const assinatura = crypto.createHmac("sha256", segredo).update(corpo).digest("base64url");
  return `${corpo}.${assinatura}`;
}

function carregarConfig() {
  fs.mkdirSync(DADOS, { recursive: true, mode: 0o700 });
  fs.mkdirSync(LOGS, { recursive: true, mode: 0o700 });
  if (!WINDOWS) {
    // Instalação de antes desta regra: fecha a pasta para outros usuários do computador.
    for (const pasta of [DADOS, LOGS]) fs.chmodSync(pasta, 0o700);
  }
  const arquivo = path.join(DADOS, "config.json");
  if (fs.existsSync(arquivo)) return JSON.parse(fs.readFileSync(arquivo, "utf8"));

  const segredoJwt = crypto.randomBytes(48).toString("base64url");
  const config = {
    criadoEm: new Date().toISOString(),
    senhaDoBanco: crypto.randomBytes(24).toString("base64url"),
    segredoJwt,
    chavePublica: chaveDaApi("anon", segredoJwt),
    chaveDeServico: chaveDaApi("service_role", segredoJwt),
    chaveDeCifra: crypto.randomBytes(32).toString("hex"),
    segredoDoAgendador: crypto.randomBytes(32).toString("base64url"),
  };
  fs.writeFileSync(arquivo, JSON.stringify(config, null, 2), { mode: 0o600 });
  return config;
}

// ------------------------------------------------------------------ portas

function portaLivre() {
  return new Promise((resolve, reject) => {
    const servidor = net.createServer();
    servidor.unref();
    servidor.on("error", reject);
    servidor.listen(0, "127.0.0.1", () => {
      const { port } = servidor.address();
      servidor.close(() => resolve(port));
    });
  });
}

function portaOcupada(porta) {
  return new Promise((resolve) => {
    const s = net.connect({ port: porta, host: "127.0.0.1" });
    s.once("connect", () => {
      s.destroy();
      resolve(true);
    });
    s.once("error", () => resolve(false));
  });
}

async function esperar(nome, teste, segundos = 60) {
  const limite = Date.now() + segundos * 1000;
  let ultimo = "";
  while (Date.now() < limite) {
    if (encerrando) abortar(`${nome} não chegou a subir.`);
    try {
      if (await teste()) return;
    } catch (erro) {
      ultimo = String(erro?.message ?? erro);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  abortar(`${nome} não respondeu em ${segundos} s. ${ultimo} Veja os registros em ${LOGS}.`);
}

async function responde(url) {
  const resposta = await fetch(url, { signal: AbortSignal.timeout(2000) });
  return resposta.status < 500;
}

// ----------------------------------------------------------------- filhos

function iniciar(nome, comando, argumentos, opcoes = {}) {
  if (encerrando) abortar("a subida foi interrompida.");
  girarRegistro(path.join(LOGS, `${nome}.log`));
  const registro = fs.openSync(path.join(LOGS, `${nome}.log`), "a", 0o600);
  const filho = spawn(comando, argumentos, {
    cwd: opcoes.cwd,
    env: { ...opcoes.env },
    stdio: ["ignore", registro, registro],
    windowsHide: true,
  });
  filho.on("error", (erro) => falhar(`não consegui iniciar ${nome}: ${erro.message}`));
  filho.on("exit", (codigo) => {
    if (!encerrando) falhar(`${nome} parou sozinho (código ${codigo}). Veja ${path.join(LOGS, `${nome}.log`)}.`);
  });
  filhos.push({ nome, filho, parar: opcoes.parar });
  return filho;
}

function rodar(comando, argumentos, opcoes = {}) {
  const resultado = spawnSync(comando, argumentos, {
    encoding: "utf8",
    env: { ...opcoes.env },
    input: opcoes.entrada,
    cwd: opcoes.cwd,
    windowsHide: true,
    // Programa que deixa outro rodando (o pg_ctl, com o banco) prenderia a saída para sempre.
    stdio: opcoes.semSaida ? "ignore" : "pipe",
  });
  if (resultado.error) throw resultado.error;
  return resultado;
}

function encerrar(codigo = 0) {
  if (encerrando) return;
  encerrando = true;
  // Só o próprio: um segundo motor que desistiu de abrir não apaga a ficha do que está ligado.
  if (noAr) fs.rmSync(EM_EXECUCAO, { force: true });
  for (const { filho, parar } of [...filhos].reverse()) {
    try {
      if (parar) parar();
      else filho?.kill(WINDOWS ? undefined : "SIGTERM");
    } catch {
      // já parou
    }
  }
  setTimeout(() => process.exit(codigo), WINDOWS ? 4000 : 2500).unref();
}

process.on("SIGINT", () => encerrar(0));
process.on("SIGTERM", () => encerrar(0));
// Defeito não previsto: fecha com limpeza. Sem isto o banco ficaria ligado sozinho e o CRM não
// abriria mais até reiniciar o computador.
process.on("uncaughtException", (erro) => falhar(`defeito no motor: ${erro?.stack ?? erro}`));
process.on("unhandledRejection", (erro) => registrarNoMotor(`promessa recusada: ${erro?.stack ?? erro}`));

function registrarNoMotor(texto) {
  try {
    fs.appendFileSync(path.join(LOGS, "motor.log"), `${new Date().toISOString()} ${texto}\n`, { mode: 0o600 });
  } catch {
    // sem lugar para registrar; segue
  }
}

// Com "--controle entrada" quem manda fechar é o aplicativo, pela entrada padrão: a palavra
// "sair", ou a entrada se fechando (o aplicativo morreu). É o jeito de fechar com limpeza no
// Windows, que não tem os sinais do Unix, e de nunca deixar o banco rodando sozinho.
if (opcao("controle", "CRM_CONTROLE", "") === "entrada") {
  process.stdin.on("data", (dados) => {
    if (String(dados).includes("sair")) encerrar(0);
  });
  process.stdin.on("end", () => encerrar(0));
  process.stdin.resume();
}

// -------------------------------------------------------------------- banco

function ambienteDoBanco(config, usuario) {
  return {
    PATH: CAMINHO,
    PGPASSWORD: config.senhaDoBanco,
    PGUSER: usuario,
    PGHOST: "127.0.0.1",
    PGDATABASE: "postgres",
    PGCLIENTENCODING: "UTF8",
    LC_ALL: "C",
  };
}

function psql(config, portaDoBanco, usuario, argumentos, entrada) {
  return rodar(path.join(PG, `psql${EXE}`), ["-X", "-q", "-v", "ON_ERROR_STOP=1", "-p", String(portaDoBanco), ...argumentos], {
    env: ambienteDoBanco(config, usuario),
    entrada,
  });
}

function processoVivo(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (erro) {
    return erro.code === "EPERM";
  }
}

/**
 * O CRM caiu da última vez (queda de luz, processo morto) e deixou o banco ligado? Desliga com
 * limpeza antes de ligar de novo. Se outro motor está mesmo usando estes dados, não mexe e avisa.
 */
async function recolherBancoSozinho(pasta) {
  if (!fs.existsSync(path.join(pasta, "postmaster.pid"))) return;
  try {
    const anterior = JSON.parse(fs.readFileSync(EM_EXECUCAO, "utf8"));
    if (anterior.pid !== process.pid && processoVivo(anterior.pid) && (await portaOcupada(anterior.porta))) {
      abortar("estes dados já estão em uso por outro CRM Imob aberto neste computador.");
    }
  } catch (erro) {
    if (erro instanceof Falha) throw erro;
  }
  rodar(path.join(PG, `pg_ctl${EXE}`), ["stop", "-D", pasta, "-m", "fast", "-w", "-t", "30"], { env: { PATH: CAMINHO, LC_ALL: "C", TZ: "UTC" }, semSaida: true });
}

/**
 * O criador do banco escreve o caminho dos próprios modelos dentro de um comando em UTF-8, e no
 * Windows o caminho chega em outra codificação. Com acento no nome do usuário (C:\Users\João,
 * onde o aplicativo se instala), a criação falha. Aqui ele ganha um atalho de nome sem acento, que
 * vale só durante a criação. O nome é sorteado e não pode existir antes: ninguém o prepara.
 * Devolve null quando não precisa ou não dá.
 */
function atalhoDosModelos() {
  const modelos = path.join(PECAS, "postgres", "share");
  if (!WINDOWS || !/[^\x20-\x7e]/.test(modelos)) return null;
  for (const lugar of [process.env.ProgramData, process.env.PUBLIC]) {
    if (!lugar || /[^\x20-\x7e]/.test(lugar)) continue;
    const atalho = path.join(lugar, `crm-imob-${crypto.randomBytes(8).toString("hex")}`);
    try {
      fs.symlinkSync(modelos, atalho, "junction");
      return atalho;
    } catch (erro) {
      registrarNoMotor(`sem atalho em ${lugar}: ${erro.message}`);
    }
  }
  return null;
}

async function subirBanco(config, portaDoBanco) {
  const pasta = path.join(DADOS, "banco");
  await recolherBancoSozinho(pasta);
  const novo = !fs.existsSync(path.join(pasta, "PG_VERSION"));
  if (novo) {
    dizer("Criando o banco de dados (só na primeira vez)...");
    const senha = path.join(DADOS, ".senha-inicial");
    fs.writeFileSync(senha, config.senhaDoBanco, { mode: 0o600 });
    // ICU dá maiúsculas, minúsculas e ordenação com acento iguais em Mac e Windows. Se o
    // PostgreSQL deste sistema veio sem ICU, cai para a localidade do sistema em UTF-8.
    const tentativas = [
      ["--locale=C", "--locale-provider=icu", "--icu-locale=und"],
      [WINDOWS ? "--locale=en-US" : "--locale=en_US.UTF-8"],
    ];
    const atalho = atalhoDosModelos();
    let criado = null;
    try {
      for (const localidade of tentativas) {
        fs.rmSync(pasta, { recursive: true, force: true });
        criado = rodar(
          path.join(PG, `initdb${EXE}`),
          ["-D", pasta, "-U", "supabase_admin", "--pwfile", senha, "--auth=scram-sha-256", "--encoding=UTF8", ...(atalho ? ["-L", atalho] : []), ...localidade],
          { env: { PATH: CAMINHO, LC_ALL: "C", TZ: "UTC" } },
        );
        if (criado.status === 0) break;
      }
    } finally {
      fs.rmSync(senha, { force: true });
      // Tira só o atalho; os modelos ficam onde estão.
      if (atalho) fs.unlinkSync(atalho);
    }
    if (criado.status !== 0) abortar(`o banco não pôde ser criado: ${criado.stderr.slice(-400)}`);
  }

  const opcoes = [
    "-p", String(portaDoBanco),
    "-c", "listen_addresses=127.0.0.1",
    "-c", "max_connections=60",
    "-c", "timezone=UTC",
    "-c", "log_min_messages=warning",
    // O compilador embutido (JIT) não vai no aplicativo: pesa mais de 100 MB e não ajuda aqui.
    "-c", "jit=off",
  ];
  const ambiente = { PATH: CAMINHO, LC_ALL: "C", TZ: "UTC" };
  const pararBanco = () =>
    rodar(path.join(PG, `pg_ctl${EXE}`), ["stop", "-D", pasta, "-m", "fast", "-w", "-t", "20"], { env: ambiente, semSaida: true });

  if (WINDOWS) {
    // No Windows o PostgreSQL se recusa a ligar com usuário administrador. O pg_ctl liga o
    // banco com as permissões de administrador retiradas, e por isso é ele quem liga aqui.
    // O banco fica como processo à parte: um vigia confere de tempos em tempos se está vivo.
    if (encerrando) abortar("a subida foi interrompida.");
    const ligado = rodar(
      path.join(PG, `pg_ctl${EXE}`),
      ["start", "-D", pasta, "-w", "-t", "90", "-l", path.join(LOGS, "banco.log"), "-o", opcoes.join(" ")],
      { env: ambiente, semSaida: true },
    );
    if (ligado.status !== 0) abortar(`o banco não ligou. Veja ${path.join(LOGS, "banco.log")}.`);
    filhos.push({ nome: "banco", filho: null, parar: pararBanco });
    const vigia = setInterval(() => {
      if (encerrando) return clearInterval(vigia);
      const vivo = rodar(path.join(PG, `pg_isready${EXE}`), ["-h", "127.0.0.1", "-p", String(portaDoBanco), "-t", "5"], { env: ambiente, semSaida: true });
      if (vivo.status !== 0) falhar(`banco parou sozinho. Veja ${path.join(LOGS, "banco.log")}.`);
    }, 15000);
    vigia.unref();
  } else {
    iniciar("banco", path.join(PG, `postgres${EXE}`), ["-D", pasta, ...opcoes, "-c", "unix_socket_directories="], {
      env: ambiente,
      // Parada rápida e limpa do PostgreSQL.
      parar: pararBanco,
    });
  }
  await esperar("O banco", () => psql(config, portaDoBanco, "supabase_admin", ["-Atc", "select 1"]).status === 0, 60);

  if (!fs.existsSync(path.join(DADOS, "banco-preparado"))) {
    dizer("Preparando o banco para o CRM...");
    // A senha vai pela entrada, não pela linha de comando, que outros programas conseguem ver.
    const preparado = psql(config, portaDoBanco, "supabase_admin", ["-f", "-"],
      `\\set senha '${config.senhaDoBanco}'\n${fs.readFileSync(path.join(AQUI, "bootstrap.sql"), "utf8")}`);
    if (preparado.status !== 0) abortar(`a preparação do banco falhou: ${preparado.stderr.slice(-600)}`);
    fs.writeFileSync(path.join(DADOS, "banco-preparado"), new Date().toISOString());
  }
}

function urlDoBanco(config, portaDoBanco, usuario) {
  return `postgres://${usuario}:${encodeURIComponent(config.senhaDoBanco)}@127.0.0.1:${portaDoBanco}/postgres`;
}

/** Aplica, em ordem, as migrações do CRM que ainda não entraram. */
function aplicarMigracoes(config, portaDoBanco) {
  const controle = psql(config, portaDoBanco, "postgres", ["-c", `
    set client_min_messages = warning;
    create schema if not exists supabase_migrations;
    create table if not exists supabase_migrations.schema_migrations (version text not null primary key);
    alter table supabase_migrations.schema_migrations add column if not exists statements text[];
    alter table supabase_migrations.schema_migrations add column if not exists name text;`]);
  if (controle.status !== 0) abortar(`não consegui preparar o controle de migrações: ${controle.stderr.slice(-400)}`);

  const aplicadas = new Set(
    psql(config, portaDoBanco, "postgres", ["-Atc", "select version from supabase_migrations.schema_migrations"])
      .stdout.split("\n").map((l) => l.trim()).filter(Boolean),
  );
  const arquivos = fs.readdirSync(MIGRACOES).filter((f) => /^\d+_.+\.sql$/.test(f))
    .sort((a, b) => Number(a.split("_")[0]) - Number(b.split("_")[0]) || a.localeCompare(b));

  let novas = 0;
  for (const arquivo of arquivos) {
    const versao = arquivo.split("_")[0];
    if (aplicadas.has(versao)) continue;
    const nome = arquivo.replace(/^\d+_/, "").replace(/\.sql$/, "");
    const sql = `${fs.readFileSync(path.join(MIGRACOES, arquivo), "utf8")}\n;\ninsert into supabase_migrations.schema_migrations (version, name) values ('${versao}', '${nome.replace(/'/g, "''")}');\n`;
    const resultado = psql(config, portaDoBanco, "postgres", ["--single-transaction", "-f", "-"], `set client_min_messages = warning;\n${sql}`);
    if (resultado.status !== 0) {
      abortar(`a migração ${arquivo} falhou e foi desfeita: ${resultado.stderr.slice(-600)}`);
    }
    novas += 1;
  }
  dizer(novas > 0 ? `Banco atualizado: ${novas} migração(ões) aplicada(s).` : "Banco já estava atualizado.");
}

// ------------------------------------------------------------------ serviços

async function subirLogin(config, portas, enderecoPublico) {
  iniciar("login", path.join(PECAS, "auth", `auth${EXE}`), [], {
    cwd: path.join(PECAS, "auth"),
    env: {
      PATH: CAMINHO,
      GOTRUE_API_HOST: "127.0.0.1",
      GOTRUE_API_PORT: String(portas.login),
      API_EXTERNAL_URL: enderecoPublico,
      GOTRUE_DB_DRIVER: "postgres",
      GOTRUE_DB_DATABASE_URL: `${urlDoBanco(config, portas.banco, "supabase_auth_admin")}?sslmode=disable`,
      GOTRUE_DB_MIGRATIONS_PATH: path.join(PECAS, "auth", "migrations"),
      GOTRUE_SITE_URL: enderecoPublico,
      GOTRUE_URI_ALLOW_LIST: `${enderecoPublico}/**`,
      GOTRUE_DISABLE_SIGNUP: "false",
      GOTRUE_JWT_ADMIN_ROLES: "service_role",
      GOTRUE_JWT_AUD: "authenticated",
      GOTRUE_JWT_DEFAULT_GROUP_NAME: "authenticated",
      GOTRUE_JWT_EXP: "3600",
      GOTRUE_JWT_SECRET: config.segredoJwt,
      GOTRUE_JWT_ISSUER: "crm-imob",
      GOTRUE_EXTERNAL_EMAIL_ENABLED: "true",
      GOTRUE_EXTERNAL_ANONYMOUS_USERS_ENABLED: "false",
      GOTRUE_EXTERNAL_PHONE_ENABLED: "false",
      // Sem servidor de e-mail: a conta vale assim que é criada.
      GOTRUE_MAILER_AUTOCONFIRM: "true",
      GOTRUE_SMTP_ADMIN_EMAIL: "nao-responda@example.invalid",
      GOTRUE_SMTP_SENDER_NAME: "CRM Imob",
      GOTRUE_MAILER_URLPATHS_INVITE: "/auth/v1/verify",
      GOTRUE_MAILER_URLPATHS_CONFIRMATION: "/auth/v1/verify",
      GOTRUE_MAILER_URLPATHS_RECOVERY: "/auth/v1/verify",
      GOTRUE_MAILER_URLPATHS_EMAIL_CHANGE: "/auth/v1/verify",
      // Em "warn" ele anota o e-mail de quem repete um cadastro.
      GOTRUE_LOG_LEVEL: "error",
      // Senha curta não entra (a tela pede o mesmo). As que já existem continuam valendo.
      GOTRUE_PASSWORD_MIN_LENGTH: "10",
      // Trocar a senha pede a atual: sessão esquecida aberta não basta.
      GOTRUE_SECURITY_UPDATE_PASSWORD_REQUIRE_CURRENT_PASSWORD: "true",
      // Sessão parada há 30 dias pede a senha de novo.
      GOTRUE_SESSIONS_INACTIVITY_TIMEOUT: "720h",
      // Sem este cabeçalho o serviço não limita nada. Quem o preenche é o porteiro.
      GOTRUE_RATE_LIMIT_HEADER: "X-Real-IP",
      // A renovação de sessão feita pelo próprio sistema sai toda deste computador.
      GOTRUE_RATE_LIMIT_TOKEN_REFRESH: "3000",
      // Conta nova só para o primeiro dono ou para quem tem convite (migração 910).
      GOTRUE_HOOK_BEFORE_USER_CREATED_ENABLED: "true",
      GOTRUE_HOOK_BEFORE_USER_CREATED_URI: "pg-functions://postgres/public/crm_confere_cadastro",
    },
  });
  await esperar("O login", () => responde(`http://127.0.0.1:${portas.login}/health`), 90);
}

async function subirArquivos(config, portas) {
  const pasta = path.join(DADOS, "arquivos");
  fs.mkdirSync(pasta, { recursive: true });
  iniciar("arquivos", NODE, ["server.js"], {
    cwd: path.join(PECAS, "..", "comum", "storage"),
    env: {
      PATH: CAMINHO,
      NODE_ENV: "production",
      ELECTRON_RUN_AS_NODE: "1",
      SERVER_HOST: "127.0.0.1",
      SERVER_PORT: String(portas.arquivos),
      SERVER_ADMIN_PORT: String(portas.arquivosAdmin),
      ANON_KEY: config.chavePublica,
      SERVICE_KEY: config.chaveDeServico,
      AUTH_JWT_SECRET: config.segredoJwt,
      PGRST_JWT_SECRET: config.segredoJwt,
      POSTGREST_URL: `http://127.0.0.1:${portas.api}`,
      DATABASE_URL: urlDoBanco(config, portas.banco, "supabase_storage_admin"),
      DB_INSTALL_ROLES: "false",
      DB_SUPER_USER: "supabase_admin",
      UPLOAD_FILE_SIZE_LIMIT: "52428800",
      STORAGE_BACKEND: "file",
      STORAGE_FILE_BACKEND_PATH: pasta,
      FILE_STORAGE_BACKEND_PATH: pasta,
      STORAGE_S3_BUCKET: "crm-imob",
      TENANT_ID: "crm-imob",
      REGION: "local",
      TUS_URL_PATH: "/upload/resumable",
      IMAGE_TRANSFORMATION_ENABLED: "false",
      S3_PROTOCOL_ENABLED: "false",
      PG_QUEUE_ENABLE: "false",
      LOG_LEVEL: "warn",
      EXPOSE_DOCS: "false",
      ICEBERG_ENABLED: "false",
      VECTOR_ENABLED: "false",
      PROMETHEUS_METRICS_ENABLED: "false",
      OTEL_METRICS_ENABLED: "false",
      TRACING_ENABLED: "false",
      RESPONSE_ACTIVE_CONTENT_SANDBOX_ENABLED: "true",
    },
  });
  await esperar("O serviço de arquivos", () => responde(`http://127.0.0.1:${portas.arquivos}/status`), 120);
}

async function subirApi(config, portas) {
  iniciar("api", path.join(PECAS, "postgrest", `postgrest${EXE}`), [], {
    env: {
      PATH: CAMINHO,
      PGRST_SERVER_HOST: "127.0.0.1",
      PGRST_SERVER_PORT: String(portas.api),
      PGRST_DB_URI: urlDoBanco(config, portas.banco, "authenticator"),
      PGRST_DB_SCHEMAS: "public",
      PGRST_DB_EXTRA_SEARCH_PATH: "public,extensions",
      PGRST_DB_ANON_ROLE: "anon",
      PGRST_DB_MAX_ROWS: "1000",
      PGRST_DB_POOL: "10",
      PGRST_JWT_SECRET: config.segredoJwt,
      PGRST_APP_SETTINGS_JWT_SECRET: config.segredoJwt,
      PGRST_APP_SETTINGS_JWT_EXP: "3600",
      PGRST_LOG_LEVEL: "warn",
      // A API não publica o mapa das tabelas e funções.
      PGRST_OPENAPI_MODE: "disabled",
    },
  });
  await esperar("A API do banco", () => responde(`http://127.0.0.1:${portas.api}/`), 60);
}

async function subirSistema(config, portas) {
  if (!fs.existsSync(path.join(SISTEMA, "server.js"))) {
    abortar(`não achei o sistema construído em ${SISTEMA}. Rode: npm run desktop:construir`);
  }
  iniciar("sistema", NODE, ["server.js"], {
    cwd: SISTEMA,
    env: {
      PATH: CAMINHO,
      NODE_ENV: "production",
      ELECTRON_RUN_AS_NODE: "1",
      PORT: String(portas.sistema),
      HOSTNAME: "127.0.0.1",
      // O servidor fala com as outras peças pelo porteiro, por dentro.
      SUPABASE_INTERNAL_URL: `http://127.0.0.1:${PORTA}`,
      SUPABASE_SERVICE_ROLE_KEY: config.chaveDeServico,
      ENCRYPTION_KEY: config.chaveDeCifra,
      AUTOMATION_CRON_SECRET: config.segredoDoAgendador,
      META_APP_SECRET: process.env.META_APP_SECRET ?? "",
      TRUSTED_CLIENT_IP_HEADER: "x-real-ip",
      NEXT_TELEMETRY_DISABLED: "1",
    },
  });
  await esperar("O sistema", () => responde(`http://127.0.0.1:${portas.sistema}/api/health`), 90);
}

// ----------------------------------------------------------------- agendador

function subirAgendador(config, portas) {
  const rotas = ["/api/automations/cron", "/api/leads/cron"];
  const bater = async () => {
    for (const rota of rotas) {
      try {
        await fetch(`http://127.0.0.1:${portas.sistema}${rota}`, {
          headers: { "x-cron-secret": config.segredoDoAgendador },
          signal: AbortSignal.timeout(30000),
        });
      } catch {
        // tenta de novo no próximo minuto
      }
    }
  };
  setInterval(bater, 60000).unref();
}

// ------------------------------------------------------------------- começo

async function principal() {
  for (const peca of [path.join(PG, `postgres${EXE}`), path.join(PECAS, "auth", `auth${EXE}`), path.join(PECAS, "postgrest", `postgrest${EXE}`)]) {
    if (!fs.existsSync(peca)) abortar(`não achei ${peca}. Rode: node desktop/motor/preparar-pecas.mjs`);
  }
  if (await portaOcupada(PORTA)) {
    abortar(`a porta ${PORTA} já está em uso. O CRM Imob já está aberto, ou escolha outra com --porta.`);
  }

  const config = carregarConfig();
  const portas = {
    banco: await portaLivre(),
    login: await portaLivre(),
    api: await portaLivre(),
    arquivos: await portaLivre(),
    arquivosAdmin: await portaLivre(),
    sistema: await portaLivre(),
  };
  const enderecoPublico = `http://localhost:${PORTA}`;

  await subirBanco(config, portas.banco);
  await subirLogin(config, portas, enderecoPublico);
  await subirArquivos(config, portas);
  aplicarMigracoes(config, portas.banco);
  await subirApi(config, portas);
  const tempoReal = await criarTempoReal({
    urlDoBanco: urlDoBanco(config, portas.banco, "supabase_admin"),
    portaDaApi: portas.api,
    chavePublica: config.chavePublica,
    chavePublicaFixa: CHAVE_PUBLICA_FIXA,
    segredoJwt: config.segredoJwt,
    registrar: registrarNoMotor,
  });
  let dono = false;
  const temDono = async () => {
    if (dono) return true;
    const perfis = await fetch(`http://127.0.0.1:${portas.api}/profiles?select=id&limit=1`, {
      headers: { authorization: `Bearer ${config.chaveDeServico}` }, signal: AbortSignal.timeout(5000),
    });
    if (!perfis.ok) throw new Error(`não deu para saber se o CRM já tem dono (${perfis.status})`);
    dono = (await perfis.json()).length > 0;
    return dono;
  };
  criarPorteiro({
    temDono,
    porta: PORTA, rede: REDE, portas, chavePublica: config.chavePublica, tempoReal, nomesExtras: NOMES_EXTRAS,
    certificado: REDE === "todos" ? () => certificadoDaRede(DADOS) : null,
    registrar: registrarNoMotor, aoFalhar: falhar,
  });
  await subirSistema(config, portas);
  subirAgendador(config, portas);

  fs.writeFileSync(
    EM_EXECUCAO,
    JSON.stringify({ pid: process.pid, porta: PORTA, portaDoBanco: portas.banco, desde: new Date().toISOString() }),
    { mode: 0o600 },
  );
  noAr = true;
  dizer(`CRM Imob no ar em ${enderecoPublico}`);
}

principal().catch((erro) => falhar(erro instanceof Falha ? erro.message : String(erro?.stack ?? erro)));
