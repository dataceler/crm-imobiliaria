// Chegada de um lead, por qualquer caminho: endereço público, e-mail de
// portal, cadastro manual, conversa nova de WhatsApp.
//
// Tudo passa por `receiveLead`: acha ou cria o contato (sem duplicar o
// mesmo telefone), acha o imóvel pelo código do anúncio e entrega ao
// banco, que cria o negócio no funil e distribui (migração 904).

import type { SupabaseClient } from "@supabase/supabase-js";

import { resolveAuditUserId } from "@/lib/api/v1/contacts";
import { findExistingContact, isUniqueViolation } from "@/lib/contacts/dedupe";
import { parseInternationalPhone } from "@/lib/whatsapp/phone-utils";

import { brazilianPhoneVariants, parseBrazilianPhone } from "./phone-br";
import { normalizeLeadSource } from "./sources";

export interface LeadInput {
  name?: string | null;
  phone?: string | null;
  email?: string | null;
  message?: string | null;
  /** Origem: portal, site, whatsapp... */
  source?: string | null;
  /** Código do imóvel no anúncio. */
  propertyCode?: string | null;
  propertyId?: string | null;
  /** Dados extras da origem (campanha, identificador no portal). */
  meta?: Record<string, unknown> | null;
  title?: string | null;
  /** Contato que já existe (conversa de WhatsApp). Dispensa telefone e e-mail. */
  contactId?: string | null;
  /** Veio de endereço público, sem ninguém conferir quem mandou. */
  fromPublic?: boolean;
  /** Força ou impede a distribuição. Ausente: vale o ajuste da conta. */
  distribute?: boolean;
}

export type LeadDistribution =
  | { status: "assigned"; user_id: string; kind: string }
  | { status: "pool" | "unassigned" | "closed" };

export interface LeadResult {
  status: "created" | "duplicate";
  dealId: string;
  contactId: string;
  contactCreated: boolean;
  /** Falso quando o código do anúncio não bateu com nenhum imóvel da carteira. */
  propertyMatched: boolean;
  distribution: LeadDistribution | null;
}

export type LeadErrorCode = "missing_contact" | "invalid_phone" | "internal";

export class LeadError extends Error {
  readonly code: LeadErrorCode;
  constructor(code: LeadErrorCode, message: string) {
    super(message);
    this.name = "LeadError";
    this.code = code;
  }
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function clean(value: string | null | undefined, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.replace(/\s+/g, " ").trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

/** Texto de várias linhas: mantém as quebras, tira o excesso. */
function cleanMessage(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return trimmed ? trimmed.slice(0, 4000) : null;
}

/** O corretor lê a mensagem do lead, não os dados extras: o aviso vai nela. */
function withUnverifiedPhone(message: string | null, phone?: string): string | null {
  if (!phone) return message;
  const notice = `Telefone informado neste contato: +${phone}. O cadastro deste cliente não tinha telefone; confira com ele antes de gravar.`;
  return message ? `${message.slice(0, 3800)}\n\n${notice}` : notice;
}

/**
 * Telefone do lead no formato gravado no contato (só dígitos com código
 * do país), mais as variantes para achar um cadastro antigo.
 */
export function resolveLeadPhone(raw: string | null | undefined): {
  digits: string;
  variants: string[];
} | null {
  const brazilian = parseBrazilianPhone(raw);
  if (brazilian) {
    return { digits: brazilian.digits, variants: brazilianPhoneVariants(brazilian) };
  }
  const international = parseInternationalPhone(raw ?? null);
  if (international) return { digits: international, variants: [international] };
  return null;
}

async function findContactByEmail(
  db: SupabaseClient,
  accountId: string,
  email: string,
): Promise<{ id: string; name: string | null; phone: string; email: string | null } | null> {
  const { data } = await db
    .from("contacts")
    .select("id, name, phone, email")
    .eq("account_id", accountId)
    .ilike("email", email.replace(/[%_\\]/g, "\\$&"))
    .order("created_at", { ascending: true })
    .limit(1);
  return data?.[0] ?? null;
}

type LeadContact = { id: string; name?: string | null; phone: string; email?: unknown };

/** O contato da conta com este telefone ou e-mail, se já existe. */
export async function findLeadContact(
  db: SupabaseClient,
  accountId: string,
  input: { phoneRaw: string | null; email: string | null },
): Promise<LeadContact | null> {
  const phone = resolveLeadPhone(input.phoneRaw);
  for (const variant of phone?.variants ?? []) {
    const found = await findExistingContact(db, accountId, variant);
    if (found) return found;
  }
  return input.email ? findContactByEmail(db, accountId, input.email) : null;
}

/** Limpa o e-mail do lead. Null: vazio ou malformado. */
export function cleanLeadEmail(value: string | null | undefined): string | null {
  const raw = clean(value, 200)?.toLowerCase() ?? null;
  return raw && EMAIL_PATTERN.test(raw) ? raw : null;
}

async function findOrCreateLeadContact(
  db: SupabaseClient,
  accountId: string,
  input: { name: string | null; phoneRaw: string | null; email: string | null; fromPublic?: boolean },
): Promise<{ id: string; created: boolean; unverifiedPhone?: string }> {
  const phone = resolveLeadPhone(input.phoneRaw);
  if (input.phoneRaw && !phone && !input.email) {
    throw new LeadError("invalid_phone", "O telefone do lead não é um número válido");
  }
  if (!phone && !input.email) {
    throw new LeadError("missing_contact", "O lead precisa de telefone ou e-mail");
  }

  const existing = await findLeadContact(db, accountId, input);

  if (existing) {
    // Completa o cadastro sem apagar o que já estava lá.
    const patch: Record<string, string> = {};
    const hasRealName = existing.name && existing.name !== existing.phone;
    if (input.name && !hasRealName) patch.name = input.name;
    if (input.email && !existing.email) patch.email = input.email;
    // Telefone que chega por endereço público não entra no cadastro de um cliente que já
    // existe: quem soubesse o e-mail dele punha o próprio número, e o corretor passaria a
    // escrever para a pessoa errada. Fica anotado no lead, para o corretor conferir.
    const newPhone = phone && !existing.phone ? phone.digits : null;
    if (newPhone && !input.fromPublic) patch.phone = newPhone;
    if (Object.keys(patch).length > 0) {
      await db.from("contacts").update(patch).eq("id", existing.id).eq("account_id", accountId);
    }
    return {
      id: existing.id,
      created: false,
      ...(newPhone && input.fromPublic ? { unverifiedPhone: newPhone } : {}),
    };
  }

  const auditUserId = await resolveAuditUserId(db, accountId);
  const { data: created, error } = await db
    .from("contacts")
    .insert({
      account_id: accountId,
      user_id: auditUserId,
      // Lead só com e-mail fica sem telefone; o índice único ignora vazio.
      phone: phone?.digits ?? "",
      name: input.name ?? phone?.digits ?? input.email,
      email: input.email,
    })
    .select("id")
    .single();

  if (error || !created) {
    // Dois pedidos do mesmo cliente ao mesmo tempo: o índice único
    // recusou o segundo. Fica valendo o contato que entrou primeiro.
    if (phone && isUniqueViolation(error)) {
      const raced = await findExistingContact(db, accountId, phone.digits);
      if (raced) return { id: raced.id, created: false };
    }
    console.error("[leads] contact create error:", error);
    throw new LeadError("internal", "Não foi possível gravar o contato");
  }
  return { id: created.id, created: true };
}

async function findPropertyId(
  db: SupabaseClient,
  accountId: string,
  input: Pick<LeadInput, "propertyId" | "propertyCode">,
): Promise<string | null> {
  if (input.propertyId) {
    const { data } = await db
      .from("properties")
      .select("id")
      .eq("account_id", accountId)
      .eq("id", input.propertyId)
      .maybeSingle();
    if (data) return data.id as string;
  }
  const code = clean(input.propertyCode, 40);
  if (!code) return null;
  const { data } = await db
    .from("properties")
    .select("id, code")
    .eq("account_id", accountId)
    .ilike("code", code.replace(/[%_\\]/g, "\\$&"))
    .limit(5);
  const exact = (data ?? []).find(
    (p) => (p.code as string).trim().toLowerCase() === code.toLowerCase(),
  );
  return (exact?.id as string | undefined) ?? null;
}

/**
 * Recebe um lead na conta. `db` é o cliente de serviço: quem chama já
 * autenticou a origem (chave, endereço secreto ou sessão de gestor).
 */
export async function receiveLead(
  db: SupabaseClient,
  accountId: string,
  input: LeadInput,
): Promise<LeadResult> {
  const name = clean(input.name, 120);
  const email = cleanLeadEmail(input.email);
  const source = normalizeLeadSource(input.source);

  let contactId = input.contactId ?? null;
  let contactCreated = false;
  let unverifiedPhone: string | undefined;
  if (!contactId) {
    const contact = await findOrCreateLeadContact(db, accountId, {
      name,
      phoneRaw: clean(input.phone, 40),
      email,
      fromPublic: input.fromPublic,
    });
    contactId = contact.id;
    unverifiedPhone = contact.unverifiedPhone;
    contactCreated = contact.created;
  }

  const propertyId = await findPropertyId(db, accountId, input);
  const propertyCode = clean(input.propertyCode, 40);
  // O código que não bateu fica guardado: o gestor vê qual anúncio gerou o lead.
  const meta: Record<string, unknown> = { ...(input.meta ?? {}) };
  if (unverifiedPhone) meta.unverified_phone = unverifiedPhone;
  if (propertyCode && !propertyId) meta.unmatched_property_code = propertyCode;

  const { data, error } = await db.rpc("crm_create_lead", {
    p_account: accountId,
    p_contact: contactId,
    p_property: propertyId,
    p_source: source,
    p_message: withUnverifiedPhone(cleanMessage(input.message), unverifiedPhone),
    p_meta: Object.keys(meta).length > 0 ? meta : null,
    p_title: clean(input.title, 200),
    p_distribute: input.distribute ?? null,
  });

  if (error || !data) {
    console.error("[leads] crm_create_lead error:", error);
    throw new LeadError("internal", "Não foi possível criar o lead");
  }

  const result = data as {
    status: "created" | "duplicate";
    deal_id: string;
    distribution: LeadDistribution | null;
  };
  return {
    status: result.status,
    dealId: result.deal_id,
    contactId,
    contactCreated,
    propertyMatched: !propertyCode && !input.propertyId ? true : !!propertyId,
    distribution: result.distribution,
  };
}
