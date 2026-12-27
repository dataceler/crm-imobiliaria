// Ataques contra o pacote para servidor (install/), pelo endereço que a imobiliária usa.
//
//   node --env-file=install/.env scripts/ataques-servidor.mjs
//
// Só em instalação de teste e vazia: cria o primeiro dono e outras contas.

import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const { PUBLIC_URL: URL_, ANON_KEY, SERVICE_ROLE_KEY } = process.env;
if (!URL_ || !ANON_KEY || !SERVICE_ROLE_KEY) throw new Error("faltam PUBLIC_URL, ANON_KEY e SERVICE_ROLE_KEY (install/.env)");
const semSessao = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(URL_, SERVICE_ROLE_KEY, semSessao);
const novo = () => createClient(URL_, ANON_KEY, semSessao);
const senhaNova = () => crypto.randomBytes(15).toString("base64url");
const RUN = Date.now();

let total = 0;
let falhas = 0;
function t(nome, ok, detalhe = "") {
  total += 1;
  if (!ok) falhas += 1;
  console.log(`${ok ? "  ok  " : "  FALHOU"} ${nome}${!ok && detalhe !== "" ? `  -> ${String(detalhe).slice(0, 300)}` : ""}`);
}
async function pedir(caminho, { corpo, ...opcoes } = {}) {
  const r = await fetch(URL_ + caminho, {
    redirect: "manual", method: corpo ? "POST" : "GET", ...opcoes,
    headers: { apikey: ANON_KEY, ...(corpo ? { "content-type": "application/json" } : {}), ...opcoes.headers },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  return { status: r.status, texto: await r.text(), h: r.headers };
}

const dono = { email: `dono${RUN}@regressao.test`, password: senhaNova() };
const primeiro = await novo().auth.signUp({ ...dono, options: { data: { full_name: "Dono" } } });
t("o primeiro dono cria a conta", !primeiro.error, primeiro.error?.message);
const sessao = novo();
const entrou = await sessao.auth.signInWithPassword(dono);
t("o dono entra", !entrou.error, entrou.error?.message);
const conta = (await admin.from("profiles").select("account_id").eq("user_id", primeiro.data.user.id).single()).data.account_id;
const resumo = crypto.randomBytes(32).toString("hex");
const convite = await sessao.from("account_invitations").insert({
  account_id: conta, token_hash: resumo, role: "agent", created_by_user_id: primeiro.data.user.id,
  expires_at: new Date(Date.now() + 86400000).toISOString(),
});
t("convite criado", !convite.error, convite.error?.message);

const cadastrar = (email, data) => pedir("/auth/v1/signup", { corpo: { email, password: senhaNova(), data } });
const [tem, naoTem, falso] = [await cadastrar(dono.email), await cadastrar(`x${RUN}@regressao.test`), await cadastrar(dono.email, { invite_hash: "f".repeat(64) })];
const igual = (a, b) => a.status === b.status && a.texto === b.texto;
t("o cadastro não conta a um estranho quem já tem conta", tem.status === 403 && igual(tem, naoTem) && igual(tem, falso), `${tem.status} ${tem.texto} | ${naoTem.status} ${naoTem.texto}`);
t("quem tem convite é avisado de que já tem conta", /user_already_exists/.test((await cadastrar(dono.email, { invite_hash: resumo })).texto));
const colega = { email: `colega${RUN}@regressao.test`, password: senhaNova() };
const convidado = await novo().auth.signUp({ ...colega, options: { data: { full_name: "Colega", invite_hash: resumo } } });
t("convidado cria conta com o convite", !convidado.error, convidado.error?.message);
for (const [nome, caminho, corpo] of [
  ["código por e-mail", "/auth/v1/otp", (email) => ({ email, create_user: false })],
  ["link por e-mail", "/auth/v1/magiclink", (email) => ({ email })],
  ["senha esquecida", "/auth/v1/recover", (email) => ({ email })],
  ["reenvio", "/auth/v1/resend", (email) => ({ email, type: "signup" })],
  ["senha errada", "/auth/v1/token?grant_type=password", (email) => ({ email, password: "errada-errada" })],
]) {
  const [a, b] = [await pedir(caminho, { corpo: corpo(dono.email) }), await pedir(caminho, { corpo: corpo(`y${RUN}@regressao.test`) })];
  t(`${nome}: mesma resposta com e sem conta`, igual(a, b), `${a.status} ${a.texto} | ${b.status} ${b.texto}`);
}

await admin.from("profiles").update({ account_id: conta, account_role: "agent" }).eq("user_id", convidado.data.user.id);
await admin.from("contacts").insert({ account_id: conta, user_id: primeiro.data.user.id, name: "Cliente", phone: "5561900000001" });
const comSessao = { authorization: `Bearer ${(await novo().auth.signInWithPassword(colega)).data.session.access_token}` };
const doDono = { authorization: `Bearer ${entrou.data.session.access_token}` };
const emails = await pedir("/rest/v1/profiles?select=email", { headers: comSessao });
t("o corretor não lê o e-mail dos colegas", emails.status === 403 && !emails.texto.includes("@"), `${emails.status} ${emails.texto}`);
const clientes = await pedir("/rest/v1/contacts?select=name,phone", { headers: comSessao });
t("em instalação nova, o corretor não vê o cliente dos outros", clientes.status === 200 && clientes.texto.trim() === "[]", clientes.texto);
for (const tabela of ["contacts", "profiles", "messages", "whatsapp_config", "account_invitations"]) {
  const r = await pedir(`/rest/v1/${tabela}?select=*`);
  t(`${tabela} sem login`, r.status === 401 || r.status === 403, `${r.status} ${r.texto}`);
}
t("banco sem chave", (await pedir("/rest/v1/contacts?select=*", { headers: { apikey: "" } })).status === 401);

const arquivo = `account-${conta}/prova.jpg`;
await admin.storage.from("chat-media").upload(arquivo, Buffer.from("foto"), { contentType: "image/jpeg" });
for (const [nome, caminho, headers] of [
  ["clientes", "/rest/v1/contacts?select=*", doDono],
  ["a própria conta", "/auth/v1/user", doDono],
  ["arquivo de conversa", `/storage/v1/object/authenticated/chat-media/${arquivo}`, doDono],
  ["tela", "/login", {}],
]) {
  const r = await pedir(caminho, { headers });
  t(`${nome}: o navegador não guarda cópia`, r.status === 200 && /no-store/.test(r.h.get("cache-control") ?? ""), `${r.status} ${r.h.get("cache-control")}`);
}
t("arquivo não abre sem login", (await pedir(`/storage/v1/object/public/chat-media/${arquivo}`)).status >= 400);
for (const caminho of ["upload/resumable/sign", "upload/resumable", "s3/chat-media/x", "metrics"]) {
  const r = await pedir(`/storage/v1/${caminho}`, { corpo: {}, headers: { "tus-resumable": "1.0.0", "upload-length": "8" } });
  t(`serviço de arquivos não atende ${caminho}`, r.status === 404 || r.status === 405, r.status);
}
const politica = (await pedir("/login")).h.get("content-security-policy") ?? "";
t("a página não fala com a nuvem de terceiros", !!politica && !/connect-src[^;]*supabase\.co/.test(politica), politica);

console.log(`\n${total - falhas} de ${total} ataques e conferências passaram.`);
process.exit(falhas === 0 ? 0 : 1);
