// Leitura do que um portal, um formulário de site ou um automatizador
// manda para o endereço de entrada. Cada um dá um nome diferente ao
// mesmo campo ("telefone", "phone", "celular", "ddd" + "phone"); aqui
// todos viram a mesma estrutura.
//
// Função pura, sem banco: o que ela devolve segue para `receiveLead`.

export interface ParsedLead {
  name: string | null;
  phone: string | null;
  email: string | null;
  message: string | null;
  source: string | null;
  propertyCode: string | null;
  /** Identificador do lead na origem, para não processar a reentrega. */
  externalId: string | null;
  meta: Record<string, string>;
}

type Flat = Map<string, string>;

/** "Código do Imóvel" / "codigo_imovel" / "codigoImovel" → "codigoimovel". */
export function normalizeKey(key: string): string {
  return key
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function scalar(value: unknown): string | null {
  if (typeof value === "string") return value.trim() || null;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

// Objetos em que os campos do lead costumam vir embrulhados.
const WRAPPERS = new Set(["lead", "data", "contact", "contato", "payload", "extradata", "fields"]);

function flatten(input: Record<string, unknown>, into: Flat, depth = 0): void {
  for (const [rawKey, value] of Object.entries(input)) {
    const key = normalizeKey(rawKey);
    const text = scalar(value);
    if (text !== null) {
      // O campo de fora vence o de dentro do embrulho.
      if (!into.has(key)) into.set(key, text);
    } else if (
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      depth < 2 &&
      WRAPPERS.has(key)
    ) {
      flatten(value as Record<string, unknown>, into, depth + 1);
    }
  }
}

function pick(flat: Flat, keys: readonly string[]): string | null {
  for (const key of keys) {
    const value = flat.get(key);
    if (value) return value;
  }
  return null;
}

const NAME_KEYS = ["name", "nome", "fullname", "nomecompleto", "cliente", "interessado", "leadname"];
const PHONE_KEYS = [
  "phonenumber", "telefone", "celular", "whatsapp", "phone", "fone", "mobile", "tel", "cel",
  "telefonecelular", "leadphonenumber", "contactphone",
];
const EMAIL_KEYS = ["email", "mail", "emailaddress", "leademail", "contactemail"];
const MESSAGE_KEYS = [
  "message", "mensagem", "msg", "comments", "comentario", "comentarios", "observacao",
  "observacoes", "body", "text", "descricao", "leadmessage", "bodyplain", "strippedtext",
];
const SOURCE_KEYS = ["source", "origem", "leadorigin", "origin", "portal", "channel", "canal", "utmsource"];
const PROPERTY_KEYS = [
  "clientlistingid", "propref", "propertycode", "codigoimovel", "codigodoimovel", "codimovel",
  "listingexternalcode", "externalcode", "referencia", "ref", "codigo", "imovel", "propertyid",
];
const EXTERNAL_ID_KEYS = ["originleadid", "externalid", "leadid", "idlead"];
// Guardados no lead como estão, para o gestor consultar.
const META_KEYS = [
  "temperature", "transactiontype", "leadtype", "originlistingid", "utmcampaign",
  "utmmedium", "utmcontent", "campanha", "campaign", "anuncio", "adname", "formname",
];

/** Monta o lead a partir de um corpo JSON ou de formulário. */
export function parseLeadPayload(body: unknown): ParsedLead {
  const flat: Flat = new Map();
  if (body && typeof body === "object" && !Array.isArray(body)) {
    flatten(body as Record<string, unknown>, flat);
  }

  let name = pick(flat, NAME_KEYS);
  if (!name) {
    const parts = [flat.get("firstname") ?? flat.get("primeironome"), flat.get("lastname") ?? flat.get("sobrenome")];
    name = parts.filter(Boolean).join(" ") || null;
  }

  let phone = pick(flat, PHONE_KEYS);
  const ddd = flat.get("ddd");
  if (phone && ddd) {
    // Alguns portais mandam o DDD separado do número.
    const digits = phone.replace(/\D/g, "");
    if (digits.length <= 9) phone = `${ddd.replace(/\D/g, "")}${digits}`;
  }

  const meta: Record<string, string> = {};
  for (const key of META_KEYS) {
    const value = flat.get(key);
    if (value) meta[key] = value.slice(0, 200);
  }
  const externalId = pick(flat, EXTERNAL_ID_KEYS);
  if (externalId) meta.external_id = externalId.slice(0, 120);

  return {
    name,
    phone,
    email: pick(flat, EMAIL_KEYS),
    message: pick(flat, MESSAGE_KEYS),
    source: pick(flat, SOURCE_KEYS),
    propertyCode: pick(flat, PROPERTY_KEYS),
    externalId: externalId ? externalId.slice(0, 120) : null,
    meta,
  };
}
