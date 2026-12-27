// Prova do tempo real do aplicativo de instalar, com o mesmo cliente que o navegador usa.
//
// Cria duas imobiliárias, inscreve uma pessoa de cada nas tabelas que o CRM acompanha e
// confere que cada uma recebe só o que as regras de acesso deixam ela ver. Apaga o que criou.
//
//   (na pasta do projeto, com o motor ligado)
//   APP_URL=http://localhost:4810 NEXT_PUBLIC_SUPABASE_ANON_KEY=... SUPABASE_SERVICE_ROLE_KEY=... \
//     node desktop/testes/tempo-real.mjs

import { createRequire } from "node:module";
import crypto from "node:crypto";

const require = createRequire(process.cwd() + "/");
const { createClient } = require("@supabase/supabase-js");

const URL_ = (process.env.APP_URL ?? "http://localhost:4810").replace(/\/+$/, "");
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;
const RUN = String(Date.now()).slice(-6);

let falhas = 0;
let total = 0;
function t(nome, ok, detalhe = "") {
  total += 1;
  if (!ok) falhas += 1;
  console.log(`${ok ? "  ok  " : "  FALHOU"} ${nome}${!ok && detalhe ? "  -> " + String(detalhe).slice(0, 300) : ""}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function ate(condicao, ms = 6000) {
  const fim = Date.now() + ms;
  while (Date.now() < fim) {
    if (condicao()) return true;
    await sleep(100);
  }
  return condicao();
}

const admin = createClient(URL_, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });

async function pessoa(tag) {
  const email = `tr${RUN}-${tag}@regressao.test`;
  const password = crypto.randomBytes(18).toString("base64url") + "aA1!";
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: `Tempo Real ${tag}` } });
  if (error) throw new Error(error.message);
  const sb = createClient(URL_, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
  const login = await sb.auth.signInWithPassword({ email, password });
  if (login.error) throw new Error(login.error.message);
  const perfil = (await admin.from("profiles").select("account_id").eq("user_id", data.user.id).single()).data;
  return { id: data.user.id, conta: perfil.account_id, sb, recebidos: [] };
}

function inscrever(p, nome, pedidos) {
  return new Promise((resolve) => {
    let canal = p.sb.channel(nome);
    for (const pedido of pedidos) {
      canal = canal.on("postgres_changes", pedido, (evento) => p.recebidos.push({ canal: nome, ...evento }));
    }
    canal.subscribe((status, erro) => {
      if (status === "SUBSCRIBED") resolve({ ok: true, canal });
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") resolve({ ok: false, erro: String(erro?.message ?? status), canal });
    });
  });
}

const criados = { usuarios: [], contas: [] };

async function principal() {
  const a = await pessoa("a");
  const b = await pessoa("b");
  criados.usuarios.push(a.id, b.id);
  criados.contas.push(a.conta, b.conta);

  const canaisA = await Promise.all([
    inscrever(a, `avisos:${a.conta}`, [{ event: "*", schema: "public", table: "notifications", filter: `account_id=eq.${a.conta}` }]),
    inscrever(a, "caixa", [
      { event: "*", schema: "public", table: "messages" },
      { event: "*", schema: "public", table: "conversations" },
    ]),
  ]);
  const canaisB = await Promise.all([
    inscrever(b, `avisos:${b.conta}`, [{ event: "*", schema: "public", table: "notifications", filter: `account_id=eq.${b.conta}` }]),
    inscrever(b, "caixa", [
      { event: "*", schema: "public", table: "messages" },
      { event: "*", schema: "public", table: "conversations" },
    ]),
    // Filtro apontando para a conta alheia: as regras de acesso têm de barrar mesmo assim.
    inscrever(b, "espiao", [{ event: "*", schema: "public", table: "notifications", filter: `account_id=eq.${a.conta}` }]),
  ]);
  t("as inscrições da pessoa A são aceitas", canaisA.every((c) => c.ok), JSON.stringify(canaisA.map((c) => c.erro)));
  t("as inscrições da pessoa B são aceitas", canaisB.every((c) => c.ok), JSON.stringify(canaisB.map((c) => c.erro)));

  // Aviso novo para A
  const aviso = await admin.from("notifications").insert({ account_id: a.conta, user_id: a.id, type: "lead_assigned", title: "Aviso de teste" }).select("id").single();
  await ate(() => a.recebidos.some((e) => e.eventType === "INSERT" && e.table === "notifications"));
  const inserido = a.recebidos.find((e) => e.eventType === "INSERT" && e.table === "notifications");
  t("A recebe o aviso novo na hora, com a linha inteira", !!inserido && inserido.new?.id === aviso.data.id && inserido.new?.title === "Aviso de teste", JSON.stringify(inserido ?? a.recebidos));

  await admin.from("notifications").update({ read_at: new Date().toISOString() }).eq("id", aviso.data.id);
  await ate(() => a.recebidos.some((e) => e.eventType === "UPDATE" && e.table === "notifications"));
  const alterado = a.recebidos.find((e) => e.eventType === "UPDATE" && e.table === "notifications");
  t("A recebe a alteração, com a linha de agora", !!alterado && !!alterado.new?.read_at && alterado.old?.id === aviso.data.id, JSON.stringify(alterado));
  t("o conteúdo de antes não vai junto, só a chave", Object.keys(alterado?.old ?? {}).join() === "id", JSON.stringify(alterado?.old));

  await admin.from("notifications").delete().eq("id", aviso.data.id);
  await ate(() => a.recebidos.some((e) => e.eventType === "DELETE" && e.table === "notifications"));
  const apagado = a.recebidos.find((e) => e.eventType === "DELETE" && e.table === "notifications");
  t("A recebe a exclusão", !!apagado && apagado.old?.id === aviso.data.id, JSON.stringify(apagado));

  // Conversa e mensagem na conta A
  const contato = await admin.from("contacts").insert({ account_id: a.conta, user_id: a.id, phone: `5561999${RUN}`, name: "Cliente tempo real" }).select("id").single();
  const conversa = await admin.from("conversations").insert({ account_id: a.conta, user_id: a.id, contact_id: contato.data.id }).select("id").single();
  const mensagem = await admin.from("messages").insert({ conversation_id: conversa.data.id, sender_type: "customer", content_type: "text", content_text: "Olá, tudo bem?" }).select("id").single();
  await ate(() => a.recebidos.some((e) => e.table === "messages" && e.eventType === "INSERT"));
  t("A recebe a conversa nova", a.recebidos.some((e) => e.table === "conversations" && e.eventType === "INSERT" && e.new?.id === conversa.data.id), JSON.stringify(a.recebidos.map((e) => [e.table, e.eventType])));
  t("A recebe a mensagem nova, com o texto", a.recebidos.some((e) => e.table === "messages" && e.eventType === "INSERT" && e.new?.id === mensagem.data?.id && e.new?.content_text === "Olá, tudo bem?"), mensagem.error?.message ?? JSON.stringify(a.recebidos.filter((e) => e.table === "messages")));

  await admin.from("messages").delete().eq("id", mensagem.data.id);
  await ate(() => a.recebidos.some((e) => e.table === "messages" && e.eventType === "DELETE"));
  t("A recebe a exclusão da mensagem", a.recebidos.some((e) => e.table === "messages" && e.eventType === "DELETE" && e.old?.id === mensagem.data.id), JSON.stringify(a.recebidos.filter((e) => e.table === "messages").map((e) => [e.eventType, e.old])));

  await sleep(1500);
  t("B não recebe nada da conta A, nem com o filtro apontado para ela", b.recebidos.length === 0, JSON.stringify(b.recebidos.map((e) => [e.canal, e.table, e.eventType])));

  // Aviso para B: só B recebe
  const antesA = a.recebidos.length;
  const avisoB = await admin.from("notifications").insert({ account_id: b.conta, user_id: b.id, type: "lead_assigned", title: "Aviso de B" }).select("id").single();
  await ate(() => b.recebidos.some((e) => e.eventType === "INSERT" && e.table === "notifications"));
  t("B recebe o aviso dele", b.recebidos.some((e) => e.new?.id === avisoB.data.id), JSON.stringify(b.recebidos));
  await sleep(800);
  t("A não recebe o aviso de B", a.recebidos.length === antesA, JSON.stringify(a.recebidos.slice(antesA).map((e) => [e.table, e.eventType])));

  // Sair de um canal
  await a.sb.removeChannel(canaisA[0].canal);
  const antes = a.recebidos.length;
  await admin.from("notifications").insert({ account_id: a.conta, user_id: a.id, type: "lead_assigned", title: "Depois de sair" });
  await sleep(1500);
  t("depois de sair do canal, A não recebe mais avisos por ele", a.recebidos.length === antes, JSON.stringify(a.recebidos.slice(antes).map((e) => [e.canal, e.table])));

  // Sessão inválida não entra
  const semSessao = createClient(URL_, "chave-que-nao-existe", { auth: { persistSession: false, autoRefreshToken: false } });
  const tentativa = await Promise.race([
    new Promise((resolve) => {
      semSessao.channel("intruso").on("postgres_changes", { event: "*", schema: "public", table: "messages" }, () => {}).subscribe((status) => {
        if (status !== "SUBSCRIBED") resolve("recusado");
        else resolve("aceito");
      });
    }),
    sleep(6000).then(() => "sem resposta"),
  ]);
  t("quem não tem sessão válida não consegue se inscrever", tentativa !== "aceito", tentativa);
  await semSessao.removeAllChannels();

  // A conexão continua viva depois de um batimento (25 s por padrão)
  await sleep(27000);
  const antesFinal = a.recebidos.length;
  const c2 = await admin.from("conversations").update({ last_message_text: "ainda vivo" }).eq("id", conversa.data.id).select("id");
  await ate(() => a.recebidos.length > antesFinal, 6000);
  t("depois de meio minuto parada, a conexão continua entregando", !c2.error && a.recebidos.slice(antesFinal).some((e) => e.table === "conversations" && e.eventType === "UPDATE"), JSON.stringify(a.recebidos.slice(antesFinal).map((e) => [e.table, e.eventType])));

  await a.sb.removeAllChannels();
  await b.sb.removeAllChannels();
}

async function limpar() {
  for (const conta of criados.contas) {
    const conversas = (await admin.from("conversations").select("id").eq("account_id", conta)).data ?? [];
    if (conversas.length) await admin.from("messages").delete().in("conversation_id", conversas.map((c) => c.id));
    for (const tabela of ["notifications", "deals", "conversations", "contacts"]) await admin.from(tabela).delete().eq("account_id", conta);
    const funis = (await admin.from("pipelines").select("id").eq("account_id", conta)).data ?? [];
    if (funis.length) {
      await admin.from("pipeline_stages").delete().in("pipeline_id", funis.map((f) => f.id));
      await admin.from("pipelines").delete().eq("account_id", conta);
    }
    await admin.from("profiles").delete().eq("account_id", conta);
    await admin.from("accounts").delete().eq("id", conta);
  }
  for (const id of criados.usuarios) await admin.auth.admin.deleteUser(id);
}

let erro = null;
try {
  await principal();
} catch (e) {
  erro = e;
  console.error("ERRO NO ROTEIRO:", e?.stack ?? e);
}
await limpar().catch((e) => console.error("limpeza:", e?.message ?? e));
console.log(`\nRESUMO: ${total - falhas} de ${total} verificações passaram${erro ? " (interrompido por erro)" : ""}`);
process.exit(falhas || erro ? 1 : 0);
