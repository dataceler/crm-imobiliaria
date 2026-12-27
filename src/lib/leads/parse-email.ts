// Leitura do e-mail de lead que os portais mandam ao anunciante.
//
// É a "entrada por e-mail": onde o portal não entrega o lead por
// endereço (webhook), a imobiliária encaminha o e-mail de lead para o
// CRM, e esta função tira dele nome, telefone, e-mail, mensagem e o
// código do imóvel.
//
// Duas leituras, nesta ordem:
//   1. Marcadores no HTML: alguns portais põem cada campo num elemento
//      com `title="lead-name"`, `title="lead-phoneNumber"`,
//      `title="listing-externalCode"`. Quando existem, são exatos.
//   2. Rótulos no texto ("Nome:", "Telefone:", "Código do imóvel:"),
//      que cobrem os demais formatos.
//
// Função pura. Não foi conferida com e-mails reais de cada portal: os
// testes usam e-mails montados a partir do formato descrito por eles.

import { normalizeKey, type ParsedLead } from "./parse-payload";

export interface LeadEmail {
  from?: string | null;
  subject?: string | null;
  text?: string | null;
  html?: string | null;
}

const ENTITIES: Record<string, string> = {
  nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'",
  aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú",
  atilde: "ã", otilde: "õ", acirc: "â", ecirc: "ê", ocirc: "ô", ccedil: "ç",
  Aacute: "Á", Eacute: "É", Iacute: "Í", Oacute: "Ó", Uacute: "Ú",
  Atilde: "Ã", Otilde: "Õ", Acirc: "Â", Ecirc: "Ê", Ocirc: "Ô", Ccedil: "Ç",
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === "#") {
      const value = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : Number(code.slice(1));
      return Number.isFinite(value) && value > 0 && value < 0x110000
        ? String.fromCodePoint(value)
        : whole;
    }
    return ENTITIES[code] ?? whole;
  });
}

// O corpo vem de fora, sem login. Tudo aqui anda uma vez só pelo texto: expressão
// que volta atrás (`[^>]*...[\s\S]*?`) levava minutos em um e-mail feito para isso, com
// o CRM parado para todos.
const MAX_EMAIL_CHARS = 200_000;

/** Tira `<style>…</style>` e parecidos, do começo ao fechamento. */
function dropElements(html: string, tags: string[]): string {
  const lower = html.toLowerCase();
  let out = "";
  let from = 0;
  let scan = 0;
  while (scan < html.length) {
    const open = lower.indexOf("<", scan);
    if (open === -1) break;
    const tag = tags.find((name) => lower.startsWith(name, open + 1) && !/[a-z0-9]/.test(lower[open + 1 + name.length] ?? ""));
    if (!tag) {
      scan = open + 1;
      continue;
    }
    const close = lower.indexOf(`</${tag}>`, open);
    out += html.slice(from, open);
    // Sem fechamento: o resto do texto é conteúdo do elemento.
    if (close === -1) return out;
    from = scan = close + tag.length + 3;
  }
  return out + html.slice(from);
}

/** HTML de e-mail → texto com uma informação por linha. */
export function htmlToText(source: string): string {
  const html = source.slice(0, MAX_EMAIL_CHARS);
  return decodeEntities(
    dropElements(html, ["style", "script", "head"])
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|tr|li|h[1-6]|table)>/gi, "\n")
      .replace(/<\/t[dh]>/gi, " ")
      .replace(/<[^<>]+>/g, ""),
  )
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Conteúdo do elemento marcado com `title="<marker>"`. */
function byTitleMarker(html: string, marker: string): string | null {
  const at = html.search(new RegExp(`\\btitle\\s?=\\s?["']${marker}["']`, "i"));
  if (at === -1) return null;
  const open = html.lastIndexOf("<", at);
  const end = html.indexOf(">", at);
  if (open === -1 || end === -1 || html.slice(open, at).includes(">")) return null;
  const tag = /^<([a-z0-9]{1,20})/i.exec(html.slice(open, open + 22))?.[1];
  if (!tag) return null;
  const close = html.toLowerCase().indexOf(`</${tag.toLowerCase()}>`, end);
  if (close === -1) return null;
  const value = htmlToText(html.slice(end + 1, close)).replace(/\s+/g, " ").trim();
  return value || null;
}

const PORTALS: Array<[RegExp, string]> = [
  [/zap\s*im[oó]veis|zapimoveis|grupozap/i, "zap"],
  [/viva\s*real|vivareal/i, "vivareal"],
  [/imovelweb/i, "imovelweb"],
  [/chaves\s*na\s*m[aã]o|chavesnamao/i, "chavesnamao"],
  [/wimoveis/i, "wimoveis"],
  [/df\s*im[oó]veis|dfimoveis/i, "dfimoveis"],
  [/\bolx\b/i, "olx"],
];

function detectPortal(email: LeadEmail): string | null {
  // O remetente e o assunto dizem mais que o corpo, que pode citar outros portais.
  for (const haystack of [email.from ?? "", email.subject ?? ""]) {
    for (const [pattern, source] of PORTALS) {
      if (pattern.test(haystack)) return source;
    }
  }
  return null;
}

type Field = "name" | "phone" | "email" | "message" | "propertyCode";

// Rótulo normalizado (sem acento, sem espaço) → campo.
const LABELS: Array<[RegExp, Field]> = [
  [/^(nome|nomecompleto|nomedocliente|nomedointeressado|cliente|interessado|name)$/, "name"],
  [/^(telefone|celular|fone|whatsapp|tel|telefonecelular|telefonedecontato|phone)$/, "phone"],
  [/^(email|emaildocliente|emaildecontato)$/, "email"],
  [/^(mensagem|comentario|comentarios|observacao|observacoes|message)$/, "message"],
  [
    /^(codigodoimovel|codigoimovel|codigodoanuncio|codigo|cod|codimovel|referencia|ref|refdoimovel|iddoimovel|codigodereferencia)$/,
    "propertyCode",
  ],
];

function fieldForLabel(label: string): Field | null {
  const key = normalizeKey(label);
  for (const [pattern, field] of LABELS) {
    if (pattern.test(key)) return field;
  }
  return null;
}

function readLabels(text: string): Partial<Record<Field, string>> {
  const found: Partial<Record<Field, string>> = {};
  const lines = text.split("\n");
  let current: Field | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    const match = line.match(/^([^:]{2,40}):\s*(.*)$/);
    const field = match ? fieldForLabel(match[1]) : null;

    if (match && field) {
      current = field;
      if (!found[field] && match[2]) found[field] = match[2].trim();
      continue;
    }
    if (match) {
      // Outro rótulo qualquer encerra a mensagem em várias linhas.
      current = null;
      continue;
    }
    if (!line) {
      if (current !== "message") current = null;
      continue;
    }
    if (current === "message") {
      found.message = found.message ? `${found.message}\n${line}` : line;
    } else if (current && !found[current]) {
      // Valor na linha de baixo do rótulo.
      found[current] = line;
    }
  }
  return found;
}

const EMAIL_IN_TEXT = /(?<![a-z0-9._%+-])[a-z0-9._%+-]{1,64}@[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63}){1,8}/gi;
const PHONE_IN_TEXT = /(?:\+?55\s?)?\(?\b\d{2}\)?\s?9?\d{4}[-\s]?\d{4}\b/g;
// Endereços do próprio portal não são o contato do cliente.
const NOT_A_CLIENT = /noreply|no-reply|naoresponda|nao-responda|atendimento@|contato@|suporte@|zapimoveis|vivareal|olx\.com|imovelweb|chavesnamao|wimoveis|dfimoveis/i;

/** Monta o lead a partir do e-mail de um portal. */
export function parseLeadEmail(email: LeadEmail): ParsedLead {
  const html = (email.html ?? "").slice(0, MAX_EMAIL_CHARS);
  const text = (email.text && email.text.slice(0, MAX_EMAIL_CHARS).trim()) || (html ? htmlToText(html) : "");

  const marked: Partial<Record<Field, string | null>> = html
    ? {
        name: byTitleMarker(html, "lead-name"),
        phone: byTitleMarker(html, "lead-phoneNumber") ?? byTitleMarker(html, "lead-phone"),
        email: byTitleMarker(html, "lead-email"),
        message: byTitleMarker(html, "lead-message"),
        propertyCode: byTitleMarker(html, "listing-externalCode"),
      }
    : {};
  const labeled = readLabels(text);

  const value = (field: Field) => marked[field] ?? labeled[field] ?? null;

  let clientEmail = value("email");
  if (!clientEmail) {
    clientEmail = (text.match(EMAIL_IN_TEXT) ?? []).find((found) => !NOT_A_CLIENT.test(found)) ?? null;
  }
  let phone = value("phone");
  if (!phone) phone = (text.match(PHONE_IN_TEXT) ?? [])[0] ?? null;

  return {
    name: value("name"),
    phone,
    email: clientEmail,
    message: value("message"),
    source: detectPortal(email),
    propertyCode: value("propertyCode"),
    externalId: null,
    meta: email.subject ? { email_subject: email.subject.slice(0, 200) } : {},
  };
}

/** Verdadeiro quando o corpo recebido tem cara de e-mail, não de campos de lead. */
export function looksLikeEmail(body: Record<string, unknown>): boolean {
  const keys = new Set(Object.keys(body).map(normalizeKey));
  const hasBody = ["html", "text", "bodyhtml", "bodyplain", "strippedhtml", "strippedtext"].some(
    (key) => keys.has(key),
  );
  return hasBody && (keys.has("subject") || keys.has("from") || keys.has("sender"));
}

/** Campos de e-mail nos nomes usados pelos serviços de recebimento mais comuns. */
export function emailFromBody(body: Record<string, unknown>): LeadEmail {
  const flat = new Map<string, string>();
  for (const [key, value] of Object.entries(body)) {
    if (typeof value === "string") flat.set(normalizeKey(key), value);
  }
  return {
    from: flat.get("from") ?? flat.get("sender") ?? null,
    subject: flat.get("subject") ?? null,
    text: flat.get("text") ?? flat.get("bodyplain") ?? flat.get("strippedtext") ?? null,
    html: flat.get("html") ?? flat.get("bodyhtml") ?? flat.get("strippedhtml") ?? null,
  };
}
