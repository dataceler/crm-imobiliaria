// Regressão do CRM Imob por requisição.
//
// Cria duas imobiliárias novas, convida corretores pelo fluxo real e exercita rotas, regras de
// distribuição, entradas de lead, fotos, modo "corretor só vê os seus" e isolamento entre
// contas. No fim apaga tudo o que criou (KEEP=1 mantém, para olhar pela tela).
//
// ATENÇÃO: usa a chave de serviço e cria usuários. Rode só em banco de desenvolvimento ou de
// teste, nunca na instalação que a imobiliária usa.
//
//   No desenvolvimento, com o sistema ligado (npm run dev -- --port 5191):
//     PHOTO_FILE=/caminho/foto.jpg node --env-file=.env.local scripts/regressao-api.mjs
//
// Variáveis: APP_URL (padrão http://localhost:5191), SUPA_URL (padrão NEXT_PUBLIC_SUPABASE_URL),
// NEXT_PUBLIC_SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, PHOTO_FILE (um JPEG; sem ele os
// testes de foto são pulados), OUT_FILE (grava o resultado em JSON), KEEP=1.
// META_APP_SECRET e ENCRYPTION_KEY ligam a simulação de WhatsApp; AUTOMATION_CRON_SECRET liga
// o teste da rota de cobrança. COOKIE_NAME informa o nome do cookie da sessão quando ele é
// fixo (no aplicativo de instalar, sb-crm-imob-auth-token). Nunca imprime segredo, senha nem token.

import { createRequire } from "node:module";
import crypto from "node:crypto";
import fs from "node:fs";

const require = createRequire(process.cwd() + "/");
const { createClient } = require("@supabase/supabase-js");
const { createServerClient } = require("@supabase/ssr");

const APP = (process.env.APP_URL ?? "http://localhost:5191").replace(/\/+$/, "");
const SUPA = process.env.SUPA_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;
const ENC_KEY = process.env.ENCRYPTION_KEY;
const META_SECRET = (process.env.META_APP_SECRET ?? "").split(",")[0].trim();
const CRON_SECRET = process.env.AUTOMATION_CRON_SECRET ?? "";
const PHOTO = process.env.PHOTO_FILE;
const KEEP = process.env.KEEP === "1";
const OUT = process.env.OUT_FILE;

const RUN = String(Date.now()).slice(-6);
const results = [];
let group = "";
function g(name) {
  group = name;
  console.log(`\n== ${name}`);
}
function t(name, ok, detail = "") {
  results.push({ group, name, ok: !!ok, detail: String(detail ?? "") });
  console.log(`${ok ? "  ok  " : "  FALHOU"} ${name}${!ok && detail ? "  -> " + String(detail).slice(0, 300) : ""}`);
  return !!ok;
}
function note(text) {
  console.log(`  nota: ${text}`);
  results.push({ group, name: "nota", ok: true, detail: text, note: true });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const j = (v) => JSON.stringify(v);

const admin = createClient(SUPA, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
const anon = createClient(SUPA, ANON, { auth: { persistSession: false, autoRefreshToken: false } });

async function mkUser(tag, fullName) {
  const email = `reg${RUN}-${tag}@regressao.test`;
  const password = crypto.randomBytes(18).toString("base64url") + "aA1!";
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName },
  });
  if (error) throw new Error(`createUser ${tag}: ${error.message}`);
  const jar = new Map();
  const sb = createServerClient(SUPA, ANON, {
    // No aplicativo de instalar o cookie da sessão tem nome fixo.
    cookieOptions: process.env.COOKIE_NAME ? { name: process.env.COOKIE_NAME } : undefined,
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (list) => {
        for (const { name, value } of list) {
          if (value) jar.set(name, value);
          else jar.delete(name);
        }
      },
    },
  });
  const { error: e2 } = await sb.auth.signInWithPassword({ email, password });
  if (e2) throw new Error(`signIn ${tag}: ${e2.message}`);
  await sleep(50);
  return {
    tag,
    id: data.user.id,
    email,
    sb,
    cookie: () => [...jar].map(([n, v]) => `${n}=${v}`).join("; "),
    jarSize: () => jar.size,
  };
}

async function api(user, method, path, body, extra = {}) {
  const headers = { Origin: APP, ...(extra.headers ?? {}) };
  if (user) headers.Cookie = user.cookie();
  let payload;
  if (extra.raw !== undefined) payload = extra.raw;
  else if (body !== undefined) {
    payload = JSON.stringify(body);
    headers["Content-Type"] = "application/json";
  }
  const res = await fetch(APP + path, { method, headers, body: payload, redirect: "manual" });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, text, headers: res.headers };
}

let phoneCounter = 0;
function phone() {
  phoneCounter += 1;
  // DDD 61, celular com nono dígito: 61 9 dddd dddd
  return `619${RUN.slice(-4)}${String(phoneCounter).padStart(4, "0")}`;
}
const denied = (res) => !!res.error || (Array.isArray(res.data) && res.data.length === 0);

async function profileId(userId) {
  const { data } = await admin.from("profiles").select("id, account_id, account_role").eq("user_id", userId).single();
  return data;
}
async function dealRow(id) {
  const { data } = await admin.from("deals").select("*").eq("id", id).single();
  return data;
}
async function assignments(dealId) {
  const { data } = await admin
    .from("lead_assignments")
    .select("*")
    .eq("deal_id", dealId)
    .order("assigned_at", { ascending: true });
  return data ?? [];
}
async function pendingOf(dealId) {
  return (await assignments(dealId)).filter((a) => a.status === "pending");
}

const created = { users: [], accounts: [], storage: [] };

async function main() {
  // ------------------------------------------------------------------
  g("A. Público e sem login");
  {
    const h = await api(null, "GET", "/api/health");
    t("saúde responde 200", h.status === 200, h.status + " " + h.text.slice(0, 120));

    const m = await api(null, "GET", "/manifest.webmanifest");
    t("manifesto do aplicativo instalável responde", m.status === 200 && m.json, m.status);
    if (m.json) {
      t("manifesto tem nome CRM Imob", /CRM Imob/i.test(m.json.name ?? ""), m.json.name);
      t("manifesto abre em janela própria (standalone)", m.json.display === "standalone", m.json.display);
      t("manifesto aponta página inicial", typeof m.json.start_url === "string", m.json.start_url);
      const icons = m.json.icons ?? [];
      t("manifesto lista ícones 192 e 512", icons.some((i) => /192/.test(i.sizes)) && icons.some((i) => /512/.test(i.sizes)), j(icons.map((i) => i.sizes)));
      for (const icon of icons) {
        const r = await fetch(APP + icon.src);
        const type = r.headers.get("content-type") ?? "";
        t(`ícone ${icon.src} carrega como imagem`, r.status === 200 && type.startsWith("image/"), `${r.status} ${type}`);
      }
    }
    for (const path of ["/apple-icon", "/icon"]) {
      const r = await fetch(APP + path);
      t(`${path} carrega`, r.status === 200, r.status);
    }
    const login = await api(null, "GET", "/login");
    t("tela de login responde 200", login.status === 200, login.status);
    t("tela de login em português e com a marca", /lang="pt/.test(login.text) && /CRM Imob/.test(login.text), login.text.slice(0, 200));
    const signup = await api(null, "GET", "/signup");
    t("tela de cadastro responde 200", signup.status === 200, signup.status);

    const pages = [
      "/dashboard", "/inbox", "/contacts", "/pipelines", "/properties", "/visits", "/tasks",
      "/leads", "/notifications", "/settings", "/automations", "/broadcasts", "/flows", "/agents",
    ];
    for (const p of pages) {
      const r = await api(null, "GET", p);
      const loc = r.headers.get("location") ?? "";
      t(`${p} sem login manda para o login`, [302, 303, 307, 308].includes(r.status) && loc.includes("/login"), `${r.status} ${loc}`);
    }

    const protectedApis = [
      ["POST", "/api/leads", { name: "x", phone: "61999990000" }],
      ["POST", "/api/leads/sources", { name: "x" }],
      ["POST", "/api/leads/sources/00000000-0000-0000-0000-000000000000/token", undefined],
      ["GET", "/api/cep/01001000", undefined],
      ["GET", "/api/account", undefined],
      ["GET", "/api/account/members", undefined],
      ["GET", "/api/account/api-keys", undefined],
      ["POST", "/api/v1/leads", { name: "x", phone: "61999990000" }],
      ["GET", "/api/v1/contacts", undefined],
    ];
    for (const [method, path, body] of protectedApis) {
      const r = await api(null, method, path, body);
      t(`${method} ${path} sem login é recusado (401)`, r.status === 401, `${r.status} ${r.text.slice(0, 100)}`);
    }

    const cron0 = await api(null, "GET", "/api/leads/cron");
    if (CRON_SECRET) {
      t("cobrança sem segredo é recusada (401)", cron0.status === 401, cron0.status);
      const cron1 = await api(null, "GET", "/api/leads/cron", undefined, { headers: { "x-cron-secret": "errado" } });
      t("cobrança com segredo errado é recusada (401)", cron1.status === 401, cron1.status);
      const cron2 = await api(null, "GET", "/api/leads/cron", undefined, { headers: { "x-cron-secret": CRON_SECRET } });
      t("cobrança com o segredo certo roda (200)", cron2.status === 200 && cron2.json && "alerts" in cron2.json, `${cron2.status} ${cron2.text.slice(0, 100)}`);
    } else {
      t("cobrança sem segredo configurado fica desligada (503)", cron0.status === 503, cron0.status);
      note("AUTOMATION_CRON_SECRET não está no ambiente de desenvolvimento: a rota de cobrança fica em 503 aqui; quem cobra é o pg_cron.");
    }

    const bogus = "crmimob_in_" + "0".repeat(40);
    const b1 = await api(null, "GET", `/api/leads/in/${bogus}`);
    t("endereço de entrada inexistente responde 404", b1.status === 404, b1.status);
    const b2 = await api(null, "POST", `/api/leads/in/qualquer-coisa`, { name: "x", phone: "61999990000" });
    t("entrada com token mal formado responde 404", b2.status === 404, b2.status);

    const w = await api(null, "POST", "/api/whatsapp/webhook", { object: "whatsapp_business_account", entry: [] });
    t("webhook do WhatsApp sem assinatura é recusado (401)", w.status === 401, w.status);
    const w2 = await api(null, "POST", "/api/whatsapp/webhook", { object: "x" }, { headers: { "x-hub-signature-256": "sha256=" + "0".repeat(64) } });
    t("webhook do WhatsApp com assinatura falsa é recusado (401)", w2.status === 401, w2.status);
  }

  // ------------------------------------------------------------------
  g("B. Contas, convites e papéis");
  const ownerA = await mkUser("donoA", "Dona Imobiliária A");
  const ownerB = await mkUser("donoB", "Dono Imobiliária B");
  const a1 = await mkUser("cor1", "Corretor Um");
  const a2 = await mkUser("cor2", "Corretor Dois");
  const viewer = await mkUser("leitor", "Leitora");
  const outsider = await mkUser("fora", "Conta Com Dados");
  created.users.push(ownerA, ownerB, a1, a2, viewer, outsider);
  t("login grava a sessão em cookie", ownerA.jarSize() > 0, ownerA.jarSize());

  const pA = await profileId(ownerA.id);
  const pB = await profileId(ownerB.id);
  const A = pA.account_id;
  const B = pB.account_id;
  created.accounts.push(A, B);
  t("cadastro novo cria a conta e o dono", pA.account_role === "owner" && pB.account_role === "owner" && A !== B, j([pA, pB]));

  const acc = await api(ownerA, "GET", "/api/account");
  t("GET /api/account com sessão responde 200", acc.status === 200, `${acc.status} ${acc.text.slice(0, 150)}`);

  const dashPages = ["/dashboard", "/inbox", "/contacts", "/pipelines", "/properties", "/visits", "/tasks", "/leads", "/notifications", "/settings", "/automations", "/broadcasts", "/flows", "/agents"];
  const disabled = ["/broadcasts", "/flows", "/agents"];
  for (const p of dashPages) {
    const r = await api(ownerA, "GET", p);
    if (disabled.includes(p)) {
      t(`${p} (módulo desligado no recorte) volta ao painel`, r.status === 307 && (r.headers.get("location") ?? "").endsWith("/dashboard"), `${r.status} ${r.headers.get("location") ?? ""}`);
    } else {
      t(`${p} com login responde 200`, r.status === 200, `${r.status} ${r.headers.get("location") ?? ""}`);
    }
  }

  async function invite(role) {
    const r = await api(ownerA, "POST", "/api/account/invitations", { role, label: `regressão ${role}` });
    return r;
  }
  const inv1 = await invite("agent");
  const inv2 = await invite("agent");
  const inv3 = await invite("viewer");
  const inv4 = await invite("agent");
  t("dono cria convite de corretor (201)", inv1.status === 201 && inv1.json?.token && /\/join\//.test(inv1.json?.url ?? "") || (inv1.status === 201 && !!inv1.json?.token), `${inv1.status} ${inv1.text.slice(0, 120)}`);
  t("link do convite usa o endereço desta instalação", (inv1.json?.url ?? "").startsWith("http://localhost:5191") || (inv1.json?.url ?? "").startsWith(APP), inv1.json?.url?.replace(inv1.json?.token ?? "@@", "<token>"));
  const invOwner = await api(ownerA, "POST", "/api/account/invitations", { role: "owner" });
  t("convite com papel de dono é recusado (400)", invOwner.status === 400, invOwner.status);

  const red1 = await api(a1, "POST", `/api/invitations/${inv1.json.token}/redeem`);
  t("corretor 1 aceita o convite", red1.status === 200 && red1.json?.accountId === A, `${red1.status} ${red1.text.slice(0, 200)}`);
  const red1again = await api(a2, "POST", `/api/invitations/${inv1.json.token}/redeem`);
  t("convite já usado não vale de novo", red1again.status >= 400 && red1again.status < 500, `${red1again.status} ${red1again.text.slice(0, 120)}`);
  const red2 = await api(a2, "POST", `/api/invitations/${inv2.json.token}/redeem`);
  t("corretor 2 aceita o convite", red2.status === 200 && red2.json?.accountId === A, `${red2.status} ${red2.text.slice(0, 200)}`);
  const red3 = await api(viewer, "POST", `/api/invitations/${inv3.json.token}/redeem`);
  t("leitora aceita o convite", red3.status === 200, `${red3.status} ${red3.text.slice(0, 200)}`);

  const p1 = await profileId(a1.id);
  const p2 = await profileId(a2.id);
  const pv = await profileId(viewer.id);
  t("corretores e leitora ficaram na conta A com o papel certo", p1.account_id === A && p1.account_role === "agent" && p2.account_role === "agent" && pv.account_id === A && pv.account_role === "viewer", j([p1, p2, pv]));
  const { count: accountsLeft } = await admin.from("accounts").select("id", { count: "exact", head: true }).in("owner_user_id", [a1.id, a2.id, viewer.id]);
  t("as contas vazias de quem aceitou convite foram removidas", accountsLeft === 0, accountsLeft);

  // Conta com dado em tabela nova não pode ser apagada por um convite (migração 908).
  const pOut = await profileId(outsider.id);
  created.accounts.push(pOut.account_id);
  const outProp = await outsider.sb.from("properties").insert({ account_id: pOut.account_id, code: "FORA-1", title: "Imóvel de outra conta" }).select("id").single();
  t("conta de fora cadastra um imóvel próprio", !outProp.error, outProp.error?.message);
  const redOut = await api(outsider, "POST", `/api/invitations/${inv4.json.token}/redeem`);
  t("quem já tem imóvel cadastrado não perde a conta ao aceitar convite (recusado)", redOut.status === 409 || redOut.status === 400, `${redOut.status} ${redOut.text.slice(0, 200)}`);
  const pOut2 = await profileId(outsider.id);
  t("a conta com dados continua existindo e intacta", pOut2.account_id === pOut.account_id, j(pOut2));

  const invByAgent = await api(a1, "POST", "/api/account/invitations", { role: "agent" });
  t("corretor não cria convite (403)", invByAgent.status === 403, invByAgent.status);
  const members = await api(ownerA, "GET", "/api/account/members");
  const memberList = members.json?.members ?? members.json ?? [];
  t("lista de membros mostra as 4 pessoas", members.status === 200 && Array.isArray(memberList) && memberList.length === 4, `${members.status} ${Array.isArray(memberList) ? memberList.length : members.text.slice(0, 100)}`);

  // ------------------------------------------------------------------
  g("C. Imóveis, CEP e fotos");
  const propA1 = await a1.sb.from("properties").insert({
    account_id: A, code: "AP-R1", title: "Apartamento de teste", listing_type: "sale", property_type: "apartment",
    sale_price: 500000, neighborhood: "Centro", city: "Brasília", state: "DF", bedrooms: 3, listing_agent_id: a1.id,
  }).select("*").single();
  t("corretor cadastra imóvel", !propA1.error && propA1.data?.code === "AP-R1", propA1.error?.message);
  const propA2 = await a1.sb.from("properties").insert({
    account_id: A, code: "CA-R2", title: "Casa para alugar", listing_type: "rent", property_type: "house", rent_price: 3500, neighborhood: "Lago Norte", city: "Brasília", state: "DF",
  }).select("*").single();
  t("corretor cadastra segundo imóvel (aluguel)", !propA2.error, propA2.error?.message);
  t("o banco grava quem cadastrou o imóvel", propA1.data?.created_by === a1.id, propA1.data?.created_by);
  const dup = await a1.sb.from("properties").insert({ account_id: A, code: " ap-r1 ", title: "repetido" }).select("id");
  t("código de imóvel repetido na mesma conta é recusado", !!dup.error && dup.error.code === "23505", dup.error?.code ?? "aceitou");
  const sameCodeB = await ownerB.sb.from("properties").insert({ account_id: B, code: "AP-R1", title: "Mesmo código em outra conta" }).select("id").single();
  t("outra conta pode usar o mesmo código", !sameCodeB.error, sameCodeB.error?.message);
  const badState = await a1.sb.from("properties").insert({ account_id: A, code: "X-UF", state: "df" }).select("id");
  t("UF fora do padrão é recusada", !!badState.error, "aceitou");
  const negPrice = await a1.sb.from("properties").insert({ account_id: A, code: "X-NEG", sale_price: -1 }).select("id");
  t("preço negativo é recusado", !!negPrice.error, "aceitou");
  const viewerProp = await viewer.sb.from("properties").insert({ account_id: A, code: "X-LEITOR" }).select("id");
  t("leitora não cadastra imóvel", !!viewerProp.error, "aceitou");
  const viewerSees = await viewer.sb.from("properties").select("id").eq("account_id", A);
  t("leitora enxerga os imóveis da conta", (viewerSees.data ?? []).length === 2, (viewerSees.data ?? []).length);
  const bSees = await ownerB.sb.from("properties").select("id, account_id");
  t("conta B só enxerga os próprios imóveis", (bSees.data ?? []).every((r) => r.account_id === B) && (bSees.data ?? []).length === 1, j(bSees.data));
  const crossInsert = await ownerB.sb.from("properties").insert({ account_id: A, code: "X-INVASOR" }).select("id");
  t("conta B não grava imóvel na conta A", !!crossInsert.error, "aceitou");
  const crossUpdate = await ownerB.sb.from("properties").update({ title: "invadido" }).eq("id", propA1.data.id).select("id");
  t("conta B não altera imóvel da conta A", denied(crossUpdate), j(crossUpdate.data));
  const upd = await a2.sb.from("properties").update({ status: "reserved" }).eq("id", propA2.data.id).select("status, updated_at").single();
  t("outro corretor da mesma conta altera o imóvel", upd.data?.status === "reserved", upd.error?.message);
  await a2.sb.from("properties").update({ status: "available" }).eq("id", propA2.data.id);

  const cepOk = await api(a1, "GET", "/api/cep/01001-000");
  t("CEP válido devolve o endereço", cepOk.status === 200 && /Sé/.test(cepOk.json?.street ?? cepOk.text) && (cepOk.json?.state === "SP"), `${cepOk.status} ${cepOk.text.slice(0, 200)}`);
  const cepBad = await api(a1, "GET", "/api/cep/123");
  t("CEP mal formado responde 400", cepBad.status === 400, cepBad.status);
  const cepNone = await api(a1, "GET", "/api/cep/00000000");
  t("CEP que não existe responde 404", cepNone.status === 404, `${cepNone.status} ${cepNone.text.slice(0, 100)}`);
  const cepViewer = await api(viewer, "GET", "/api/cep/70040010");
  t("CEP de Brasília devolve DF", cepViewer.status === 200 && cepViewer.json?.state === "DF", `${cepViewer.status} ${cepViewer.text.slice(0, 160)}`);

  let photoPath = null;
  if (PHOTO && fs.existsSync(PHOTO)) {
    const bytes = fs.readFileSync(PHOTO);
    photoPath = `${A}/${propA1.data.id}/${crypto.randomUUID()}.jpg`;
    const up = await a1.sb.storage.from("property-photos").upload(photoPath, bytes, { contentType: "image/jpeg" });
    t("corretor envia foto do imóvel", !up.error, up.error?.message);
    created.storage.push(photoPath);
    const row = await a1.sb.from("property_photos").insert({ account_id: A, property_id: propA1.data.id, storage_path: photoPath, position: 0 }).select("id").single();
    t("foto fica registrada no imóvel", !row.error, row.error?.message);
    const signed = await a1.sb.storage.from("property-photos").createSignedUrl(photoPath, 60);
    let signedStatus = 0;
    if (signed.data?.signedUrl) signedStatus = (await fetch(signed.data.signedUrl)).status;
    t("foto abre por endereço assinado", signedStatus === 200, signed.error?.message ?? signedStatus);
    const pub = await fetch(`${SUPA}/storage/v1/object/public/property-photos/${photoPath}`);
    t("foto não é pública (balde privado)", pub.status >= 400, pub.status);
    const bSigned = await ownerB.sb.storage.from("property-photos").createSignedUrl(photoPath, 60);
    t("conta B não consegue endereço assinado da foto da conta A", !!bSigned.error, "conseguiu");
    const bList = await ownerB.sb.storage.from("property-photos").list(`${A}/${propA1.data.id}`);
    t("conta B não lista as fotos da conta A", (bList.data ?? []).length === 0, j(bList.data));
    const bUp = await ownerB.sb.storage.from("property-photos").upload(`${A}/${propA1.data.id}/invasor.jpg`, bytes, { contentType: "image/jpeg" });
    t("conta B não envia arquivo para a pasta da conta A", !!bUp.error, "enviou");
    const gif = await a1.sb.storage.from("property-photos").upload(`${A}/${propA1.data.id}/x.gif`, bytes, { contentType: "image/gif" });
    t("tipo de arquivo fora da lista é recusado", !!gif.error, "enviou");
    const big = await a1.sb.storage.from("property-photos").upload(`${A}/${propA1.data.id}/grande.jpg`, Buffer.alloc(9 * 1024 * 1024, 1), { contentType: "image/jpeg" });
    t("arquivo acima de 8 MB é recusado", !!big.error, "enviou");
    const viewerUp = await viewer.sb.storage.from("property-photos").upload(`${A}/${propA1.data.id}/leitora.jpg`, bytes, { contentType: "image/jpeg" });
    t("leitora não envia foto", !!viewerUp.error, "enviou");
    const anonUp = await anon.storage.from("property-photos").upload(`${A}/${propA1.data.id}/anon.jpg`, bytes, { contentType: "image/jpeg" });
    t("visitante sem login não envia foto", !!anonUp.error, "enviou");
    const wrongRow = await a1.sb.from("property_photos").insert({ account_id: A, property_id: propA1.data.id, storage_path: `${B}/${propA1.data.id}/x.jpg` }).select("id");
    t("registro de foto com caminho de outra conta é recusado", !!wrongRow.error, "aceitou");
    const bRows = await ownerB.sb.from("property_photos").select("id");
    t("conta B não vê registros de foto da conta A", (bRows.data ?? []).length === 0, j(bRows.data));
  } else {
    note("PHOTO_FILE não informado: testes de foto pulados.");
  }

  // ------------------------------------------------------------------
  g("D. Visitas e tarefas");
  const base = new Date(Date.now() + 2 * 86400000);
  base.setUTCHours(13, 0, 0, 0);
  const at = (minutes) => new Date(base.getTime() + minutes * 60000).toISOString();
  const v1 = await a1.sb.from("visits").insert({ account_id: A, property_id: propA1.data.id, agent_id: a1.id, scheduled_at: at(0), ends_at: at(60) }).select("*").single();
  t("corretor agenda visita", !v1.error && v1.data?.status === "scheduled" && v1.data?.created_by === a1.id, v1.error?.message ?? j(v1.data));
  const v2 = await a2.sb.from("visits").insert({ account_id: A, property_id: propA1.data.id, agent_id: a2.id, scheduled_at: at(30), ends_at: at(90) }).select("id");
  t("segunda visita no mesmo imóvel e horário é recusada pelo banco", v2.error?.code === "23P01", v2.error?.code ?? "aceitou");
  const v3 = await a1.sb.from("visits").insert({ account_id: A, property_id: propA2.data.id, agent_id: a1.id, scheduled_at: at(30), ends_at: at(90) }).select("id");
  t("mesmo corretor em dois imóveis no mesmo horário é recusado", v3.error?.code === "23P01", v3.error?.code ?? "aceitou");
  const v4 = await a2.sb.from("visits").insert({ account_id: A, property_id: propA1.data.id, agent_id: a2.id, scheduled_at: at(60), ends_at: at(120) }).select("id").single();
  t("visita logo em seguida (sem sobrepor) é aceita", !v4.error, v4.error?.message);
  const v5 = await a2.sb.from("visits").insert({ account_id: A, property_id: propA1.data.id, agent_id: a2.id, scheduled_at: at(0), ends_at: at(60), status: "canceled" }).select("id").single();
  t("visita cancelada não bloqueia o horário", !v5.error, v5.error?.message);
  const cancel = await a1.sb.from("visits").update({ status: "canceled" }).eq("id", v1.data.id).select("status").single();
  const v6 = await a2.sb.from("visits").insert({ account_id: A, property_id: propA1.data.id, agent_id: a2.id, scheduled_at: at(10), ends_at: at(50) }).select("id").single();
  t("depois de cancelar, o horário fica livre para outra visita", cancel.data?.status === "canceled" && !v6.error, v6.error?.message);
  const reopen = await a1.sb.from("visits").update({ status: "confirmed" }).eq("id", v1.data.id).select("id");
  t("reativar a visita cancelada em horário já tomado é recusado", reopen.error?.code === "23P01", reopen.error?.code ?? "aceitou");
  const vBadOrder = await a1.sb.from("visits").insert({ account_id: A, property_id: propA2.data.id, agent_id: a1.id, scheduled_at: at(300), ends_at: at(240) }).select("id");
  t("visita que termina antes de começar é recusada", !!vBadOrder.error, "aceitou");
  const vLong = await a1.sb.from("visits").insert({ account_id: A, property_id: propA2.data.id, agent_id: a1.id, scheduled_at: at(300), ends_at: at(300 + 13 * 60) }).select("id");
  t("visita com mais de 12 horas é recusada", !!vLong.error, "aceitou");
  const vOtherAgent = await a1.sb.from("visits").insert({ account_id: A, property_id: propA2.data.id, agent_id: ownerB.id, scheduled_at: at(400), ends_at: at(460) }).select("id");
  t("visita com corretor de outra conta é recusada", !!vOtherAgent.error, "aceitou");
  const vOtherProp = await a1.sb.from("visits").insert({ account_id: A, property_id: sameCodeB.data.id, agent_id: a1.id, scheduled_at: at(500), ends_at: at(560) }).select("id");
  t("visita com imóvel de outra conta é recusada", !!vOtherProp.error, "aceitou");
  const vViewer = await viewer.sb.from("visits").insert({ account_id: A, property_id: propA2.data.id, agent_id: a1.id, scheduled_at: at(600), ends_at: at(660) }).select("id");
  t("leitora não agenda visita", !!vViewer.error, "aceitou");
  const vB = await ownerB.sb.from("visits").select("id");
  t("conta B não vê visitas da conta A", (vB.data ?? []).length === 0, j(vB.data));
  const done = await a2.sb.from("visits").update({ status: "done", feedback: "Cliente gostou" }).eq("id", v4.data.id).select("status, feedback").single();
  t("corretor marca visita como realizada com retorno", done.data?.status === "done" && done.data?.feedback === "Cliente gostou", done.error?.message);

  const task = await a1.sb.from("tasks").insert({ account_id: A, title: "Ligar para o proprietário", due_at: at(0), assigned_to: a2.id, property_id: propA1.data.id }).select("*").single();
  t("corretor cria tarefa para um colega", !task.error && task.data?.status === "open" && task.data?.completed_at === null, task.error?.message);
  t("o banco grava quem criou a tarefa", task.data?.created_by === a1.id, task.data?.created_by);
  const tDone = await a2.sb.from("tasks").update({ status: "done" }).eq("id", task.data.id).select("status, completed_at").single();
  t("concluir a tarefa grava a hora da conclusão", tDone.data?.status === "done" && !!tDone.data?.completed_at, j(tDone.data));
  const tOpen = await a2.sb.from("tasks").update({ status: "open" }).eq("id", task.data.id).select("status, completed_at").single();
  t("reabrir a tarefa limpa a hora da conclusão", tOpen.data?.status === "open" && tOpen.data?.completed_at === null, j(tOpen.data));
  const tEmpty = await a1.sb.from("tasks").insert({ account_id: A, title: "   " }).select("id");
  t("tarefa sem título é recusada", !!tEmpty.error, "aceitou");
  const tOther = await a1.sb.from("tasks").insert({ account_id: A, title: "x", assigned_to: ownerB.id }).select("id");
  t("tarefa para pessoa de outra conta é recusada", !!tOther.error, "aceitou");
  const tViewer = await viewer.sb.from("tasks").insert({ account_id: A, title: "x" }).select("id");
  t("leitora não cria tarefa", !!tViewer.error, "aceitou");
  const tB = await ownerB.sb.from("tasks").select("id");
  t("conta B não vê tarefas da conta A", (tB.data ?? []).length === 0, j(tB.data));

  // ------------------------------------------------------------------
  g("E. Distribuição de leads");
  const set0 = await ownerA.sb.from("lead_settings").upsert({ account_id: A, business_hours_enabled: false, response_minutes: 30, alert_minutes: [5, 15], max_passes: 2, pool_enabled: true, auto_distribute: true, memory_days: 90, agent_visibility: "all" }).select("*").single();
  t("dono grava os ajustes da distribuição", !set0.error, set0.error?.message);
  const setAgent = await a1.sb.from("lead_settings").update({ response_minutes: 1 }).eq("account_id", A).select("account_id");
  t("corretor não altera os ajustes", denied(setAgent), j(setAgent.data));
  const setBad = await ownerA.sb.from("lead_settings").update({ alert_minutes: [15, 5] }).eq("account_id", A).select("account_id");
  t("alertas fora de ordem são recusados", !!setBad.error, "aceitou");
  const setTz = await ownerA.sb.from("lead_settings").update({ timezone: "Marte/Olimpo" }).eq("account_id", A).select("account_id");
  t("fuso horário inexistente é recusado", !!setTz.error, "aceitou");

  async function lead(user, body) {
    return api(user, "POST", "/api/leads", body);
  }
  const noQueue = await lead(ownerA, { name: "Sem Fila", phone: phone(), message: "Quero visitar" });
  t("sem fila, o lead entra e vai para o bolsão", noQueue.status === 200 && noQueue.json?.status === "created" && noQueue.json?.distribution?.status === "pool", `${noQueue.status} ${noQueue.text.slice(0, 200)}`);
  const pipes = await admin.from("pipelines").select("id, name, pipeline_stages(name, position)").eq("account_id", A);
  const stages = (pipes.data?.[0]?.pipeline_stages ?? []).sort((x, y) => x.position - y.position).map((s) => s.name);
  t("o primeiro lead cria o funil padrão com 7 etapas", (pipes.data ?? []).length === 1 && stages.length === 7, j(stages));
  note("Etapas do funil padrão: " + stages.join(" > "));
  const d0 = await dealRow(noQueue.json.deal_id);
  t("lead do bolsão fica sem corretor e com hora de entrada no bolsão", d0.assigned_to === null && !!d0.pool_at && d0.lead_source === "manual", j({ a: d0.assigned_to, p: d0.pool_at, s: d0.lead_source }));

  const queue = await ownerA.sb.from("lead_queues").insert({ account_id: A, name: "Vendas", position: 0 }).select("*").single();
  t("dono cria fila", !queue.error, queue.error?.message);
  const qAgent = await a1.sb.from("lead_queues").insert({ account_id: A, name: "Fila do corretor" }).select("id");
  t("corretor não cria fila", !!qAgent.error, "aceitou");
  const mem = await ownerA.sb.from("lead_queue_members").insert([
    { queue_id: queue.data.id, account_id: A, user_id: a1.id, position: 0 },
    { queue_id: queue.data.id, account_id: A, user_id: a2.id, position: 1 },
  ]).select("user_id");
  t("dono põe os dois corretores na fila", !mem.error && mem.data.length === 2, mem.error?.message);
  const memOther = await ownerA.sb.from("lead_queue_members").insert({ queue_id: queue.data.id, account_id: A, user_id: ownerB.id }).select("user_id");
  t("pessoa de outra conta não entra na fila", !!memOther.error, "aceitou");

  const round = [];
  for (let i = 0; i < 4; i++) {
    const r = await lead(ownerA, { name: `Rodízio ${i + 1}`, phone: phone(), source: "site" });
    round.push(r.json?.distribution?.user_id ?? r.json?.distribution?.status ?? r.status);
  }
  const alternates = round[0] !== round[1] && round[0] === round[2] && round[1] === round[3] && [a1.id, a2.id].includes(round[0]) && [a1.id, a2.id].includes(round[1]);
  t("rodízio alterna entre os dois corretores (4 leads)", alternates, j(round.map((u) => (u === a1.id ? "c1" : u === a2.id ? "c2" : u))));

  const ph = phone();
  const first = await lead(ownerA, { name: "Cliente Repetido", phone: `(${ph.slice(0, 2)}) ${ph.slice(2, 7)}-${ph.slice(7)}` });
  const second = await lead(ownerA, { name: "Cliente Repetido", phone: `+55 ${ph.slice(0, 2)} ${ph.slice(2)}` });
  const third = await lead(ownerA, { name: "Outro nome", phone: `0${ph}` });
  t("o mesmo telefone escrito de três jeitos cai no mesmo contato e no mesmo negócio", first.json?.status === "created" && second.json?.status === "duplicate" && third.json?.status === "duplicate" && first.json.deal_id === second.json.deal_id && first.json.contact_id === third.json.contact_id, j([first.json?.status, second.json?.status, third.json?.status, first.text.slice(0, 80)]));
  const cRow = await admin.from("contacts").select("phone, name").eq("id", first.json.contact_id).single();
  t("telefone é gravado com o código do país (55)", cRow.data?.phone === `55${ph}`, cRow.data?.phone);
  t("nome do contato não é trocado por um lead repetido", cRow.data?.name === "Cliente Repetido", cRow.data?.name);
  const firstDeal = await dealRow(first.json.deal_id);
  t("lead repetido atualiza a data do último contato", !!firstDeal.last_lead_at && new Date(firstDeal.last_lead_at) >= new Date(firstDeal.received_at), j({ r: firstDeal.received_at, l: firstDeal.last_lead_at }));

  const fixo = await lead(ownerA, { name: "Fixo", phone: "(61) 3333-4444" });
  t("telefone fixo com DDD é aceito", fixo.status === 200 && fixo.json?.status === "created", `${fixo.status} ${fixo.text.slice(0, 120)}`);
  const onlyEmail = await lead(ownerA, { name: "Só Email", email: `so-email-${RUN}@exemplo.test` });
  t("lead só com e-mail é aceito", onlyEmail.status === 200 && onlyEmail.json?.status === "created", `${onlyEmail.status} ${onlyEmail.text.slice(0, 120)}`);
  const onlyEmail2 = await lead(ownerA, { name: "Só Email", email: `SO-EMAIL-${RUN}@exemplo.test` });
  t("mesmo e-mail em maiúsculas cai no mesmo negócio", onlyEmail2.json?.status === "duplicate" && onlyEmail2.json?.deal_id === onlyEmail.json?.deal_id, onlyEmail2.text.slice(0, 120));
  const missing = await lead(ownerA, { name: "Sem contato" });
  t("lead sem telefone nem e-mail é recusado (400)", missing.status === 400 && missing.json?.error === "missing_contact", `${missing.status} ${missing.text}`);
  const badPhone = await lead(ownerA, { name: "Telefone ruim", phone: "123" });
  t("telefone inválido é recusado (400)", badPhone.status === 400 && badPhone.json?.error === "invalid_phone", `${badPhone.status} ${badPhone.text}`);
  const badBody = await api(ownerA, "POST", "/api/leads", undefined, { raw: "não é json", headers: { "Content-Type": "application/json" } });
  t("corpo ilegível é recusado (400)", badBody.status === 400, badBody.status);
  const viewerLead = await lead(viewer, { name: "x", phone: phone() });
  t("leitora não cadastra lead (403)", viewerLead.status === 403, viewerLead.status);
  const agentLead = await lead(a1, { name: "Lead do corretor", phone: phone(), source: "plantao" });
  t("corretor cadastra lead e ele entra no rodízio", agentLead.status === 200 && agentLead.json?.distribution?.status === "assigned", agentLead.text.slice(0, 160));

  const keep = await lead(a2, { name: "Atendo eu", phone: phone(), keep_for_me: true });
  const keepDeal = keep.json?.deal_id ? await dealRow(keep.json.deal_id) : null;
  t("'atender eu mesmo' deixa o lead com quem cadastrou", keep.status === 200 && keepDeal?.assigned_to === p2.id, `${keep.status} ${j({ assigned: keepDeal?.assigned_to, want: p2.id })}`);
  const keepAsg = keep.json?.deal_id ? await assignments(keep.json.deal_id) : [];
  t("o histórico registra a atribuição manual", keepAsg.some((a) => a.kind === "manual" && a.assigned_user_id === a2.id && a.detail?.actor_user_id === a2.id), j(keepAsg.map((a) => [a.kind, a.status, a.detail])));
  const keepNotif = keep.json?.deal_id ? ((await admin.from("notifications").select("id").eq("deal_id", keep.json.deal_id).eq("user_id", a2.id)).data ?? []).length : -1;
  t("quem cadastrou para si não recebe aviso do próprio lead", keepNotif === 0, keepNotif);

  const withProp = await lead(ownerA, { name: "Com imóvel", phone: phone(), property_id: propA1.data.id });
  const withPropDeal = await dealRow(withProp.json.deal_id);
  t("lead cadastrado com imóvel fica ligado ao imóvel", withPropDeal.property_id === propA1.data.id, withPropDeal.property_id);
  const withForeignProp = await lead(ownerA, { name: "Imóvel de outra conta", phone: phone(), property_id: sameCodeB.data.id });
  const wfDeal = withForeignProp.json?.deal_id ? await dealRow(withForeignProp.json.deal_id) : null;
  t("imóvel de outra conta não é ligado ao lead", withForeignProp.status === 200 && wfDeal?.property_id === null, j(wfDeal?.property_id));

  // Pausa na fila
  await ownerA.sb.from("lead_queue_members").update({ is_paused: true }).eq("queue_id", queue.data.id).eq("user_id", a1.id);
  const paused = [];
  for (let i = 0; i < 2; i++) paused.push((await lead(ownerA, { name: `Pausa ${i}`, phone: phone() })).json?.distribution?.user_id);
  t("corretor pausado na fila não recebe lead", paused.every((u) => u === a2.id), j(paused.map((u) => (u === a1.id ? "c1" : u === a2.id ? "c2" : u))));
  await ownerA.sb.from("lead_queue_members").update({ is_paused: false }).eq("queue_id", queue.data.id).eq("user_id", a1.id);

  // Disponibilidade do próprio corretor
  const av = await a2.sb.from("agent_availability").upsert({ account_id: A, user_id: a2.id, is_available: false }).select("*").single();
  t("corretor se marca como indisponível", !av.error && av.data?.is_available === false, av.error?.message);
  const avOther = await a2.sb.from("agent_availability").upsert({ account_id: A, user_id: a1.id, is_available: false }).select("*");
  t("corretor não mexe na disponibilidade do colega", !!avOther.error, "aceitou");
  const unavailable = [];
  for (let i = 0; i < 2; i++) unavailable.push((await lead(ownerA, { name: `Indisp ${i}`, phone: phone() })).json);
  t("corretor indisponível não recebe lead", unavailable.every((r) => r?.distribution?.user_id === a1.id), j(unavailable.map((r) => r?.distribution)));
  const skippedDetails = [];
  for (const r of unavailable) skippedDetails.push((await assignments(r.deal_id)).at(-1)?.detail ?? {});
  t("o motivo de quem foi pulado fica gravado na explicação", skippedDetails.some((d) => (d.skipped ?? []).some((x) => x.user_id === a2.id && !!x.reason)), j(skippedDetails));
  await a2.sb.from("agent_availability").update({ is_available: true }).eq("account_id", A).eq("user_id", a2.id);

  // Plantão
  const now = new Date();
  const weekdayBrt = new Date(now.toLocaleString("en-US", { timeZone: "America/Sao_Paulo" })).getDay();
  const shift = await ownerA.sb.from("agent_shifts").insert({ account_id: A, user_id: a2.id, weekday: weekdayBrt, starts_at: "00:00", ends_at: "23:59" }).select("id").single();
  t("dono cadastra plantão", !shift.error, shift.error?.message);
  const shiftAgent = await a1.sb.from("agent_shifts").insert({ account_id: A, user_id: a1.id, weekday: weekdayBrt, starts_at: "00:00", ends_at: "23:59" }).select("id");
  t("corretor não cadastra plantão", !!shiftAgent.error, "aceitou");
  const shiftBad = await ownerA.sb.from("agent_shifts").insert({ account_id: A, user_id: a2.id, weekday: 9, starts_at: "08:00", ends_at: "12:00" }).select("id");
  t("dia da semana inválido no plantão é recusado", !!shiftBad.error, "aceitou");
  await ownerA.sb.from("lead_queues").update({ only_on_duty: true }).eq("id", queue.data.id);
  const duty = [];
  for (let i = 0; i < 3; i++) duty.push((await lead(ownerA, { name: `Plantão ${i}`, phone: phone() })).json?.distribution?.user_id);
  t("fila 'só quem está de plantão' entrega só ao plantonista", duty.every((u) => u === a2.id), j(duty.map((u) => (u === a1.id ? "c1" : u === a2.id ? "c2" : u))));
  await ownerA.sb.from("lead_queues").update({ only_on_duty: false }).eq("id", queue.data.id);
  await ownerA.sb.from("agent_shifts").delete().eq("id", shift.data.id);

  // Regras diretas
  const ruleUser = await ownerA.sb.from("lead_rules").insert({ account_id: A, name: "ZAP vai para o corretor 2", position: 0, source: "zap", target_type: "user", target_user_id: a2.id }).select("id").single();
  t("dono cria regra por origem", !ruleUser.error, ruleUser.error?.message);
  const ruleAgent = await a1.sb.from("lead_rules").insert({ account_id: A, name: "regra do corretor", target_type: "listing_agent" }).select("id");
  t("corretor não cria regra", !!ruleAgent.error, "aceitou");
  const ruleBad = await ownerA.sb.from("lead_rules").insert({ account_id: A, name: "regra torta", target_type: "user" }).select("id");
  t("regra sem destino é recusada", !!ruleBad.error, "aceitou");
  const zap = [];
  for (let i = 0; i < 2; i++) zap.push((await lead(ownerA, { name: `ZAP ${i}`, phone: phone(), source: "ZAP Imóveis" })).json);
  t("regra por origem manda os leads do ZAP para o corretor 2", zap.every((r) => r?.distribution?.user_id === a2.id && r?.distribution?.kind === "rule_user"), j(zap.map((r) => r?.distribution)));
  const zapDeal = await dealRow(zap[0].deal_id);
  t("origem escrita como 'ZAP Imóveis' é gravada como zap", zapDeal.lead_source === "zap", zapDeal.lead_source);
  const ruleListing = await ownerA.sb.from("lead_rules").insert({ account_id: A, name: "Captador atende o próprio imóvel", position: 1, neighborhoods: ["Centro"], target_type: "listing_agent" }).select("id").single();
  const la = [];
  for (let i = 0; i < 2; i++) la.push((await lead(ownerA, { name: `Captador ${i}`, phone: phone(), property_id: propA1.data.id })).json);
  t("regra do captador entrega ao corretor que captou o imóvel", !ruleListing.error && la.every((r) => r?.distribution?.user_id === a1.id && r?.distribution?.kind === "listing_agent"), j(la.map((r) => r?.distribution)));
  await ownerA.sb.from("lead_rules").update({ is_active: false }).in("id", [ruleUser.data.id, ruleListing.data.id]);
  const afterRules = await lead(ownerA, { name: "Regra desligada", phone: phone(), source: "zap" });
  t("regra desligada deixa de valer (volta para a fila)", afterRules.json?.distribution?.kind === "queue", j(afterRules.json?.distribution));

  // Atendimento, memória e fechamento
  const mLead = await lead(ownerA, { name: "Memória", phone: phone() });
  const mUser = mLead.json.distribution.user_id;
  const mAgent = mUser === a1.id ? a1 : a2;
  const otherAgent = mUser === a1.id ? a2 : a1;
  const attendOther = await otherAgent.sb.rpc("crm_mark_lead_attended", { p_deal_id: mLead.json.deal_id });
  t("corretor que não é o responsável não marca o lead como atendido", !!attendOther.error, "aceitou");
  const attend = await mAgent.sb.rpc("crm_mark_lead_attended", { p_deal_id: mLead.json.deal_id });
  const mAsg = await assignments(mLead.json.deal_id);
  const mDeal = await dealRow(mLead.json.deal_id);
  t("responsável marca o lead como atendido", !attend.error && mAsg.at(-1)?.status === "attended" && !!mDeal.first_attended_at, attend.error?.message ?? j([mAsg.at(-1)?.status, mDeal.first_attended_at]));
  const won = await mAgent.sb.from("deals").update({ status: "won" }).eq("id", mLead.json.deal_id).select("status, closed_at").single();
  t("corretor fecha o negócio como ganho", won.data?.status === "won", won.error?.message);
  const mPhone = (await admin.from("contacts").select("phone").eq("id", mLead.json.contact_id).single()).data.phone;
  const again = [];
  for (let i = 0; i < 1; i++) again.push((await lead(ownerA, { name: "Memória", phone: mPhone })).json);
  t("cliente que volta cria negócio novo e vai para o mesmo corretor (memória)", again[0]?.status === "created" && again[0]?.deal_id !== mLead.json.deal_id && again[0]?.distribution?.user_id === mUser && again[0]?.distribution?.kind === "memory", j(again[0]));

  // Teto de leads esperando
  await ownerA.sb.from("lead_queues").update({ max_waiting_leads: 1 }).eq("id", queue.data.id);
  const capped = await lead(ownerA, { name: "Teto", phone: phone() });
  t("com o teto de leads esperando atingido, o lead vai para o bolsão", capped.json?.distribution?.status === "pool", j(capped.json?.distribution));
  const cappedAsg = await assignments(capped.json.deal_id);
  t("a explicação do bolsão guarda quem foi pulado e por quê", (cappedAsg.at(-1)?.detail?.skipped ?? []).length >= 2, j(cappedAsg.at(-1)?.detail));
  await ownerA.sb.from("lead_queues").update({ max_waiting_leads: null }).eq("id", queue.data.id);

  // Bolsão: pegar o lead
  const claimViewer = await viewer.sb.rpc("crm_claim_pool_lead", { p_deal_id: capped.json.deal_id });
  t("leitora não pega lead do bolsão", !!claimViewer.error, "pegou");
  const claimB = await ownerB.sb.rpc("crm_claim_pool_lead", { p_deal_id: capped.json.deal_id });
  t("outra conta não pega lead do bolsão", !!claimB.error, "pegou");
  const claim1 = await a1.sb.rpc("crm_claim_pool_lead", { p_deal_id: capped.json.deal_id });
  const claimedDeal = await dealRow(capped.json.deal_id);
  t("corretor pega o lead do bolsão e ele fica com ele", !claim1.error && claimedDeal.assigned_to === p1.id && claimedDeal.pool_at === null, claim1.error?.message ?? j([claimedDeal.assigned_to, claimedDeal.pool_at]));
  const claim2 = await a2.sb.rpc("crm_claim_pool_lead", { p_deal_id: capped.json.deal_id });
  const claimedDeal2 = await dealRow(capped.json.deal_id);
  t("segundo corretor não tira o lead que já foi pego", claimedDeal2.assigned_to === p1.id, `${claim2.error?.message ?? j(claim2.data)} / ${claimedDeal2.assigned_to}`);

  // Redistribuição pelo gestor
  const rLead = await lead(ownerA, { name: "Redistribuir", phone: phone() });
  const rUser = rLead.json.distribution.user_id;
  const redAgent = await a1.sb.rpc("crm_distribute_deal", { p_deal_id: rLead.json.deal_id });
  t("corretor não redistribui lead", !!redAgent.error, "redistribuiu");
  const redB = await ownerB.sb.rpc("crm_distribute_deal", { p_deal_id: rLead.json.deal_id });
  t("outra conta não redistribui lead", !!redB.error, "redistribuiu");
  const red = await ownerA.sb.rpc("crm_distribute_deal", { p_deal_id: rLead.json.deal_id });
  const rAsg = await assignments(rLead.json.deal_id);
  t("gestor redistribui e o lead vai para outro corretor", !red.error && red.data?.user_id && red.data.user_id !== rUser, red.error?.message ?? j(red.data));
  t("o histórico guarda quem redistribuiu e de quem saiu", rAsg.at(-1)?.detail?.actor_user_id === ownerA.id && rAsg.at(-1)?.detail?.previous_user_id === rUser && rAsg.at(-2)?.status === "replaced", j(rAsg.map((a) => [a.kind, a.status, a.detail])));

  // Atribuição manual pelo gestor, direto no negócio
  const manLead = await lead(ownerA, { name: "Passar na mão", phone: phone() });
  const manFrom = manLead.json.distribution.user_id;
  const manTo = manFrom === a1.id ? p2 : p1;
  const manToUser = manFrom === a1.id ? a2 : a1;
  const man = await ownerA.sb.from("deals").update({ assigned_to: manTo.id }).eq("id", manLead.json.deal_id).select("assigned_to").single();
  const manAsg = await assignments(manLead.json.deal_id);
  t("gestor passa o negócio na mão e o histórico registra", !man.error && manAsg.at(-1)?.kind === "manual" && manAsg.at(-1)?.assigned_user_id === manToUser.id && manAsg.at(-1)?.detail?.actor_user_id === ownerA.id, man.error?.message ?? j(manAsg.map((a) => [a.kind, a.status, a.detail])));
  const manNotif = await admin.from("notifications").select("type, title, body").eq("deal_id", manLead.json.deal_id).eq("user_id", manToUser.id);
  t("quem recebeu o lead na mão é avisado", (manNotif.data ?? []).some((n) => n.type === "lead_assigned"), j(manNotif.data));

  // Cobrança: alertas e repasse por tempo
  const tLead = await lead(ownerA, { name: "Cobrança", phone: phone() });
  const tUser1 = tLead.json.distribution.user_id;
  let tp = (await pendingOf(tLead.json.deal_id))[0];
  t("lead distribuído tem prazo de atendimento de 30 minutos", !!tp?.deadline_at && Math.abs(new Date(tp.deadline_at) - new Date(tp.counting_from) - 30 * 60000) < 2000, j([tp?.counting_from, tp?.deadline_at]));
  await admin.from("lead_assignments").update({ counting_from: new Date(Date.now() - 6 * 60000).toISOString(), deadline_at: new Date(Date.now() + 24 * 60000).toISOString() }).eq("id", tp.id);
  await admin.rpc("crm_distribution_tick");
  tp = (await pendingOf(tLead.json.deal_id))[0];
  const alert1 = await admin.from("notifications").select("type, user_id, title").eq("deal_id", tLead.json.deal_id).eq("type", "lead_alert");
  t("aos 5 minutos sem atendimento o corretor é avisado", tp?.alert_level === 1 && (alert1.data ?? []).some((n) => n.user_id === tUser1), j([tp?.alert_level, alert1.data]));
  t("no primeiro alerta o gestor ainda não é avisado", !(alert1.data ?? []).some((n) => n.user_id === ownerA.id), j(alert1.data));
  await admin.from("lead_assignments").update({ counting_from: new Date(Date.now() - 16 * 60000).toISOString() }).eq("id", tp.id);
  await admin.rpc("crm_distribution_tick");
  tp = (await pendingOf(tLead.json.deal_id))[0];
  const alert2 = await admin.from("notifications").select("type, user_id").eq("deal_id", tLead.json.deal_id).eq("type", "lead_alert");
  t("aos 15 minutos o gestor também é avisado", tp?.alert_level === 2 && (alert2.data ?? []).some((n) => n.user_id === ownerA.id), j([tp?.alert_level, alert2.data]));
  await admin.rpc("crm_distribution_tick");
  const alert3 = await admin.from("notifications").select("id").eq("deal_id", tLead.json.deal_id).eq("type", "lead_alert");
  t("o alerta não se repete a cada minuto", (alert3.data ?? []).length === (alert2.data ?? []).length, `${(alert2.data ?? []).length} -> ${(alert3.data ?? []).length}`);

  await admin.from("lead_assignments").update({ deadline_at: new Date(Date.now() - 60000).toISOString() }).eq("id", tp.id);
  await admin.rpc("crm_distribution_tick");
  let tAsg = await assignments(tLead.json.deal_id);
  let tDeal = await dealRow(tLead.json.deal_id);
  const tUser2 = tAsg.at(-1)?.assigned_user_id;
  t("prazo vencido: o lead passa para o outro corretor", tAsg.some((a) => a.status === "expired" && a.assigned_user_id === tUser1) && tAsg.at(-1)?.status === "pending" && tUser2 && tUser2 !== tUser1, j(tAsg.map((a) => [a.kind, a.status, a.assigned_user_id === a1.id ? "c1" : a.assigned_user_id === a2.id ? "c2" : a.assigned_user_id])));
  const expNotif = await admin.from("notifications").select("type, user_id").eq("deal_id", tLead.json.deal_id).in("type", ["lead_expired", "lead_assigned"]);
  t("quem perdeu o lead é avisado e quem recebeu também", (expNotif.data ?? []).some((n) => n.type === "lead_expired" && n.user_id === tUser1) && (expNotif.data ?? []).some((n) => n.type === "lead_assigned" && n.user_id === tUser2), j(expNotif.data));
  tp = (await pendingOf(tLead.json.deal_id))[0];
  await admin.from("lead_assignments").update({ deadline_at: new Date(Date.now() - 60000).toISOString() }).eq("id", tp.id);
  await admin.rpc("crm_distribution_tick");
  tAsg = await assignments(tLead.json.deal_id);
  tDeal = await dealRow(tLead.json.deal_id);
  t("ninguém atendeu: o lead vai para o bolsão e sai da carteira", tDeal.assigned_to === null && !!tDeal.pool_at && tAsg.at(-1)?.status === "pool", j([tDeal.assigned_to, tDeal.pool_at, tAsg.map((a) => [a.kind, a.status])]));
  const poolNotif = await admin.from("notifications").select("type, user_id").eq("deal_id", tLead.json.deal_id).eq("type", "lead_pool");
  t("o gestor é avisado de que o lead foi para o bolsão", (poolNotif.data ?? []).some((n) => n.user_id === ownerA.id), j(poolNotif.data));

  // Atividade no negócio conta como atendimento
  const actLead = await lead(ownerA, { name: "Atividade", phone: phone() });
  const actUser = actLead.json.distribution.user_id === a1.id ? a1 : a2;
  const stageRows = (await admin.from("pipeline_stages").select("id, position").eq("pipeline_id", pipes.data[0].id).order("position")).data;
  const move = await actUser.sb.from("deals").update({ stage_id: stageRows[1].id }).eq("id", actLead.json.deal_id).select("stage_id").single();
  const actAsg = await assignments(actLead.json.deal_id);
  t("mover o negócio de etapa conta como atendimento", !move.error && actAsg.at(-1)?.status === "attended", move.error?.message ?? j(actAsg.map((a) => [a.kind, a.status])));

  // Sem distribuição automática
  await ownerA.sb.from("lead_settings").update({ auto_distribute: false }).eq("account_id", A);
  const manualMode = await lead(ownerA, { name: "Distribuição desligada", phone: phone() });
  const mmDeal = await dealRow(manualMode.json.deal_id);
  t("com a distribuição automática desligada o lead entra sem corretor", manualMode.status === 200 && mmDeal.assigned_to === null, j([manualMode.json?.distribution, mmDeal.assigned_to]));
  await ownerA.sb.from("lead_settings").update({ auto_distribute: true }).eq("account_id", A);

  // Funções internas não são chamáveis por usuário
  const direct = await a1.sb.rpc("crm_create_lead", { p_account: A, p_contact: first.json.contact_id });
  t("usuário logado não chama a função interna de criar lead", !!direct.error, "chamou");
  const directTick = await ownerA.sb.rpc("crm_distribution_tick");
  t("usuário logado não dispara a cobrança", !!directTick.error, "chamou");
  const anonTick = await anon.rpc("crm_distribution_tick");
  t("visitante sem login não dispara a cobrança", !!anonTick.error, "chamou");
  const anonCreate = await anon.rpc("crm_create_lead", { p_account: A, p_contact: first.json.contact_id });
  t("visitante sem login não cria lead pela função interna", !!anonCreate.error, "chamou");

  // ------------------------------------------------------------------
  g("F. Entradas de lead (portal, site, e-mail, API)");
  const srcAgent = await api(a1, "POST", "/api/leads/sources", { name: "x" });
  t("corretor não cria entrada (403)", srcAgent.status === 403, srcAgent.status);
  const srcEmpty = await api(ownerA, "POST", "/api/leads/sources", { name: "   " });
  t("entrada sem nome é recusada (400)", srcEmpty.status === 400, srcEmpty.status);
  const src = await api(ownerA, "POST", "/api/leads/sources", { name: "Site da imobiliária", kind: "webhook", default_source: "site" });
  const token = src.json?.token ?? "";
  t("dono cria entrada e recebe o token uma vez", src.status === 200 && token.startsWith("crmimob_in_") && token.length > 30, `${src.status} prefixo=${token.slice(0, 11)} tam=${token.length}`);
  const srcRow = (await admin.from("lead_sources").select("*").eq("id", src.json.id).single()).data;
  t("no banco fica só o resumo do token (SHA-256), nunca o token", srcRow.token_hash === crypto.createHash("sha256").update(token).digest("hex") && !j(srcRow).includes(token), "token em texto no banco");
  const srcAgentSees = await a1.sb.from("lead_sources").select("id");
  t("corretor não lê as entradas", (srcAgentSees.data ?? []).length === 0, j(srcAgentSees.data));
  const srcTamper = await ownerA.sb.from("lead_sources").update({ token_hash: "x".repeat(64) }).eq("id", src.json.id).select("id");
  t("nem o dono altera o resumo do token direto no banco", !!srcTamper.error, "alterou");
  const srcInsert = await ownerA.sb.from("lead_sources").insert({ account_id: A, name: "direto", token_hash: "y".repeat(64), token_prefix: "crmimob_in_y" }).select("id");
  t("entrada só nasce pelo servidor (inserção direta recusada)", !!srcInsert.error, "inseriu");

  const IN = `/api/leads/in/${token}`;
  const ping = await api(null, "GET", IN);
  t("o endereço da entrada responde ok para conferência", ping.status === 200 && ping.json?.ok === true, ping.status);

  const generic = await api(null, "POST", IN, { name: "Lead do Site", phone: phone(), email: `site-${RUN}@exemplo.test`, message: "Quero mais informações", property_code: "ap-r1" });
  t("formulário em JSON cria o lead", generic.status === 200 && generic.json?.status === "created", `${generic.status} ${generic.text}`);
  const logGeneric = (await admin.from("lead_intake_log").select("*").eq("source_id", src.json.id).order("received_at", { ascending: false }).limit(1)).data?.[0];
  const genericDeal = await dealRow(logGeneric.deal_id);
  t("o lead do site fica ligado ao imóvel pelo código do anúncio", genericDeal.property_id === propA1.data.id, genericDeal.property_id);
  t("a origem padrão da entrada (site) é gravada no lead", genericDeal.lead_source === "site", genericDeal.lead_source);
  t("a mensagem do cliente fica no lead", genericDeal.lead_message === "Quero mais informações", genericDeal.lead_message);
  t("o lead do site foi distribuído", genericDeal.assigned_to !== null, genericDeal.assigned_to);

  const portalId = `olx-${RUN}-1`;
  const portalBody = {
    leadOrigin: "VivaReal", timestamp: new Date().toISOString(), originLeadId: portalId, originListingId: "87027856",
    clientListingId: "CA-R2", name: "Cliente do Portal", email: `portal-${RUN}@exemplo.test`, ddd: "61", phone: phone().slice(2),
    message: "Olá, tenho interesse neste imóvel.", temperature: "Alta", transactionType: "RENT",
  };
  const portal = await api(null, "POST", IN, portalBody);
  t("lead no formato do portal (Grupo OLX) é aceito", portal.status === 200 && portal.json?.status === "created", `${portal.status} ${portal.text}`);
  const portalLog = (await admin.from("lead_intake_log").select("*").eq("source_id", src.json.id).eq("external_id", portalId).single()).data;
  const portalDeal = await dealRow(portalLog.deal_id);
  t("o portal é reconhecido como origem (vivareal) e o imóvel é ligado", portalDeal.lead_source === "vivareal" && portalDeal.property_id === propA2.data.id, j([portalDeal.lead_source, portalDeal.property_id]));
  t("dados extras do portal ficam guardados no lead", portalDeal.lead_meta?.temperature === "Alta" || j(portalDeal.lead_meta ?? {}).includes("Alta"), j(portalDeal.lead_meta));
  const portalContact = (await admin.from("contacts").select("phone").eq("id", portalDeal.contact_id).single()).data;
  t("DDD e telefone separados viram um número só com 55", portalContact.phone.startsWith("5561") && portalContact.phone.length === 13, portalContact.phone);
  const portalAgain = await api(null, "POST", IN, portalBody);
  t("reentrega do mesmo lead pelo portal não duplica", portalAgain.status === 200 && portalAgain.json?.status === "already_received", `${portalAgain.status} ${portalAgain.text}`);
  const portalCount = await admin.from("lead_intake_log").select("id", { count: "exact", head: true }).eq("source_id", src.json.id).eq("external_id", portalId);
  t("a reentrega não gera segundo registro", portalCount.count === 1, portalCount.count);

  const form = new URLSearchParams({ nome: "Lead do Formulário", telefone: `(61) 9${phone().slice(3, 7)}-${String(phoneCounter).padStart(4, "0")}`, mensagem: "Vi no site", "codigo do imovel": "AP-R1", origem: "Instagram" });
  const formRes = await api(null, "POST", IN, undefined, { raw: form.toString(), headers: { "Content-Type": "application/x-www-form-urlencoded" } });
  t("formulário comum (campos em português) cria o lead", formRes.status === 200 && formRes.json?.status === "created", `${formRes.status} ${formRes.text}`);
  const fd = new FormData();
  fd.set("Nome", "Lead Multipart");
  fd.set("WhatsApp", phone());
  fd.set("Mensagem", "Formulário com anexo");
  const fdRes = await fetch(APP + IN, { method: "POST", body: fd });
  const fdJson = await fdRes.json().catch(() => null);
  t("formulário multipart cria o lead", fdRes.status === 200 && fdJson?.status === "created", `${fdRes.status} ${j(fdJson)}`);

  const emailPhone = phone();
  const emailRes = await api(null, "POST", IN, {
    from: "Canal Pro <noreply@zapimoveis.com.br>", subject: "Novo lead para o seu anúncio AP-R1",
    text: `Você recebeu um novo contato.\nNome: Cliente do E-mail\nTelefone: (61) ${emailPhone.slice(2, 7)}-${emailPhone.slice(7)}\nE-mail: cliente-email-${RUN}@exemplo.test\nMensagem: Gostaria de agendar uma visita.\nCódigo do imóvel: AP-R1`,
  });
  t("e-mail de portal encaminhado cria o lead", emailRes.status === 200 && emailRes.json?.status === "created", `${emailRes.status} ${emailRes.text}`);
  const emailContact = (await admin.from("contacts").select("id, name, email, phone").eq("phone", `55${emailPhone}`).eq("account_id", A).maybeSingle()).data;
  t("o e-mail de portal é lido: nome, telefone e e-mail do cliente", emailContact?.name === "Cliente do E-mail" && emailContact?.email === `cliente-email-${RUN}@exemplo.test`, j(emailContact));
  const emailDeal = emailContact ? (await admin.from("deals").select("lead_source, property_id, lead_message").eq("contact_id", emailContact.id).single()).data : null;
  t("o e-mail de portal identifica o portal e o imóvel", emailDeal?.lead_source === "zap" && emailDeal?.property_id === propA1.data.id, j(emailDeal));
  const plainPhone = phone();
  const plain = await api(null, "POST", IN, undefined, { raw: `Nome: Texto Puro\nTelefone: ${plainPhone}\nMensagem: enviado como texto`, headers: { "Content-Type": "text/plain" } });
  t("texto puro (corpo de e-mail) cria o lead", plain.status === 200 && plain.json?.status === "created", `${plain.status} ${plain.text}`);

  const noContact = await api(null, "POST", IN, { name: "Sem contato", message: "esqueci o telefone" });
  t("lead sem telefone nem e-mail responde 422 e fica registrado", noContact.status === 422 && noContact.json?.error === "missing_contact", `${noContact.status} ${noContact.text}`);
  const rejected = (await admin.from("lead_intake_log").select("status, reason, raw").eq("source_id", src.json.id).eq("status", "rejected").order("received_at", { ascending: false }).limit(1)).data?.[0];
  t("a recusa guarda o que chegou, para o gestor conferir", rejected?.reason === "missing_contact" && (rejected?.raw ?? "").includes("esqueci o telefone"), j(rejected));
  const badPhoneIn = await api(null, "POST", IN, { name: "Telefone ruim", phone: "12" });
  t("telefone inválido responde 422", badPhoneIn.status === 422 && badPhoneIn.json?.error === "invalid_phone", `${badPhoneIn.status} ${badPhoneIn.text}`);
  const empty = await api(null, "POST", IN, undefined, { raw: "", headers: { "Content-Type": "application/json" } });
  t("corpo vazio responde 400", empty.status === 400, empty.status);
  const arr = await api(null, "POST", IN, [1, 2, 3]);
  t("lista no lugar de objeto responde 400", arr.status === 400, arr.status);
  const huge = await api(null, "POST", IN, { name: "x", phone: phone(), message: "a".repeat(600 * 1024) });
  t("corpo acima de 512 KB responde 413", huge.status === 413, huge.status);
  const unknownCode = await api(null, "POST", IN, { name: "Código desconhecido", phone: phone(), property_code: "NAO-EXISTE-9" });
  const ucLog = (await admin.from("lead_intake_log").select("deal_id, property_code").eq("source_id", src.json.id).order("received_at", { ascending: false }).limit(1)).data?.[0];
  const ucDeal = await dealRow(ucLog.deal_id);
  t("código de anúncio desconhecido não trava o lead e fica anotado", unknownCode.json?.status === "created" && ucDeal.property_id === null && ucDeal.lead_meta?.unmatched_property_code === "NAO-EXISTE-9", j([unknownCode.json, ucDeal.lead_meta]));
  const xss = await api(null, "POST", IN, { name: "<script>alert(1)</script>", phone: phone(), message: "<img src=x onerror=alert(1)>" });
  t("texto com HTML entra como texto, sem erro", xss.status === 200 && xss.json?.status === "created", `${xss.status} ${xss.text}`);

  const srcAfter = (await admin.from("lead_sources").select("received_count, last_received_at").eq("id", src.json.id).single()).data;
  t("a entrada conta os recebimentos e guarda o último horário", srcAfter.received_count >= 10 && !!srcAfter.last_received_at, j(srcAfter));
  const logOwner = await ownerA.sb.from("lead_intake_log").select("status").eq("source_id", src.json.id);
  const logAgent = await a1.sb.from("lead_intake_log").select("status");
  t("o dono vê o registro de recebimentos e o corretor não", (logOwner.data ?? []).length >= 10 && (logAgent.data ?? []).length === 0, `${(logOwner.data ?? []).length} / ${(logAgent.data ?? []).length}`);

  const off = await ownerA.sb.from("lead_sources").update({ is_active: false }).eq("id", src.json.id).select("is_active").single();
  const offPost = await api(null, "POST", IN, { name: "x", phone: phone() });
  t("entrada desligada para de aceitar (404)", off.data?.is_active === false && offPost.status === 404, `${offPost.status}`);
  await ownerA.sb.from("lead_sources").update({ is_active: true }).eq("id", src.json.id);
  const rotAgent = await api(a1, "POST", `/api/leads/sources/${src.json.id}/token`);
  t("corretor não troca o token (403)", rotAgent.status === 403, rotAgent.status);
  const rotB = await api(ownerB, "POST", `/api/leads/sources/${src.json.id}/token`);
  t("outra conta não troca o token da entrada (404)", rotB.status === 404, rotB.status);
  const rot = await api(ownerA, "POST", `/api/leads/sources/${src.json.id}/token`);
  const oldPost = await api(null, "POST", IN, { name: "x", phone: phone() });
  const newPost = await api(null, "POST", `/api/leads/in/${rot.json?.token}`, { name: "Token novo", phone: phone() });
  t("trocar o token derruba o endereço antigo e liga o novo", rot.status === 200 && rot.json?.token !== token && oldPost.status === 404 && newPost.json?.status === "created", `${rot.status} ${oldPost.status} ${newPost.status}`);

  const srcEmail = await api(ownerA, "POST", "/api/leads/sources", { name: "E-mail dos portais", kind: "email" });
  const mailOnly = await api(null, "POST", `/api/leads/in/${srcEmail.json?.token}`, { subject: "Contato", text: `Interessado: Maria Encaminhada\nCelular: ${phone()}\nObservação: quero ver no sábado` });
  t("entrada do tipo e-mail lê o texto encaminhado", srcEmail.status === 200 && mailOnly.json?.status === "created", `${mailOnly.status} ${mailOnly.text}`);
  const delSrc = await ownerA.sb.from("lead_sources").delete().eq("id", srcEmail.json.id).select("id");
  const delPost = await api(null, "POST", `/api/leads/in/${srcEmail.json?.token}`, { name: "x", phone: phone() });
  t("apagar a entrada derruba o endereço (404)", (delSrc.data ?? []).length === 1 && delPost.status === 404, `${delPost.status}`);

  // Conta B sem fila nem funil: lead pelo endereço público
  const srcB = await api(ownerB, "POST", "/api/leads/sources", { name: "Entrada B" });
  const leadB = await api(null, "POST", `/api/leads/in/${srcB.json.token}`, { name: "Lead da conta B", phone: phone() });
  const dealsB = (await admin.from("deals").select("id, account_id, assigned_to, pool_at").eq("account_id", B)).data ?? [];
  t("conta nova sem fila: lead do endereço público entra e vai para o bolsão", leadB.json?.status === "created" && dealsB.length === 1 && dealsB[0].assigned_to === null && !!dealsB[0].pool_at, j([leadB.json, dealsB]));
  const samePhoneOtherAccount = await api(null, "POST", `/api/leads/in/${srcB.json.token}`, { name: "Mesmo telefone, outra conta", phone: ph });
  const contactsSame = (await admin.from("contacts").select("id, account_id").eq("phone", `55${ph}`)).data ?? [];
  t("o mesmo telefone em duas contas vira dois contatos separados", samePhoneOtherAccount.json?.status === "created" && contactsSame.length === 2 && new Set(contactsSame.map((c) => c.account_id)).size === 2, j(contactsSame));

  // Chave de API
  const keyAgent = await api(a1, "POST", "/api/account/api-keys", { name: "x", scopes: ["leads:write"] });
  t("corretor não cria chave de API (403)", keyAgent.status === 403, keyAgent.status);
  const key = await api(ownerA, "POST", "/api/account/api-keys", { name: "Regressão leads", scopes: ["leads:write"] });
  t("dono cria chave de API com permissão de leads", key.status === 201 && !!key.json?.plaintext, `${key.status} ${key.text.slice(0, 120).replace(key.json?.plaintext ?? "@@", "<chave>")}`);
  const keyOther = await api(ownerA, "POST", "/api/account/api-keys", { name: "Regressão contatos", scopes: ["contacts:read", "contacts:write", "conversations:read"] });
  const keyBadScope = await api(ownerA, "POST", "/api/account/api-keys", { name: "x", scopes: ["leads:tudo"] });
  t("permissão desconhecida na chave é recusada (400)", keyBadScope.status === 400, keyBadScope.status);
  const bearer = (k) => ({ headers: { Authorization: `Bearer ${k}` } });
  const v1ok = await api(null, "POST", "/api/v1/leads", { name: "Lead da API", phone: phone(), source: "google", property_code: "AP-R1", message: "veio pela API" }, bearer(key.json.plaintext));
  const v1data = v1ok.json?.data ?? v1ok.json;
  t("POST /api/v1/leads com a chave cria o lead (201)", v1ok.status === 201 && v1data?.status === "created" && v1data?.property_matched === true, `${v1ok.status} ${v1ok.text.slice(0, 200)}`);
  const v1Deal = v1data?.deal_id ? await dealRow(v1data.deal_id) : null;
  t("lead da API pertence à conta da chave e foi distribuído", v1Deal?.account_id === A && v1Deal?.assigned_to !== null && v1Deal?.lead_source === "google", j([v1Deal?.account_id === A, v1Deal?.assigned_to, v1Deal?.lead_source]));
  const v1dup = await api(null, "POST", "/api/v1/leads", { name: "Lead da API", phone: (await admin.from("contacts").select("phone").eq("id", v1data.contact_id).single()).data.phone }, bearer(key.json.plaintext));
  t("lead repetido pela API responde 200 como duplicado", v1dup.status === 200 && (v1dup.json?.data ?? v1dup.json)?.status === "duplicate", `${v1dup.status} ${v1dup.text.slice(0, 120)}`);
  const v1scope = await api(null, "POST", "/api/v1/leads", { name: "x", phone: phone() }, bearer(keyOther.json.plaintext));
  t("chave sem a permissão de leads é recusada (403)", v1scope.status === 403, v1scope.status);
  const v1bad = await api(null, "POST", "/api/v1/leads", { name: "x", phone: phone() }, bearer("wacrm_live_" + "0".repeat(40)));
  t("chave inexistente é recusada (401)", v1bad.status === 401, v1bad.status);
  const v1arr = await api(null, "POST", "/api/v1/leads", [1], bearer(key.json.plaintext));
  t("corpo inválido na API responde 400", v1arr.status === 400, v1arr.status);
  const v1missing = await api(null, "POST", "/api/v1/leads", { name: "sem contato" }, bearer(key.json.plaintext));
  t("lead sem contato pela API responde 400", v1missing.status === 400, `${v1missing.status} ${v1missing.text.slice(0, 120)}`);
  const v1me = await api(null, "GET", "/api/v1/me", undefined, bearer(keyOther.json.plaintext));
  t("API da base: /api/v1/me responde com a chave", v1me.status === 200, `${v1me.status} ${v1me.text.slice(0, 120)}`);
  const v1contacts = await api(null, "GET", "/api/v1/contacts?limit=5", undefined, bearer(keyOther.json.plaintext));
  t("API da base: listar contatos responde", v1contacts.status === 200, `${v1contacts.status} ${v1contacts.text.slice(0, 120)}`);
  const v1newContact = await api(null, "POST", "/api/v1/contacts", { name: "Contato pela API", phone: `+55${phone()}` }, bearer(keyOther.json.plaintext));
  t("API da base: criar contato responde", [200, 201].includes(v1newContact.status), `${v1newContact.status} ${v1newContact.text.slice(0, 160)}`);
  const v1convs = await api(null, "GET", "/api/v1/conversations?limit=5", undefined, bearer(keyOther.json.plaintext));
  t("API da base: listar conversas responde", v1convs.status === 200, `${v1convs.status} ${v1convs.text.slice(0, 120)}`);

  // ------------------------------------------------------------------
  g("G. WhatsApp simulado (conversa nova vira lead)");
  if (META_SECRET && ENC_KEY && /^[0-9a-fA-F]{64}$/.test(ENC_KEY) && !process.env.ENCRYPTION_KEYS) {
    const encrypt = (text) => {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv("aes-256-gcm", Buffer.from(ENC_KEY, "hex"), iv);
      const ct = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
      return `${iv.toString("hex")}:${ct.toString("hex")}:${cipher.getAuthTag().toString("hex")}`;
    };
    const PNID = `REG${RUN}`;
    const cfg = await admin.from("whatsapp_config").insert({ user_id: ownerA.id, account_id: A, phone_number_id: PNID, access_token: encrypt("token-de-teste-local-sem-valor"), status: "connected" }).select("id").single();
    t("configuração de WhatsApp de teste gravada", !cfg.error, cfg.error?.message);
    const send = async (from, text, name = "Cliente do WhatsApp") => {
      const raw = JSON.stringify({
        object: "whatsapp_business_account",
        entry: [{ id: "WABA-REG", changes: [{ field: "messages", value: {
          messaging_product: "whatsapp", metadata: { display_phone_number: "5561900000000", phone_number_id: PNID },
          contacts: [{ profile: { name }, wa_id: from }],
          messages: [{ from, id: "wamid." + crypto.randomBytes(12).toString("hex"), timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: text } }],
        } }] }],
      });
      const sig = "sha256=" + crypto.createHmac("sha256", META_SECRET).update(raw).digest("hex");
      return api(null, "POST", "/api/whatsapp/webhook", undefined, { raw, headers: { "Content-Type": "application/json", "x-hub-signature-256": sig } });
    };
    const waPhone = `55${phone()}`;
    const w1 = await send(waPhone, "Olá, vi o anúncio do apartamento");
    t("mensagem assinada do WhatsApp é aceita (200)", w1.status === 200, `${w1.status} ${w1.text.slice(0, 120)}`);
    let waContact = null;
    let waDeals = [];
    for (let i = 0; i < 40; i++) {
      await sleep(500);
      waContact = (await admin.from("contacts").select("id, name, phone").eq("account_id", A).eq("phone", waPhone).maybeSingle()).data;
      if (waContact) {
        waDeals = (await admin.from("deals").select("*").eq("contact_id", waContact.id)).data ?? [];
        const msgs = (await admin.from("conversations").select("id, assigned_agent_id, messages(id)").eq("contact_id", waContact.id)).data ?? [];
        if (waDeals.length > 0 && msgs[0]?.messages?.length > 0) break;
      }
    }
    const waConv = waContact ? (await admin.from("conversations").select("id, assigned_agent_id, unread_count, last_message_text").eq("contact_id", waContact.id).maybeSingle()).data : null;
    const waMsgs = waConv ? (await admin.from("messages").select("id, sender_type, content_text").eq("conversation_id", waConv.id)).data ?? [] : [];
    t("a mensagem cria contato, conversa e mensagem na caixa de entrada", !!waContact && !!waConv && waMsgs.length === 1 && waMsgs[0].content_text === "Olá, vi o anúncio do apartamento", j([!!waContact, !!waConv, waMsgs]));
    t("a conversa nova vira lead no funil com origem whatsapp", waDeals.length === 1 && waDeals[0].lead_source === "whatsapp" && waDeals[0].status === "open", j(waDeals.map((d) => [d.lead_source, d.status])));
    const waAsg = waDeals[0] ? await assignments(waDeals[0].id) : [];
    const waUser = waAsg.at(-1)?.assigned_user_id;
    t("o lead do WhatsApp entra na distribuição", waAsg.at(-1)?.status === "pending" && [a1.id, a2.id].includes(waUser), j(waAsg.map((a) => [a.kind, a.status])));
    t("a conversa fica com o mesmo corretor do lead", waConv?.assigned_agent_id === waUser, j([waConv?.assigned_agent_id, waUser]));
    const waNotifs = (await admin.from("notifications").select("type, user_id, deal_id, conversation_id").eq("user_id", waUser).or(`deal_id.eq.${waDeals[0]?.id},conversation_id.eq.${waConv?.id}`)).data ?? [];
    t("o corretor recebe um aviso só (o do lead), sem aviso duplicado de conversa", waNotifs.filter((n) => n.type === "lead_assigned").length === 1 && waNotifs.filter((n) => n.type !== "lead_assigned" && n.type !== "lead_alert").length === 0, j(waNotifs.map((n) => n.type)));

    const w2 = await send(waPhone, "Ainda está disponível?");
    await sleep(2500);
    const waDeals2 = (await admin.from("deals").select("id").eq("contact_id", waContact.id)).data ?? [];
    const waMsgs2 = (await admin.from("messages").select("id").eq("conversation_id", waConv.id)).data ?? [];
    t("segunda mensagem do mesmo cliente não cria outro negócio", w2.status === 200 && waDeals2.length === 1 && waMsgs2.length === 2, j([waDeals2.length, waMsgs2.length]));

    const reply = await admin.from("messages").insert({ conversation_id: waConv.id, sender_type: "agent", sender_id: waUser, content_type: "text", content_text: "Olá! Está sim.", status: "sent" }).select("id").single();
    const waAsg2 = await assignments(waDeals[0].id);
    t("a resposta do corretor na conversa conta como atendimento", !reply.error && waAsg2.at(-1)?.status === "attended", reply.error?.message ?? j(waAsg2.map((a) => [a.kind, a.status])));

    // Regressão da base: atribuir conversa na mão continua avisando
    const otherUser = waUser === a1.id ? a2 : a1;
    const before = (await admin.from("notifications").select("id", { count: "exact", head: true }).eq("user_id", otherUser.id).eq("conversation_id", waConv.id)).count ?? 0;
    const assignConv = await ownerA.sb.from("conversations").update({ assigned_agent_id: otherUser.id }).eq("id", waConv.id).select("assigned_agent_id").single();
    const afterN = (await admin.from("notifications").select("type", { count: "exact" }).eq("user_id", otherUser.id).eq("conversation_id", waConv.id));
    t("base: atribuir conversa na mão continua gerando o aviso de conversa", !assignConv.error && (afterN.count ?? 0) === before + 1, `${before} -> ${afterN.count} ${j(afterN.data)}`);

    await ownerA.sb.from("lead_settings").update({ whatsapp_creates_lead: false }).eq("account_id", A);
    const waPhone2 = `55${phone()}`;
    await send(waPhone2, "Mensagem com a opção desligada", "Sem Lead");
    let c2 = null;
    for (let i = 0; i < 20 && !c2; i++) {
      await sleep(500);
      c2 = (await admin.from("contacts").select("id").eq("account_id", A).eq("phone", waPhone2).maybeSingle()).data;
    }
    await sleep(1500);
    const d2 = c2 ? (await admin.from("deals").select("id").eq("contact_id", c2.id)).data ?? [] : null;
    t("com 'WhatsApp vira lead' desligado, a conversa entra sem criar negócio", !!c2 && d2.length === 0, j([!!c2, d2]));
    await ownerA.sb.from("lead_settings").update({ whatsapp_creates_lead: true }).eq("account_id", A);
    await admin.from("whatsapp_config").delete().eq("id", cfg.data.id);
  } else {
    note("Sem META_APP_SECRET ou ENCRYPTION_KEY simples no ambiente: simulação de WhatsApp pulada.");
  }

  // ------------------------------------------------------------------
  g("H. Funil por imóvel");
  const funnel = await ownerA.sb.rpc("crm_property_funnel", { p_days: 90 });
  const fA1 = (funnel.data ?? []).find((r) => r.property_id === propA1.data.id);
  t("funil por imóvel devolve números do imóvel", !funnel.error && !!fA1 && fA1.leads >= 3, funnel.error?.message ?? j(fA1));
  t("o funil conta visitas marcadas e realizadas", !!fA1 && fA1.visits_upcoming >= 1 && fA1.visits_done >= 1, j(fA1));
  const funnelB = await ownerB.sb.rpc("crm_property_funnel", { p_days: 90 });
  t("o funil da conta B não traz imóveis da conta A", (funnelB.data ?? []).every((r) => r.property_id !== propA1.data.id && r.property_id !== propA2.data.id), j(funnelB.data));
  const funnelAnon = await anon.rpc("crm_property_funnel", { p_days: 90 });
  t("visitante sem login não lê o funil", !!funnelAnon.error || (funnelAnon.data ?? []).length === 0, j(funnelAnon.data));

  // ------------------------------------------------------------------
  g("I. Corretor só vê os seus");
  const all1 = await a1.sb.from("deals").select("id, assigned_to");
  const totalDeals = (await admin.from("deals").select("id", { count: "exact", head: true }).eq("account_id", A)).count;
  t("no modo aberto o corretor vê todos os negócios da conta", (all1.data ?? []).length === totalDeals, `${(all1.data ?? []).length} de ${totalDeals}`);
  const own = await ownerA.sb.from("lead_settings").update({ agent_visibility: "own" }).eq("account_id", A).select("agent_visibility").single();
  t("dono liga o modo 'corretor só vê os seus'", own.data?.agent_visibility === "own", own.error?.message);
  const mine1 = (await admin.from("deals").select("id").eq("account_id", A).eq("assigned_to", p1.id)).data.map((d) => d.id).sort();
  const pool1 = (await admin.from("deals").select("id").eq("account_id", A).not("pool_at", "is", null)).data.map((d) => d.id);
  const sees1 = ((await a1.sb.from("deals").select("id, assigned_to, pool_at")).data ?? []);
  t("corretor 1 vê exatamente os negócios dele e os do bolsão", j(sees1.map((d) => d.id).sort()) === j([...mine1, ...pool1].sort()) && sees1.every((d) => d.assigned_to === p1.id || d.pool_at !== null), `${sees1.length} vistos, ${mine1.length} dele, ${pool1.length} no bolsão`);
  const unassignedNoPool = (await admin.from("deals").select("id").eq("account_id", A).is("assigned_to", null).is("pool_at", null)).data ?? [];
  const seesUnassigned = unassignedNoPool.length ? ((await a1.sb.from("deals").select("id").in("id", unassignedNoPool.map((d) => d.id))).data ?? []).length : 0;
  t("lead sem dono que não está no bolsão fica só com o gestor", unassignedNoPool.length > 0 && seesUnassigned === 0, `${seesUnassigned} de ${unassignedNoPool.length}`);
  const other2 = (await admin.from("deals").select("id, contact_id").eq("account_id", A).eq("assigned_to", p2.id).limit(1)).data[0];
  const peek = await a1.sb.from("deals").select("id").eq("id", other2.id);
  t("corretor 1 não abre negócio do corretor 2", (peek.data ?? []).length === 0, j(peek.data));
  const peekUpd = await a1.sb.from("deals").update({ title: "invadido" }).eq("id", other2.id).select("id");
  t("corretor 1 não altera negócio do corretor 2", denied(peekUpd), j(peekUpd.data));
  const peekContact = await a1.sb.from("contacts").select("id").eq("id", other2.contact_id);
  t("corretor 1 não vê o contato de um negócio do corretor 2", (peekContact.data ?? []).length === 0, j(peekContact.data));
  const myContacts = ((await a1.sb.from("contacts").select("id")).data ?? []).length;
  const totalContacts = (await admin.from("contacts").select("id", { count: "exact", head: true }).eq("account_id", A)).count;
  t("corretor 1 vê só parte dos contatos da conta", myContacts > 0 && myContacts < totalContacts, `${myContacts} de ${totalContacts}`);
  const asg1 = ((await a1.sb.from("lead_assignments").select("assigned_user_id, deal_id")).data ?? []);
  t("corretor 1 só vê o histórico de distribuição dos leads dele", asg1.length > 0 && asg1.every((a) => a.assigned_user_id === a1.id || mine1.includes(a.deal_id)), `${asg1.length} linhas`);
  const visits1 = ((await a1.sb.from("visits").select("id, agent_id, created_by, deal_id")).data ?? []);
  t("corretor 1 só vê as visitas dele", visits1.every((v) => v.agent_id === a1.id || v.created_by === a1.id || mine1.includes(v.deal_id)), j(visits1.map((v) => [v.agent_id === a1.id, v.created_by === a1.id])));
  const visitsAll = (await admin.from("visits").select("id", { count: "exact", head: true }).eq("account_id", A)).count;
  t("há visitas de colegas que o corretor 1 deixou de ver", visits1.length < visitsAll, `${visits1.length} de ${visitsAll}`);
  const stillBlocked = await a1.sb.from("visits").insert({ account_id: A, property_id: propA1.data.id, agent_id: a1.id, scheduled_at: at(20), ends_at: at(40) }).select("id");
  t("mesmo sem ver a visita do colega, o conflito de horário continua barrado", stillBlocked.error?.code === "23P01", stillBlocked.error?.code ?? "aceitou");
  const tasks1 = ((await a2.sb.from("tasks").select("id, assigned_to, created_by")).data ?? []);
  t("corretor só vê tarefas que criou ou que são dele", tasks1.every((x) => x.assigned_to === a2.id || x.created_by === a2.id), j(tasks1));
  const ownerSees = ((await ownerA.sb.from("deals").select("id")).data ?? []).length;
  t("o dono continua vendo tudo", ownerSees === totalDeals, `${ownerSees} de ${totalDeals}`);
  const firstStage = stageRows[0].id;
  const newDeal = await a1.sb.from("deals").insert({ account_id: A, user_id: a1.id, pipeline_id: pipes.data[0].id, stage_id: firstStage, title: "Negócio criado pelo corretor" }).select("id, assigned_to").single();
  t("negócio criado pelo corretor no modo restrito já nasce dele", !newDeal.error && newDeal.data?.assigned_to === p1.id, newDeal.error?.message ?? j(newDeal.data));
  const steal = await a1.sb.from("deals").update({ assigned_to: p2.id }).eq("id", newDeal.data?.id).select("id, assigned_to");
  note(`Corretor passando o próprio negócio a um colega no modo restrito: ${steal.error ? "recusado (" + steal.error.message.slice(0, 80) + ")" : "resultado " + j(steal.data)}`);
  const poolVisible = ((await a1.sb.from("deals").select("id, pool_at").not("pool_at", "is", null)).data ?? []).length;
  const poolTotal = (await admin.from("deals").select("id", { count: "exact", head: true }).eq("account_id", A).not("pool_at", "is", null).eq("status", "open")).count;
  note(`No modo restrito o corretor enxerga ${poolVisible} de ${poolTotal} leads do bolsão.`);
  const leadOwn = await lead(a1, { name: "Lead no modo restrito", phone: phone(), keep_for_me: true });
  const leadOwnDeal = leadOwn.json?.deal_id ? await dealRow(leadOwn.json.deal_id) : null;
  t("corretor cadastra lead para si no modo restrito", leadOwn.status === 200 && leadOwnDeal?.assigned_to === p1.id, `${leadOwn.status} ${leadOwn.text.slice(0, 120)}`);
  const leadOwnSees = leadOwn.json?.deal_id ? ((await a1.sb.from("deals").select("id").eq("id", leadOwn.json.deal_id)).data ?? []).length : 0;
  t("e enxerga o lead que acabou de cadastrar", leadOwnSees === 1, leadOwnSees);
  const leadOwnAsg = leadOwn.json?.deal_id ? await assignments(leadOwn.json.deal_id) : [];
  t("o histórico mostra que foi ele mesmo quem pegou o lead", leadOwnAsg.length === 1 && leadOwnAsg[0].kind === "manual" && leadOwnAsg[0].assigned_user_id === a1.id && leadOwnAsg[0].detail?.actor_user_id === a1.id, j(leadOwnAsg.map((a) => [a.kind, a.status, a.detail])));
  const leadOwnNotif = leadOwn.json?.deal_id ? ((await admin.from("notifications").select("id").eq("deal_id", leadOwn.json.deal_id).eq("user_id", a1.id)).data ?? []).length : -1;
  t("ele não recebe aviso do lead que ele mesmo cadastrou", leadOwnNotif === 0, leadOwnNotif);
  // Contornos do modo restrito achados na auditoria de 2026-12-27.
  const alvo = (await admin.from("contacts").select("id, phone").eq("id", other2.contact_id).single()).data;
  const antesDoAlvo = (await admin.from("deals").select("id").eq("contact_id", alvo.id).eq("assigned_to", p1.id)).data.length;
  const tomar = await lead(a1, { name: "Tentativa", phone: alvo.phone, keep_for_me: true, property_id: propA1.data.id });
  t("cadastrar o telefone do cliente do colega não revela o cadastro dele", tomar.status === 200 && !tomar.json?.contact_id && !tomar.json?.deal_id && tomar.json?.status === "created", tomar.text.slice(0, 160));
  const depoisDoAlvo = (await admin.from("deals").select("id").eq("contact_id", alvo.id).eq("assigned_to", p1.id)).data.length;
  t("nem entrega o cliente do colega a quem cadastrou", depoisDoAlvo === antesDoAlvo, `${antesDoAlvo} -> ${depoisDoAlvo}`);
  const semFiltro = await fetch(`${SUPA}/rest/v1/deals`, {
    method: "PATCH",
    headers: { apikey: ANON, authorization: `Bearer ${(await a1.sb.auth.getSession()).data.session.access_token}`, "content-type": "application/json", prefer: "return=minimal" },
    body: j({ assigned_to: p1.id }),
  });
  const doColega = (await admin.from("deals").select("assigned_to").eq("id", other2.id).single()).data;
  t("alteração sem filtro nenhum não alcança o negócio do colega", doColega.assigned_to === p2.id, semFiltro.status);
  for (const [metodo, caminho] of [["POST", "/api/automations"], ["POST", "/api/automations/engine"], ["POST", "/api/flows"], ["POST", "/api/whatsapp/broadcast"]]) {
    const r = await api(a1, metodo, caminho, { name: "x", trigger_type: "new_message_received", is_active: true });
    t(`corretor não usa ${metodo} ${caminho}`, r.status === 403, r.status);
  }

  const viewerOwn = ((await viewer.sb.from("deals").select("id")).data ?? []).length;
  const totalOwnMode = (await admin.from("deals").select("id", { count: "exact", head: true }).eq("account_id", A)).count;
  t("no modo restrito a leitora continua vendo tudo (só leitura)", viewerOwn === totalOwnMode, `${viewerOwn} de ${totalOwnMode}`);
  const back = await ownerA.sb.from("lead_settings").update({ agent_visibility: "all" }).eq("account_id", A).select("agent_visibility").single();
  const allAgain = ((await a1.sb.from("deals").select("id")).data ?? []).length;
  const totalNow = (await admin.from("deals").select("id", { count: "exact", head: true }).eq("account_id", A)).count;
  t("desligando o modo, o corretor volta a ver tudo", back.data?.agent_visibility === "all" && allAgain === totalNow, `${allAgain} de ${totalNow}`);

  // ------------------------------------------------------------------
  g("J. Isolamento entre imobiliárias e visitante sem login");
  const tables = ["visits", "tasks", "lead_queues", "lead_queue_members", "lead_rules", "lead_assignments", "lead_intake_log", "agent_shifts", "agent_availability", "property_photos"];
  for (const table of tables) {
    const rB = await ownerB.sb.from(table).select("account_id");
    const leak = (rB.data ?? []).filter((r) => r.account_id === A).length;
    t(`conta B não lê ${table} da conta A`, leak === 0, `${leak} linhas vazadas`);
  }
  for (const table of ["deals", "contacts", "lead_sources", "lead_settings", "properties", "notifications"]) {
    const rB = await ownerB.sb.from(table).select("account_id");
    const leak = (rB.data ?? []).filter((r) => r.account_id === A).length;
    t(`conta B não lê ${table} da conta A`, leak === 0 && !rB.error, rB.error?.message ?? `${leak} linhas vazadas`);
  }
  for (const table of [...tables, "deals", "contacts", "lead_sources", "lead_settings", "properties"]) {
    const rAnon = await anon.from(table).select("account_id").limit(3);
    t(`visitante sem login não lê ${table}`, !!rAnon.error || (rAnon.data ?? []).length === 0, j(rAnon.data));
  }
  const bQueueMember = await ownerB.sb.from("lead_queue_members").insert({ queue_id: queue.data.id, account_id: B, user_id: ownerB.id }).select("user_id");
  t("conta B não se coloca na fila da conta A", !!bQueueMember.error, "entrou");
  const bRule = await ownerB.sb.from("lead_rules").insert({ account_id: B, name: "regra cruzada", target_type: "queue", target_queue_id: queue.data.id }).select("id");
  t("conta B não aponta regra para a fila da conta A", !!bRule.error, "criou");
  const bVisit = await ownerB.sb.from("visits").insert({ account_id: B, property_id: propA1.data.id, agent_id: ownerB.id, scheduled_at: at(900), ends_at: at(960) }).select("id");
  t("conta B não agenda visita em imóvel da conta A", !!bVisit.error, "agendou");
  const bTask = await ownerB.sb.from("tasks").insert({ account_id: B, title: "tarefa cruzada", deal_id: other2.id }).select("id");
  t("conta B não liga tarefa a negócio da conta A", !!bTask.error, "criou");
  const bAttend = await ownerB.sb.rpc("crm_mark_lead_attended", { p_deal_id: other2.id });
  t("conta B não marca lead da conta A como atendido", !!bAttend.error, "marcou");
  const bSettings = await ownerB.sb.from("lead_settings").update({ agent_visibility: "own" }).eq("account_id", A).select("account_id");
  t("conta B não altera os ajustes da conta A", denied(bSettings), j(bSettings.data));
  const bDealProp = await ownerB.sb.from("deals").update({ property_id: propA1.data.id }).eq("id", dealsB[0].id).select("id");
  t("conta B não liga negócio seu a imóvel da conta A", !!bDealProp.error || denied(bDealProp), j(bDealProp.data));

  // ------------------------------------------------------------------
  g("K. Base do sistema (não pode ter quebrado)");
  for (const path of ["/api/account/api-keys", "/api/account/invitations", "/api/automations", "/api/flows", "/api/flows/templates", "/api/quick-replies", "/api/ai/config", "/api/ai/usage", "/api/ai/knowledge", "/api/whatsapp/config"]) {
    const r = await api(ownerA, "GET", path);
    t(`GET ${path} responde sem erro de servidor`, r.status < 500 && r.status !== 401 && r.status !== 403, `${r.status} ${r.text.slice(0, 120)}`);
  }
  const pipe2 = await ownerA.sb.from("pipelines").insert({ account_id: A, user_id: ownerA.id, name: "Locação" }).select("id").single();
  const st = await ownerA.sb.from("pipeline_stages").insert([{ pipeline_id: pipe2.data?.id, name: "Novo", position: 0 }, { pipeline_id: pipe2.data?.id, name: "Fechado", position: 1 }]).select("id, position");
  t("criar funil e etapas continua funcionando", !pipe2.error && !st.error && st.data.length === 2, pipe2.error?.message ?? st.error?.message);
  const contactBase = await a1.sb.from("contacts").insert({ account_id: A, user_id: a1.id, phone: `55${phone()}`, name: "Contato da base" }).select("id").single();
  t("criar contato direto continua funcionando", !contactBase.error, contactBase.error?.message);
  const dealBase = await a1.sb.from("deals").insert({ account_id: A, user_id: a1.id, pipeline_id: pipe2.data.id, stage_id: st.data[0].id, title: "Negócio comum", value: 2500, contact_id: contactBase.data.id, property_id: propA2.data.id }).select("id, currency, assigned_to").single();
  t("criar negócio comum (sem ser lead) continua funcionando", !dealBase.error, dealBase.error?.message);
  t("negócio novo nasce em reais", dealBase.data?.currency === "BRL", dealBase.data?.currency);
  const dealMove = await a1.sb.from("deals").update({ stage_id: st.data[1].id, value: 2600 }).eq("id", dealBase.data.id).select("stage_id, value").single();
  t("mover e editar negócio comum continua funcionando", dealMove.data?.stage_id === st.data[1].id && Number(dealMove.data?.value) === 2600, dealMove.error?.message);
  const dealLost = await a1.sb.from("deals").update({ status: "lost" }).eq("id", dealBase.data.id).select("status, closed_at").single();
  t("perder negócio grava a data de fechamento", dealLost.data?.status === "lost" && !!dealLost.data?.closed_at, j(dealLost.data));
  const noteRow = await a1.sb.from("contact_notes").insert({ account_id: A, contact_id: contactBase.data.id, user_id: a1.id, note_text: "Anotação de teste" }).select("id").single();
  t("anotação no contato continua funcionando", !noteRow.error, noteRow.error?.message);
  const tagAgent = await a1.sb.from("tags").insert({ account_id: A, user_id: a1.id, name: `tag-corretor-${RUN}` }).select("id");
  t("base: corretor não cria etiqueta (regra da base, só gestor)", !!tagAgent.error, "criou");
  const tag = await ownerA.sb.from("tags").insert({ account_id: A, user_id: ownerA.id, name: `tag-${RUN}` }).select("id").single();
  const ctag = tag.data ? await a1.sb.from("contact_tags").insert({ contact_id: contactBase.data.id, tag_id: tag.data.id }).select("id").single() : { error: tag.error };
  t("etiqueta no contato continua funcionando", !tag.error && !ctag.error, tag.error?.message ?? ctag.error?.message);
  const delProp = await a1.sb.from("properties").delete().eq("id", propA2.data.id).select("id");
  const dealAfterDel = await dealRow(dealBase.data.id);
  t("apagar imóvel não apaga o negócio, só desfaz o vínculo", (delProp.data ?? []).length === 1 && !!dealAfterDel && dealAfterDel.property_id === null, j([delProp.error?.message, dealAfterDel?.property_id]));
  const delContactWithDeal = await ownerA.sb.from("contacts").delete().eq("id", contactBase.data.id).select("id");
  note(`Apagar contato com negócio: ${delContactWithDeal.error ? "recusado: " + delContactWithDeal.error.message.slice(0, 80) : "apagou " + (delContactWithDeal.data ?? []).length}`);
  const notifA1 = await a1.sb.from("notifications").select("id, type, read_at").limit(50);
  t("corretor lê as próprias notificações", !notifA1.error && (notifA1.data ?? []).length > 0, notifA1.error?.message ?? 0);
  const markRead = notifA1.data?.[0] ? await a1.sb.from("notifications").update({ read_at: new Date().toISOString() }).eq("id", notifA1.data[0].id).select("read_at").single() : { error: { message: "sem notificação" } };
  t("marcar notificação como lida funciona", !markRead.error && !!markRead.data?.read_at, markRead.error?.message);
  const notifCross = await a1.sb.from("notifications").select("user_id");
  t("corretor não lê notificação de outra pessoa", (notifCross.data ?? []).every((n) => n.user_id === a1.id), j((notifCross.data ?? []).filter((n) => n.user_id !== a1.id).length));

  // ------------------------------------------------------------------
  g("L. Limite de requisições na entrada pública");
  {
    const bogus = "crmimob_in_" + crypto.randomBytes(20).toString("hex");
    const codes = {};
    let first429 = 0;
    for (let i = 1; i <= 125; i++) {
      const r = await fetch(`${APP}/api/leads/in/${bogus}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      codes[r.status] = (codes[r.status] ?? 0) + 1;
      if (r.status === 429 && !first429) first429 = i;
      await r.arrayBuffer();
    }
    t("depois de 120 envios por minuto no mesmo endereço, a entrada responde 429", first429 === 121 && codes[404] === 120, j({ first429, codes }));
  }

  // ------------------------------------------------------------------
  g("M. Leitora (só leitura) nas tabelas novas");
  for (const [table, row] of [
    ["lead_queues", { account_id: A, name: "fila da leitora" }],
    ["lead_rules", { account_id: A, name: "regra da leitora", target_type: "listing_agent" }],
    ["agent_availability", { account_id: A, user_id: viewer.id, is_available: false }],
    ["agent_shifts", { account_id: A, user_id: viewer.id, weekday: 1, starts_at: "08:00", ends_at: "12:00" }],
    ["lead_settings", { account_id: A, response_minutes: 5 }],
  ]) {
    const r = table === "lead_settings" ? await viewer.sb.from(table).update(row).eq("account_id", A).select("account_id") : await viewer.sb.from(table).insert(row).select("*");
    t(`leitora não grava em ${table}`, denied(r), j(r.data));
  }
  const viewerReads = await viewer.sb.from("lead_queues").select("id");
  t("leitora lê as filas", (viewerReads.data ?? []).length === 1, (viewerReads.data ?? []).length);
}

async function cleanup() {
  if (KEEP) {
    console.log("\n(KEEP=1: contas de teste mantidas)");
    return;
  }
  const problems = [];
  if (created.storage.length) {
    const r = await admin.storage.from("property-photos").remove(created.storage);
    if (r.error) problems.push("storage: " + r.error.message);
  }
  for (const acc of created.accounts) {
    for (const table of ["notifications", "lead_intake_log", "lead_assignments", "lead_sources", "lead_rules", "lead_queue_members", "lead_queues", "agent_shifts", "agent_availability", "lead_settings", "visits", "tasks", "property_photos", "api_keys", "account_invitations", "whatsapp_config"]) {
      const r = await admin.from(table).delete().eq("account_id", acc);
      if (r.error) problems.push(`${table}: ${r.error.message}`);
    }
    const convs = (await admin.from("conversations").select("id").eq("account_id", acc)).data ?? [];
    if (convs.length) await admin.from("messages").delete().in("conversation_id", convs.map((c) => c.id));
    for (const table of ["deals", "conversations", "contact_notes", "tags", "contacts", "properties"]) {
      const r = await admin.from(table).delete().eq("account_id", acc);
      if (r.error) problems.push(`${table}: ${r.error.message}`);
    }
    const pipes = (await admin.from("pipelines").select("id").eq("account_id", acc)).data ?? [];
    if (pipes.length) {
      await admin.from("pipeline_stages").delete().in("pipeline_id", pipes.map((p) => p.id));
      await admin.from("pipelines").delete().eq("account_id", acc);
    }
  }
  for (const acc of created.accounts) {
    await admin.from("profiles").delete().eq("account_id", acc);
    await admin.from("accounts").delete().eq("id", acc);
  }
  for (const u of created.users) {
    const r = await admin.auth.admin.deleteUser(u.id);
    if (r.error) problems.push(`usuario ${u.tag}: ${r.error.message}`);
  }
  const left = await admin.from("accounts").select("id", { count: "exact", head: true }).in("id", created.accounts);
  const leftUsers = await admin.from("profiles").select("id", { count: "exact", head: true }).like("email", `reg${RUN}-%`);
  console.log(`\nLimpeza: contas restantes ${left.count ?? "?"}, perfis restantes ${leftUsers.count ?? "?"}${problems.length ? " | avisos: " + problems.slice(0, 6).join("; ") : ""}`);
}

let crashed = null;
try {
  await main();
} catch (error) {
  crashed = error;
  console.error("\nERRO NO ROTEIRO:", error?.stack ?? error);
}
try {
  await cleanup();
} catch (error) {
  console.error("Limpeza falhou:", error?.message ?? error);
}
const real = results.filter((r) => !r.note);
const failed = real.filter((r) => !r.ok);
console.log(`\nRESUMO: ${real.length - failed.length} de ${real.length} verificações passaram${crashed ? " (roteiro interrompido por erro)" : ""}`);
for (const f of failed) console.log(`  FALHOU [${f.group}] ${f.name} -> ${f.detail.slice(0, 300)}`);
if (OUT) fs.writeFileSync(OUT, JSON.stringify({ run: RUN, app: APP, crashed: crashed ? String(crashed) : null, results }, null, 2));
process.exit(failed.length || crashed ? 1 : 0);
