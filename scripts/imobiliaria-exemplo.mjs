// Monta uma imobiliária de exemplo no banco de desenvolvimento, para ver as telas com conteúdo
// e tirar as imagens da página de download. Tudo aqui é inventado: pessoas, telefones, imóveis.
//
//   DEMO_FOTOS=/pasta/com/jpg node --env-file=.env.local scripts/imobiliaria-exemplo.mjs
//   node --env-file=.env.local scripts/imobiliaria-exemplo.mjs --apagar
//
// Usa a chave de serviço: rode só em banco de desenvolvimento. O login da dona é o
// LOCAL_DEMO_EMAIL e a senha é a LOCAL_DEMO_PASSWORD do .env.local. Nada é impresso.
import { createRequire } from "node:module";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const require = createRequire(process.cwd() + "/");
const { createClient } = require("@supabase/supabase-js");
const URL_BANCO = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
if (!/^http:\/\/(localhost|127\.0\.0\.1)/.test(URL_BANCO)) {
  console.error("Só rodo em banco local.");
  process.exit(1);
}
const senha = process.env.LOCAL_DEMO_PASSWORD;
const emailDona = process.env.LOCAL_DEMO_EMAIL;
if (!senha || !emailDona) {
  console.error("Defina LOCAL_DEMO_EMAIL e LOCAL_DEMO_PASSWORD no .env.local.");
  process.exit(1);
}
const db = createClient(URL_BANCO, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const ok = async (consulta, oque) => {
  const { data, error } = await consulta;
  if (error) throw new Error(`${oque}: ${error.message}`);
  return data;
};

const DOMINIO = emailDona.split("@")[1];
const EQUIPE = [
  { tag: "dona", nome: "Marina Alves", email: emailDona, papel: "owner" },
  { tag: "renato", nome: "Renato Dias", email: `renato@${DOMINIO}`, papel: "agent" },
  { tag: "paula", nome: "Paula Freire", email: `paula@${DOMINIO}`, papel: "agent" },
  { tag: "caio", nome: "Caio Nunes", email: `caio@${DOMINIO}`, papel: "agent" },
];

async function apagar() {
  const { data } = await db.auth.admin.listUsers({ perPage: 1000 });
  const antigos = data.users.filter((u) => EQUIPE.some((e) => e.email.toLowerCase() === u.email));
  if (!antigos.length) return;
  const dona = antigos.find((u) => u.email === emailDona.toLowerCase());
  const perfil = dona
    ? await ok(db.from("profiles").select("account_id").eq("user_id", dona.id).maybeSingle(), "perfil")
    : null;
  if (perfil?.account_id) {
    const conta = perfil.account_id;
    const fotos = await ok(db.from("property_photos").select("storage_path").eq("account_id", conta), "fotos");
    if (fotos.length) await db.storage.from("property-photos").remove(fotos.map((f) => f.storage_path));
    for (const t of ["tasks", "visits", "notifications", "lead_assignments", "conversations", "deals", "lead_queue_members", "lead_queues", "lead_sources", "property_photos", "properties", "contacts", "pipelines"])
      await ok(db.from(t).delete().eq("account_id", conta), `apagar ${t}`);
  }
  // Perfis e contas antes dos usuários: a conta aponta para a dona.
  for (const u of antigos) {
    const p = await ok(db.from("profiles").select("account_id").eq("user_id", u.id).maybeSingle(), "perfil");
    await ok(db.from("profiles").delete().eq("user_id", u.id), "apagar perfil");
    if (p && p.account_id !== perfil?.account_id) await db.from("accounts").delete().eq("id", p.account_id);
  }
  if (perfil?.account_id) await ok(db.from("accounts").delete().eq("id", perfil.account_id), "apagar conta");
  for (const u of antigos) {
    const { error } = await db.auth.admin.deleteUser(u.id);
    if (error) throw new Error(`apagar usuário: ${error.message}`);
  }
}

await apagar();
if (process.argv.includes("--apagar")) {
  console.log("Imobiliária de exemplo apagada.");
  process.exit(0);
}

const gente = {};
for (const p of EQUIPE) {
  const { data, error } = await db.auth.admin.createUser({
    email: p.email,
    password: senha,
    email_confirm: true,
    user_metadata: { full_name: p.nome },
  });
  if (error) throw new Error(`${p.nome}: ${error.message}`);
  gente[p.tag] = data.user.id;
}
const conta = (await ok(db.from("profiles").select("account_id").eq("user_id", gente.dona).single(), "conta")).account_id;
await ok(db.from("accounts").update({ name: "Imobiliária Exemplo", default_currency: "BRL" }).eq("id", conta), "nome da conta");
for (const p of EQUIPE.slice(1)) {
  const antiga = await ok(db.from("profiles").select("account_id").eq("user_id", gente[p.tag]).single(), "perfil");
  await ok(db.from("profiles").update({ account_id: conta, account_role: p.papel }).eq("user_id", gente[p.tag]), "equipe");
  await db.from("accounts").delete().eq("id", antiga.account_id);
}

// `deals.assigned_to` aponta para o perfil; o resto do sistema usa o usuário.
const perfilDe = {};
for (const p of EQUIPE)
  perfilDe[p.tag] = (await ok(db.from("profiles").select("id").eq("user_id", gente[p.tag]).single(), "perfil")).id;

// ---------------------------------------------------------------- imóveis
const IMOVEIS = [
  ["AP-1042", "Apartamento de 3 quartos com varanda", "apartment", "available", 1250000, 3, 1, 2, 112, "Asa Norte", "Brasília", "DF", "04-varanda", "renato"],
  ["AP-0877", "Apartamento reformado perto do metrô", "apartment", "available", 890000, 2, 1, 1, 74, "Águas Claras", "Brasília", "DF", "01-sala", "paula"],
  ["CO-0310", "Cobertura com sala integrada", "penthouse", "reserved", 2480000, 4, 2, 3, 215, "Sudoeste", "Brasília", "DF", "02-sala-cozinha", "renato"],
  ["AP-1105", "Suíte ampla e armários planejados", "apartment", "available", 980000, 3, 1, 2, 96, "Noroeste", "Brasília", "DF", "05-suite", "caio"],
  ["AP-0964", "Cozinha planejada e dependência", "apartment", "available", 760000, 2, 1, 1, 68, "Guará", "Brasília", "DF", "03-cozinha", "paula"],
  ["ST-0221", "Studio mobiliado para investir", "studio", "available", 415000, 1, 0, 1, 34, "Asa Sul", "Brasília", "DF", "06-quarto-2", "caio"],
];
const imovel = {};
const pasta = process.env.DEMO_FOTOS;
for (const [code, title, property_type, status, sale_price, bedrooms, suites, parking_spaces, area_m2, neighborhood, city, state, foto, quem] of IMOVEIS) {
  const linha = await ok(
    db.from("properties").insert({ account_id: conta, code, title, listing_type: "sale", property_type, status, sale_price, bedrooms, suites, bathrooms: suites + 1, parking_spaces, area_m2, neighborhood, city, state, listing_agent_id: gente[quem], created_by: gente.dona }).select("id").single(),
    code,
  );
  imovel[code] = linha.id;
  if (pasta) {
    const destino = `${conta}/${linha.id}/${crypto.randomUUID()}.jpg`;
    await ok(db.storage.from("property-photos").upload(destino, fs.readFileSync(path.join(pasta, `${foto}.jpg`)), { contentType: "image/jpeg" }), "foto");
    await ok(db.from("property_photos").insert({ account_id: conta, property_id: linha.id, storage_path: destino, position: 0, created_by: gente.dona }), "foto");
  }
}

// ---------------------------------------------------------------- funil, contatos e negócios
const agora = Date.now();
const ha = (min) => new Date(agora - min * 60_000).toISOString();
const daqui = (min) => new Date(agora + min * 60_000).toISOString();
const em = (dias, h, m = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + dias);
  d.setHours(h, m, 0, 0);
  return d;
};
let funis = await ok(db.from("pipelines").select("id, pipeline_stages(id, name, position)").eq("account_id", conta), "funil");
if (!funis.length) {
  const f = await ok(db.from("pipelines").insert({ account_id: conta, user_id: gente.dona, name: "Funil de vendas" }).select("id").single(), "funil");
  const cores = ["#2f6fe4", "#b83000", "#6d3fc4", "#1d7a34", "#0b1b36"];
  await ok(db.from("pipeline_stages").insert(["Novo lead", "Em atendimento", "Visita agendada", "Proposta", "Contrato"].map((name, position) => ({ pipeline_id: f.id, name, position, color: cores[position] }))), "etapas");
  funis = await ok(db.from("pipelines").select("id, pipeline_stages(id, name, position)").eq("account_id", conta), "funil");
}
const funil = funis[0];
const etapas = [...funil.pipeline_stages].sort((a, b) => a.position - b.position);

const LEADS = [
  // nome, imóvel, etapa, corretor, origem, minutos desde a chegada, situação
  ["Helena Duarte", "AP-1042", 0, "dona", "site", 6, "pendente"],
  ["Otávio Lima", "CO-0310", 0, "dona", "indicacao", 14, "pendente"],
  ["Bruno Castro", "AP-0877", 0, "paula", "instagram", 21, "pendente"],
  ["Lívia Rocha", "AP-1105", 0, null, "site", 12, "bolsao"],
  ["Sérgio Maia", "ST-0221", 0, null, "telefone", 34, "bolsao"],
  ["Camila Torres", "AP-0964", 1, "paula", "whatsapp", 1500, "atendido"],
  ["Diego Prado", "AP-1042", 1, "renato", "facebook", 2900, "atendido"],
  ["Renata Porto", "AP-1105", 1, "caio", "site", 3400, "atendido"],
  ["Júlia Mendes", "AP-1042", 2, "renato", "site", 4300, "atendido"],
  ["Marcos Vieira", "AP-0877", 2, "paula", "plantao", 5200, "atendido"],
  ["Tânia Lopes", "AP-0964", 2, "caio", "indicacao", 6100, "atendido"],
  ["Fernando Reis", "CO-0310", 3, "renato", "indicacao", 9800, "atendido"],
  ["Aline Costa", "ST-0221", 4, "caio", "google", 14000, "atendido"],
];
const contato = {};
const negocio = {};
// Os três motivos mais comuns: a vez na fila, o captador do imóvel e o rodízio com regra.
const MOTIVO = [
  { kind: "queue", detail: { queue_name: "Vendas" } },
  { kind: "listing_agent", detail: { rule_name: "Imóvel com captador" } },
  { kind: "queue", detail: { queue_name: "Vendas", rule_name: "Leads do site" } },
];
let n = 0;
for (const [nome, code, etapa, quem, origem, min, situacao] of LEADS) {
  n += 1;
  const c = await ok(
    db.from("contacts").insert({ account_id: conta, user_id: gente.dona, name: nome, phone: `556190000${String(1000 + n)}`, email: `${nome.split(" ")[0].normalize("NFD").replace(/[^a-z]/gi, "").toLowerCase()}@${DOMINIO}`, created_at: ha(min) }).select("id").single(),
    nome,
  );
  contato[nome] = c.id;
  const preco = IMOVEIS.find((i) => i[0] === code)[4];
  const d = await ok(
    db.from("deals").insert({
      account_id: conta, user_id: gente.dona, pipeline_id: funil.id, stage_id: etapas[Math.min(etapa, etapas.length - 1)].id,
      contact_id: c.id, property_id: imovel[code], title: nome, value: preco, currency: "BRL", status: "open", lead_source: origem,
      assigned_to: quem ? perfilDe[quem] : null, received_at: ha(min), last_lead_at: ha(min), created_at: ha(min),
      pool_at: situacao === "bolsao" ? ha(min) : null,
      first_attended_at: situacao === "atendido" ? ha(min - 9) : null,
    }).select("id").single(),
    `negócio ${nome}`,
  );
  negocio[nome] = d.id;
  await db.from("lead_assignments").delete().eq("deal_id", d.id);
  if (quem)
    await ok(
      db.from("lead_assignments").insert({
        account_id: conta, deal_id: d.id, assigned_user_id: gente[quem], ...MOTIVO[n % 3],
        status: situacao === "pendente" ? "pending" : "attended", assigned_at: ha(min), counting_from: ha(min),
        deadline_at: situacao === "pendente" ? daqui(nome === "Otávio Lima" ? 4 : 18) : null,
        attended_at: situacao === "atendido" ? ha(min - 9) : null,
      }),
      `atribuição ${nome}`,
    );
}

// ---------------------------------------------------------------- agenda e tarefas
const VISITAS = [
  ["Júlia Mendes", "AP-1042", "renato", em(0, 10), "confirmed"],
  ["Marcos Vieira", "AP-0877", "paula", em(0, 14, 30), "scheduled"],
  ["Tânia Lopes", "AP-0964", "caio", em(0, 17), "confirmed"],
  ["Diego Prado", "AP-1042", "renato", em(1, 9, 30), "scheduled"],
  ["Renata Porto", "AP-1105", "caio", em(1, 16), "scheduled"],
  ["Fernando Reis", "CO-0310", "renato", em(3, 11), "scheduled"],
];
for (const [nome, code, quem, quando, status] of VISITAS)
  await ok(db.from("visits").insert({ account_id: conta, property_id: imovel[code], contact_id: contato[nome], deal_id: negocio[nome], agent_id: gente[quem], scheduled_at: quando.toISOString(), ends_at: new Date(quando.getTime() + 3_600_000).toISOString(), status, created_by: gente.dona }), `visita ${nome}`);

const TAREFAS = [
  ["Enviar a proposta da cobertura", "Fernando Reis", "dona", em(-1, 18)],
  ["Confirmar a visita das 14h30", "Marcos Vieira", "dona", em(0, 12)],
  ["Pedir a matrícula do imóvel ao proprietário", "Aline Costa", "dona", em(0, 18)],
  ["Ligar para saber o que achou da visita", "Tânia Lopes", "dona", em(2, 10)],
  ["Tirar fotos novas da fachada", null, "caio", em(4, 9)],
];
for (const [title, nome, quem, quando] of TAREFAS)
  await ok(db.from("tasks").insert({ account_id: conta, title, due_at: quando.toISOString(), assigned_to: gente[quem], deal_id: nome ? negocio[nome] : null, contact_id: nome ? contato[nome] : null, created_by: gente.dona }), title);

await ok(db.from("lead_sources").insert({ account_id: conta, name: "Site da imobiliária", kind: "webhook", default_source: "site", token_hash: crypto.randomBytes(32).toString("hex"), token_prefix: "exemplo", created_by: gente.dona }), "entrada");
const fila = await ok(db.from("lead_queues").insert({ account_id: conta, name: "Vendas", position: 0 }).select("id").single(), "fila");
await ok(db.from("lead_queue_members").insert(["renato", "paula", "caio"].map((q, position) => ({ queue_id: fila.id, account_id: conta, user_id: gente[q], position }))), "fila");

// ---------------------------------------------------------------- conversas
const CONVERSAS = [
  ["Helena Duarte", 1, [["customer", "Oi! Vi o apartamento da Asa Norte no site. Ainda está disponível?", 6], ["customer", "Consigo visitar no sábado de manhã?", 5]]],
  ["Júlia Mendes", 0, [["customer", "Bom dia! Está confirmado para as 10h?", 95], ["agent", "Bom dia, Júlia! Confirmado. Eu te espero na portaria do bloco.", 90], ["customer", "Perfeito, até já.", 88]]],
  ["Fernando Reis", 0, [["agent", "Fernando, a proprietária aceita receber a proposta até amanhã.", 300], ["customer", "Combinado. Mando hoje no fim do dia.", 280]]],
];
for (const [nome, naoLidas, falas] of CONVERSAS) {
  const ultima = falas.at(-1);
  const c = await ok(
    db.from("conversations").insert({ account_id: conta, user_id: gente.dona, contact_id: contato[nome], status: "open", last_message_text: ultima[1], last_message_at: ha(ultima[2]), unread_count: naoLidas, first_inbound_at: ha(falas[0][2]), last_inbound_at: ha(ultima[2]) }).select("id").single(),
    `conversa ${nome}`,
  );
  await ok(db.from("messages").insert(falas.map(([sender_type, content_text, min]) => ({ conversation_id: c.id, sender_type, sender_id: sender_type === "agent" ? gente.dona : null, content_type: "text", content_text, status: sender_type === "agent" ? "read" : "delivered", created_at: ha(min) }))), "mensagens");
}
await db.from("notifications").delete().eq("account_id", conta);
console.log("Imobiliária de exemplo pronta.");
