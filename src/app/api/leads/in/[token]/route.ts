// POST /api/leads/in/<token>: endereço público de entrada de lead.
//
// É o endereço que a imobiliária cola no portal ("receber leads no
// CRM"), no formulário do site ou no encaminhador de e-mail. Não tem
// sessão nem chave no cabeçalho: quem autentica é o token do caminho,
// criado na aba Entradas e guardado no banco só como SHA-256.
//
// Aceita JSON, formulário (urlencoded ou multipart) e o e-mail de lead
// de um portal ({ from, subject, text, html }). Responde 2xx sempre que
// o lead foi tratado, porque é só o que os portais conferem.

import { NextResponse } from "next/server";

import { supabaseAdmin } from "@/lib/flows/admin-client";
import { LeadError, receiveLead } from "@/lib/leads/intake";
import { emailFromBody, looksLikeEmail, parseLeadEmail } from "@/lib/leads/parse-email";
import { parseLeadPayload, type ParsedLead } from "@/lib/leads/parse-payload";
import { hashLeadToken, looksLikeLeadToken } from "@/lib/leads/source-token";
import { normalizeLeadSource } from "@/lib/leads/sources";
import { checkRateLimit, getClientIp, rateLimitResponse } from "@/lib/rate-limit";
import { readCappedBody } from "@/lib/whatsapp/webhook-body";

const MAX_BODY_BYTES = 512 * 1024;
const RATE_LIMIT = { limit: 120, windowMs: 60_000 };
// Por aparelho, somando todos os endereços: inventar endereço não abre conta nova de tentativas.
const RATE_LIMIT_PER_IP = { limit: 300, windowMs: 60_000 };

interface LeadSourceRow {
  id: string;
  account_id: string;
  kind: "webhook" | "email";
  default_source: string | null;
  is_active: boolean;
  received_count: number;
}

async function findSource(token: string): Promise<LeadSourceRow | null> {
  if (!looksLikeLeadToken(token)) return null;
  const { data } = await supabaseAdmin()
    .from("lead_sources")
    .select("id, account_id, kind, default_source, is_active, received_count")
    .eq("token_hash", hashLeadToken(token))
    .maybeSingle();
  const source = data as LeadSourceRow | null;
  return source && source.is_active ? source : null;
}

/** Lê o corpo em qualquer um dos formatos aceitos. Null: ilegível. */
async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  const type = request.headers.get("content-type") ?? "";
  // Lido com teto: o tamanho declarado pode faltar ou mentir.
  const raw = await readCappedBody(request, MAX_BODY_BYTES).catch(() => null);
  if (raw === null || !raw.trim()) return null;
  return parseBody(type, raw);
}

async function parseBody(contentType: string, raw: string): Promise<Record<string, unknown> | null> {
  const type = contentType.toLowerCase();

  if (type.includes("application/x-www-form-urlencoded") || type.includes("multipart/form-data")) {
    // O tipo vai como veio: o separador do multipart diferencia maiúsculas.
    const form = await new Response(raw, { headers: { "content-type": contentType } })
      .formData()
      .catch(() => null);
    if (!form) return null;
    const fields: Record<string, unknown> = {};
    for (const [key, value] of form.entries()) {
      if (typeof value === "string" && !(key in fields)) fields[key] = value;
    }
    return fields;
  }

  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    // Texto puro: tratado como o corpo de um e-mail.
    return { subject: "", text: raw };
  }
}

function parse(source: LeadSourceRow, body: Record<string, unknown>): ParsedLead {
  if (looksLikeEmail(body)) return parseLeadEmail(emailFromBody(body));
  const parsed = parseLeadPayload(body);
  // Entrada de e-mail que recebeu campos soltos em vez do e-mail: vale o que veio.
  if (source.kind === "email" && !parsed.phone && !parsed.email && typeof body.text === "string") {
    return parseLeadEmail(emailFromBody(body));
  }
  return parsed;
}

function notFound() {
  // A mesma resposta para token errado, apagado ou desligado.
  return NextResponse.json({ error: "not_found" }, { status: 404 });
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  // Para o portal ou a pessoa conferir que o endereço existe.
  const { token } = await params;
  const perIp = checkRateLimit(`leadin-ip:${getClientIp(request)}`, RATE_LIMIT_PER_IP);
  if (!perIp.success) return rateLimitResponse(perIp);
  const source = await findSource(token);
  return source ? NextResponse.json({ ok: true }) : notFound();
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;

  const perIp = checkRateLimit(`leadin-ip:${getClientIp(request)}`, RATE_LIMIT_PER_IP);
  if (!perIp.success) return rateLimitResponse(perIp);
  const limit = checkRateLimit(
    `leadin:${hashLeadToken(token).slice(0, 16)}:${getClientIp(request)}`,
    RATE_LIMIT,
  );
  if (!limit.success) return rateLimitResponse(limit);

  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "too_large" }, { status: 413 });
  }

  const source = await findSource(token);
  if (!source) return notFound();

  const db = supabaseAdmin();
  const body = await readBody(request);

  async function log(entry: {
    status: "created" | "duplicate" | "rejected";
    reason?: string;
    dealId?: string;
    parsed?: ParsedLead;
    leadSource?: string | null;
  }) {
    await db.from("lead_intake_log").insert({
      account_id: source!.account_id,
      source_id: source!.id,
      status: entry.status,
      reason: entry.reason ?? null,
      deal_id: entry.dealId ?? null,
      external_id: entry.status === "rejected" ? null : (entry.parsed?.externalId ?? null),
      lead_source: entry.leadSource ?? null,
      property_code: entry.parsed?.propertyCode?.slice(0, 40) ?? null,
      raw: entry.status === "rejected" ? JSON.stringify(body ?? null).slice(0, 4000) : null,
    });
    await db
      .from("lead_sources")
      .update({
        received_count: source!.received_count + 1,
        last_received_at: new Date().toISOString(),
      })
      .eq("id", source!.id);
  }

  if (!body) {
    await log({ status: "rejected", reason: "unreadable" });
    return NextResponse.json({ error: "unreadable" }, { status: 400 });
  }

  const parsed = parse(source, body);
  const leadSource = normalizeLeadSource(parsed.source) ?? source.default_source;

  // Reentrega do mesmo lead pelo portal: já foi tratado.
  if (parsed.externalId) {
    const { data: seen } = await db
      .from("lead_intake_log")
      .select("id, deal_id")
      .eq("source_id", source.id)
      .eq("external_id", parsed.externalId)
      .neq("status", "rejected")
      .limit(1);
    if (seen && seen.length > 0) {
      return NextResponse.json({ ok: true, status: "already_received" });
    }
  }

  try {
    const result = await receiveLead(db, source.account_id, {
      fromPublic: true,
      name: parsed.name,
      phone: parsed.phone,
      email: parsed.email,
      message: parsed.message,
      source: leadSource,
      propertyCode: parsed.propertyCode,
      meta: parsed.meta,
    });
    await log({ status: result.status, dealId: result.dealId, parsed, leadSource });
    return NextResponse.json({ ok: true, status: result.status });
  } catch (error) {
    const reason = error instanceof LeadError ? error.code : "internal";
    if (reason === "internal") console.error("[leads/in] intake error:", error);
    await log({ status: "rejected", reason, parsed, leadSource });
    return NextResponse.json(
      { error: reason },
      { status: reason === "internal" ? 500 : 422 },
    );
  }
}
