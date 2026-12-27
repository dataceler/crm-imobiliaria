// Ataques contra o aplicativo ligado. Cada um já funcionou (auditoria de 2026-12-27) ou é a
// forma clássica de entrar em um sistema na rede local; aqui todos têm de ser recusados.
//
// Só em dados de teste: cria contas e trava logins de propósito. O motor tem de estar com
// `--rede todos` e a pasta de dados nova (sem nenhuma conta).
//
//   node desktop/motor/iniciar.mjs --dados /tmp/prova --porta 4890 --rede todos
//   node desktop/testes/seguranca.mjs /tmp/prova 4890

import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import { enderecosInternos } from "../motor/certificado.mjs";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const { createClient } = createRequire(path.resolve(AQUI, "../../"  ) + "/")("@supabase/supabase-js");
const { WebSocket } = createRequire(path.resolve(AQUI, "../motor") + "/")("ws");

const [, , DADOS, PORTA] = process.argv;
const cfg = JSON.parse(fs.readFileSync(path.join(DADOS, "config.json"), "utf8"));
const LOCAL = `http://127.0.0.1:${PORTA}`;
const IP = enderecosInternos().find((i) => !i.startsWith("169.254."));
const PUBLICA = "crm-imob-anon";
const semSessao = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(LOCAL, cfg.chaveDeServico, semSessao);

let total = 0;
let falhas = 0;

// Do começo ao fim, com quem as peças do CRM conversam. Nada pode sair deste computador sem alguém
// mandar: nem para a Dataceler, nem para quem fez as peças. (O Windows não tem o lsof.)
const paraFora = new Set();
let olhadas = 0;
const daqui = new Set(["127.0.0.1", "::1", ...enderecosInternos()]);
function olharConexoes() {
  const motor = JSON.parse(fs.readFileSync(path.join(DADOS, "em-execucao.json"), "utf8")).pid;
  execFile("ps", ["-axo", "pid=,ppid="], (erroPs, processos) => {
    if (erroPs) return;
    const pais = processos.trim().split("\n").map((l) => l.trim().split(/\s+/).map(Number));
    const familia = new Set([motor]);
    for (let antes = 0; antes !== familia.size;) {
      antes = familia.size;
      for (const [pid, pai] of pais) if (familia.has(pai)) familia.add(pid);
    }
    execFile("lsof", ["-nP", "-a", "-i", "-p", [...familia].join(",")], (_erro, saida) => {
      if (!saida) return;
      olhadas += 1;
      for (const linha of saida.split("\n")) {
        const destino = linha.match(/->\[?([0-9a-fA-F.:]+?)\]?:\d+/)?.[1];
        if (destino && !daqui.has(destino.replace(/^::ffff:/, ""))) paraFora.add(`${linha.split(/\s+/)[0]} -> ${destino}`);
      }
    });
  });
}
const vigia = process.platform === "win32" ? null : setInterval(olharConexoes, 400);
function t(nome, ok, detalhe = "") {
  total += 1;
  if (!ok) falhas += 1;
  console.log(`${ok ? "  ok  " : "  FALHOU"} ${nome}${!ok && detalhe !== "" ? `  -> ${String(detalhe).slice(0, 300)}` : ""}`);
}
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const b64 = (s) => Buffer.from(s).toString("base64");
const senhaNova = () => crypto.randomBytes(15).toString("base64url");

function pedir(opcoes, corpo, modulo = http) {
  return new Promise((resolve) => {
    const q = modulo.request({ host: "127.0.0.1", port: PORTA, timeout: 15000, ...opcoes }, (s) => {
      let texto = "";
      s.on("data", (d) => (texto += d));
      s.on("end", () => resolve({ status: s.statusCode, h: s.headers, texto }));
    });
    q.on("timeout", () => q.destroy(new Error("demorou")));
    q.on("error", (e) => resolve({ status: 0, h: {}, texto: e.message }));
    q.end(corpo);
  });
}
/** Bytes crus, para o que um cliente HTTP comum não deixa mandar. */
function cru(bytes, espera = 1500) {
  return new Promise((resolve) => {
    let texto = "";
    const s = net.connect(Number(PORTA), "127.0.0.1", () => s.write(bytes));
    s.on("data", (d) => (texto += d));
    s.on("error", () => resolve(texto));
    s.on("close", () => resolve(texto));
    setTimeout(() => { s.destroy(); resolve(texto); }, espera);
  });
}
const vivo = async () => (await pedir({ path: "/api/health" })).status === 200;
const json = { "content-type": "application/json", apikey: PUBLICA };
const entrar = (email, password, extra = {}, modulo) =>
  pedir({ method: "POST", path: "/auth/v1/token?grant_type=password", headers: json, ...extra }, JSON.stringify({ email, password }), modulo);

console.log("== Cadastro");
const RUN = Date.now();
const dono = { email: `dono${RUN}@regressao.test`, senha: senhaNova() };
const novo = () => createClient(LOCAL, PUBLICA, semSessao);
t("senha curta é recusada", !!(await novo().auth.signUp({ email: dono.email, password: "123456789" })).error);
const primeiro = await novo().auth.signUp({ email: dono.email, password: dono.senha });
t("o primeiro dono cria a conta", !primeiro.error, primeiro.error?.message);
const estranho = await novo().auth.signUp({ email: `estranho${RUN}@regressao.test`, password: senhaNova() });
t("estranho não cria conta depois do dono", !!estranho.error && estranho.error.message.includes("signup_requires_invite"), estranho.error?.message ?? "aceito");
const perfil = (await admin.from("profiles").select("account_id").eq("user_id", primeiro.data.user.id).single()).data;
const token = crypto.randomBytes(32).toString("base64url");
const resumo = crypto.createHash("sha256").update(token).digest("hex");
const sessao = novo();
await sessao.auth.signInWithPassword({ email: dono.email, password: dono.senha });
const convite = await sessao.from("account_invitations").insert({
  account_id: perfil.account_id, token_hash: resumo, role: "agent", created_by_user_id: primeiro.data.user.id,
  expires_at: new Date(Date.now() + 86400000).toISOString(),
});
t("convite criado", !convite.error, convite.error?.message);
const corretor = { email: `corretor${RUN}@regressao.test`, senha: senhaNova() };
const convidado = await novo().auth.signUp({ email: corretor.email, password: corretor.senha, options: { data: { full_name: "Corretor", invite_hash: resumo } } });
t("convidado cria conta com o convite", !convidado.error, convidado.error?.message);

console.log("== Senha");
t("trocar a senha sem a atual é recusado", !!(await sessao.auth.updateUser({ password: senhaNova() })).error);
let recusas = 0;
let tentativas = 0;
for (let i = 0; i < 60; i += 1) {
  const r = await entrar(corretor.email, `errada-${i}`);
  if (r.status === 429) recusas += 1;
  else tentativas += 1;
}
t("60 senhas erradas: só 5 chegam ao login", tentativas === 5 && recusas === 55, `${tentativas} chegaram`);
t("travado, nem a senha certa passa", (await entrar(corretor.email, corretor.senha)).status === 429);
const maiuscula = await pedir({ method: "POST", path: "/auth/v1/token?grant_type=password", headers: json }, JSON.stringify({ EMAIL: corretor.email, password: "x" }));
t("trocar a escrita do campo não escapa da trava", maiuscula.status === 429, maiuscula.status);
const paralelas = await Promise.all(Array.from({ length: 40 }, (_, i) => entrar(`outro${RUN}@regressao.test`, `errada-${i}`)));
t("tentativas ao mesmo tempo não furam o limite", paralelas.filter((r) => r.status !== 429).length <= 5, paralelas.filter((r) => r.status !== 429).length);
const outra = await entrar(dono.email, dono.senha);
t("o colega continua entrando", outra.status === 200, outra.status);

console.log("== Arquivos (GHSA-8rrf-w776-x75g e parentes)");
await admin.storage.from("property-photos").upload("alvo/foto.png", Buffer.from("original"), { contentType: "image/png" });
const meta = `bucketName ${b64("property-photos")},objectName ${b64("alvo/foto.png")},contentType ${b64("image/png")}`;
for (const caminho of ["upload/resumable/sign", "upload/resumable/%73ign", "upload/%72esumable/sign", "%75pload/resumable/sign", "object/../upload/resumable/%73ign", "s3/property-photos/alvo/foto.png", "metrics"]) {
  const r = await pedir({ method: "POST", path: `/storage/v1/${caminho}`, headers: { apikey: PUBLICA, "tus-resumable": "1.0.0", "upload-length": "8", "content-type": "application/offset+octet-stream", "x-upsert": "true", "upload-metadata": meta } }, "INVASOR!");
  t(`envio sem login por ${caminho}`, r.status === 404, r.status);
}
const absoluto = await cru(`POST http://x/storage/v1/upload/resumable/sign HTTP/1.1\r\nHost: localhost\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`);
t("endereço completo na linha do pedido", /^HTTP\/1\.1 404/.test(absoluto), absoluto.slice(0, 60));
const foto = await admin.storage.from("property-photos").download("alvo/foto.png");
t("a foto continua a original", (await foto.data?.text()) === "original");
const semLogin = await pedir({ path: "/storage/v1/object/property-photos/alvo/foto.png", headers: { apikey: PUBLICA, authorization: `Bearer ${PUBLICA}` } });
t("foto não abre sem login", semLogin.status >= 400, semLogin.status);
const assinada = await admin.storage.from("property-photos").createSignedUrl("alvo/foto.png", 60);
const aberta = await pedir({ path: new URL(assinada.data.signedUrl).pathname + new URL(assinada.data.signedUrl).search });
t("arquivo abre isolado, sem script", aberta.status === 200 && /sandbox/.test(aberta.h["content-security-policy"] ?? "") && aberta.h["x-content-type-options"] === "nosniff", JSON.stringify(aberta.h));

console.log("== Banco");
t("o mapa das tabelas não é publicado", (await pedir({ path: "/rest/v1/", headers: { apikey: PUBLICA } })).status === 404);
for (const tabela of ["contacts", "profiles", "messages", "whatsapp_config", "account_invitations"]) {
  const r = await pedir({ path: `/rest/v1/${tabela}?select=*`, headers: { apikey: PUBLICA, authorization: `Bearer ${PUBLICA}` } });
  t(`${tabela} sem login`, r.status === 401 || r.status === 403, `${r.status} ${r.texto.slice(0, 80)}`);
}
const falsa = [b64('{"alg":"none","typ":"JWT"}'), b64('{"role":"service_role","exp":9999999999}'), ""].join(".").replace(/=/g, "");
t("chave sem assinatura", (await pedir({ path: "/rest/v1/contacts?select=id", headers: { apikey: PUBLICA, authorization: `Bearer ${falsa}` } })).status === 401);

console.log("== Outro site no navegador da vítima");
t("nome estranho (DNS trocado) é recusado", (await pedir({ path: "/login", headers: { host: "mal.example" } })).status === 421);
t("mudança vinda de outro site", (await pedir({ method: "POST", path: "/api/leads", headers: { ...json, origin: "http://mal.example", host: `localhost:${PORTA}` } }, "{}")).status === 403);
t("login vindo de outro site", (await entrar(dono.email, dono.senha, { headers: { ...json, origin: "http://localhost:3000", host: `localhost:${PORTA}` } })).status === 403);
const pagina = await pedir({ path: "/login" });
t("política de conteúdo vale (não é só aviso)", /script-src 'self'/.test(pagina.h["content-security-policy"] ?? "") && !/unsafe-eval/.test(pagina.h["content-security-policy"] ?? ""));
t("a página não abre dentro de outra", pagina.h["x-frame-options"] === "DENY");

console.log("== O que o navegador recebe e guarda");
{
  // Colega de equipe de verdade, com sessão de corretor.
  const colega = { email: `colega${RUN}@regressao.test`, senha: senhaNova() };
  const criado = await admin.auth.admin.createUser({ email: colega.email, password: colega.senha, email_confirm: true, user_metadata: { full_name: "Colega" } });
  await admin.from("profiles").update({ account_id: perfil.account_id, account_role: "agent" }).eq("user_id", criado.data.user.id);
  await admin.from("contacts").insert({ account_id: perfil.account_id, user_id: primeiro.data.user.id, name: "Cliente", phone: "5561900000001" });
  const entrada = JSON.parse((await entrar(colega.email, colega.senha)).texto);
  const comSessao = { apikey: PUBLICA, authorization: `Bearer ${entrada.access_token}` };
  const equipe = await pedir({ path: "/rest/v1/profiles?select=user_id,full_name", headers: comSessao });
  t("o corretor vê o nome da equipe", equipe.status === 200 && JSON.parse(equipe.texto).length >= 2, equipe.texto.slice(0, 120));
  for (const pedido of ["profiles?select=email", "profiles?select=*", "deals?select=id,assignee:profiles!deals_assigned_to_fkey(email)", "profiles?select=user_id&email=like.dono*"]) {
    const r = await pedir({ path: `/rest/v1/${pedido}`, headers: comSessao });
    t(`o corretor não tira o e-mail dos colegas por ${pedido.split("&")[0]}`, r.status === 403 && !r.texto.includes(dono.email), `${r.status} ${r.texto.slice(0, 120)}`);
  }
  const clientes = await pedir({ path: "/rest/v1/contacts?select=name,phone", headers: comSessao });
  t("em instalação nova, o corretor não vê o cliente dos outros", clientes.status === 200 && clientes.texto.trim() === "[]", clientes.texto.slice(0, 120));
  const biscoito = `sb-crm-imob-auth-token=base64-${Buffer.from(JSON.stringify(entrada)).toString("base64url")}`;
  const membros = await pedir({ path: "/api/account/members", headers: { cookie: biscoito } });
  t("a rota da equipe esconde o e-mail do corretor", membros.status === 200 && !membros.texto.includes("@regressao.test"), `${membros.status} ${membros.texto.slice(0, 120)}`);
  const gestor = `sb-crm-imob-auth-token=base64-${Buffer.from(JSON.stringify(JSON.parse(outra.texto))).toString("base64url")}`;
  t("o gestor continua vendo o e-mail da equipe", (await pedir({ path: "/api/account/members", headers: { cookie: gestor } })).texto.includes(colega.email));

  const semCopia = (r) => /no-store/.test(r.h["cache-control"] ?? "");
  await admin.storage.from("chat-media").upload(`account-${perfil.account_id}/prova.jpg`, Buffer.from("foto"), { contentType: "image/jpeg" });
  const link = new URL((await admin.storage.from("chat-media").createSignedUrl(`account-${perfil.account_id}/prova.jpg`, 60)).data.signedUrl);
  for (const [nome, caminho, cabecalhos] of [
    ["clientes", "/rest/v1/contacts?select=*", comSessao],
    ["a própria conta", "/auth/v1/user", comSessao],
    ["arquivo de conversa", `/storage/v1/object/authenticated/chat-media/account-${perfil.account_id}/prova.jpg`, { apikey: PUBLICA, authorization: `Bearer ${JSON.parse(outra.texto).access_token}` }],
    ["arquivo por link", link.pathname + link.search, {}],
    ["tela", "/contacts", { cookie: biscoito }],
    ["rota", "/api/account", { cookie: biscoito }],
  ]) {
    const r = await pedir({ path: caminho, headers: cabecalhos });
    t(`${nome}: o navegador não guarda cópia`, r.status === 200 && semCopia(r), `${r.status} ${r.h["cache-control"]}`);
  }

  const cadastrar = (email, extra) => pedir({ method: "POST", path: "/auth/v1/signup", headers: json }, JSON.stringify({ email, password: senhaNova(), ...extra }));
  const [tem, naoTem, falso] = [await cadastrar(dono.email), await cadastrar(`ninguem${RUN}@regressao.test`), await cadastrar(dono.email, { data: { invite_hash: "f".repeat(64) } })];
  const semHora = (r) => JSON.stringify([r.status, r.texto, Object.keys(r.h).sort()]);
  t("o cadastro não conta a um estranho quem já tem conta", tem.status === 403 && semHora(tem) === semHora(naoTem) && semHora(falso) === semHora(tem), `${semHora(tem)} ${semHora(naoTem)}`);
  const comConvite = await cadastrar(dono.email, { data: { invite_hash: resumo } });
  t("quem tem convite é avisado de que já tem conta", /user_already_exists/.test(comConvite.texto), comConvite.texto);

  const politica = pagina.h["content-security-policy"] ?? "";
  t("a página só conversa com o próprio CRM", /connect-src 'self'(;|$)/.test(politica) && /media-src 'self' blob:(;|$)/.test(politica), politica);
  t("site de fora não recebe o endereço do CRM", pagina.h["referrer-policy"] === "same-origin", pagina.h["referrer-policy"]);

  // Todo o código que as telas baixam, atrás de segredo ou endereço de máquina.
  const codigos = new Set();
  for (const tela of ["/login", "/signup", "/dashboard", "/contacts", "/inbox", "/settings"]) {
    for (const [, c] of (await pedir({ path: tela, headers: tela.length > 7 ? { cookie: gestor } : {} })).texto.matchAll(/(\/_next\/static\/[^"'\\ ]+\.js)/g)) codigos.add(c);
  }
  const segredos = [cfg.senhaDoBanco, cfg.segredoJwt, cfg.chaveDeServico, cfg.chavePublica, cfg.chaveDeCifra, cfg.segredoDoAgendador];
  let achado = "";
  for (const c of codigos) {
    const { texto } = await pedir({ path: c });
    if (segredos.some((v) => v && texto.includes(v)) || /service_role|BEGIN [A-Z ]*PRIVATE KEY|sourceMappingURL|\/Users\/[a-z]|[A-Z]:\\\\Users/.test(texto)) achado += ` ${c}`;
  }
  t(`nenhum segredo no código das telas (${codigos.size} arquivos)`, codigos.size > 20 && !achado, achado || codigos.size);
}

console.log("== Tempo real");
async function ws(mensagens, endereco = `ws://127.0.0.1:${PORTA}/realtime/v1/websocket`, opcoes = {}) {
  return new Promise((resolve) => {
    const w = new WebSocket(endereco, opcoes);
    const recebidas = [];
    w.on("message", (m) => recebidas.push(String(m)));
    w.on("open", () => {
      for (const m of mensagens) w.send(typeof m === "string" ? m : JSON.stringify(m));
      setTimeout(() => { w.terminate(); resolve({ abriu: true, recebidas }); }, 600);
    });
    w.on("error", () => resolve({ abriu: false, recebidas }));
  });
}
const mudanca = [{ event: "*", schema: "public", table: "messages" }];
await ws([
  ["1", "1", 123, "phx_join", { access_token: PUBLICA, config: { postgres_changes: mudanca } }],
  ["1", "1", "realtime:x", "phx_join", { access_token: PUBLICA, config: { postgres_changes: "texto" } }],
  ["1", "1", "realtime:x", "phx_join", { access_token: PUBLICA, config: { postgres_changes: [null, 1] } }],
  ["1", "1", "realtime:x", "phx_join", { access_token: PUBLICA, config: { postgres_changes: [{ ...mudanca[0], filter: 9 }] } }],
  ["1", "1", "realtime:x", "phx_join", null], [null, null, null, null, null], [], {}, "nada", "[[[[", null,
]);
await dormir(500);
t("mensagem malformada não derruba o CRM", await vivo());
t("conexão vinda de outro site", !(await ws([], undefined, { origin: "http://mal.example" })).abriu);

console.log("== Pedidos malformados");
await cru("GET /\x00\x01 HTTP/1.1\r\nHost: localhost\r\n\r\n", 400);
await cru("\x16\x03\x01lixo", 400);
await cru("GET /rest/v1/%zz?%zz HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n", 600);
await cru("POST /auth/v1/token?grant_type=password HTTP/1.1\r\nHost: localhost\r\nContent-Length: 999999\r\n\r\n{", 400);
await cru(`GET /${"a".repeat(20000)} HTTP/1.1\r\nHost: localhost\r\n\r\n`, 400);
await pedir({ method: "POST", path: "/auth/v1/token?grant_type=password", headers: json }, "a".repeat(100000));
t("o CRM continua de pé", await vivo());
t("arquivo grande demais é recusado na porta", (await pedir({ method: "POST", path: "/storage/v1/object/chat-media/x", headers: { "content-length": String(90 * 1024 * 1024) } })).status === 413);

console.log(`== Pela rede (${IP ?? "sem rede"})`);
if (IP) {
  const autoridade = (await pedir({ path: "/certificado" })).texto;
  const rede = { host: IP, ca: autoridade, headers: { host: `${IP}:${PORTA}` } };
  const aberto = await pedir({ host: IP, path: "/login", headers: { host: `${IP}:${PORTA}` } });
  t("sem cifra, manda para o endereço cifrado", aberto.status === 302 && aberto.h.location === `https://${IP}:${PORTA}/login`, `${aberto.status} ${aberto.h.location}`);
  const senhaAberta = await entrar(dono.email, dono.senha, { host: IP, headers: { ...json, host: `${IP}:${PORTA}` } });
  t("senha sem cifra não é aceita", senhaAberta.status === 308, senhaAberta.status);
  const cifrado = await pedir({ ...rede, path: "/login" }, undefined, https);
  t("cifrado abre com o certificado da instalação", cifrado.status === 200, `${cifrado.status} ${cifrado.texto.slice(0, 80)}`);
  t("cifrado não prende o navegador (HSTS)", !cifrado.h["strict-transport-security"]);
  const login = await entrar(dono.email, dono.senha, { ...rede, headers: { ...json, host: `${IP}:${PORTA}` } }, https);
  t("login cifrado funciona", login.status === 200, login.status);
  const adm = await pedir({ ...rede, path: "/auth/v1/admin/users", headers: { host: `${IP}:${PORTA}`, apikey: cfg.chaveDeServico, authorization: `Bearer ${cfg.chaveDeServico}` } }, undefined, https);
  t("administração de usuários não existe pela rede, nem com a chave", adm.status === 404, adm.status);
  t("tempo real sem cifra pela rede", !(await ws([], `ws://${IP}:${PORTA}/realtime/v1/websocket`)).abriu);
  t("tempo real cifrado pela rede", (await ws([], `wss://${IP}:${PORTA}/realtime/v1/websocket`, { ca: autoridade })).abriu);
  const forjado = await pedir({ path: "/api/health", headers: { "x-crm-network-address": "https://mal.example", "x-forwarded-host": "mal.example" } });
  t("cabeçalho interno forjado é ignorado", forjado.status === 200);
}

console.log("== Pasta de dados");
if (process.platform !== "win32") {
  const aberta = (a) => (fs.statSync(path.join(DADOS, a)).mode & 0o077) !== 0;
  for (const a of [".", "config.json", "banco", "arquivos", "logs", "certificado.json"]) t(`${a} só o dono lê`, !aberta(a));
}
const registros = fs.readdirSync(path.join(DADOS, "logs")).map((a) => fs.readFileSync(path.join(DADOS, "logs", a), "utf8")).join("\n");
t("nenhum segredo nos registros", ![cfg.senhaDoBanco, cfg.segredoJwt, cfg.chaveDeServico, cfg.chaveDeCifra, dono.senha, corretor.senha, token].some((s) => registros.includes(s)));
t("nenhum e-mail de usuário nos registros", !registros.includes("@regressao.test"), registros.split("\n").find((l) => l.includes("@regressao.test")));

if (vigia) {
  clearInterval(vigia);
  t(`nada saiu deste computador (${olhadas} olhadas)`, olhadas >= 5 && paraFora.size === 0, olhadas < 5 ? `só ${olhadas} olhadas` : [...paraFora].join(", "));
}

console.log(`\n${total - falhas} de ${total} ataques e conferências passaram.`);
process.exit(falhas === 0 ? 0 : 1);
