// POST /api/v1/leads: cria um lead pela API pública (escopo leads:write).
//
// Para quem integra com chave de API em vez do endereço de entrada. O
// corpo aceita os mesmos nomes de campo do endereço de entrada: name,
// phone, email, message, source, property_code.

import { ok, fail, toApiErrorResponse } from "@/lib/api/v1/respond";
import { requireApiKey } from "@/lib/auth/api-context";
import { LeadError, receiveLead } from "@/lib/leads/intake";
import { parseLeadPayload } from "@/lib/leads/parse-payload";

export async function POST(request: Request) {
  try {
    const ctx = await requireApiKey(request, "leads:write");
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return fail("bad_request", "Request body must be a JSON object", 400);
    }

    const parsed = parseLeadPayload(body);
    const result = await receiveLead(ctx.supabase, ctx.accountId, {
      name: parsed.name,
      phone: parsed.phone,
      email: parsed.email,
      message: parsed.message,
      source: parsed.source ?? "api",
      propertyCode: parsed.propertyCode,
      meta: parsed.meta,
    });

    return ok(
      {
        status: result.status,
        deal_id: result.dealId,
        contact_id: result.contactId,
        property_matched: result.propertyMatched,
        distribution: result.distribution,
      },
      result.status === "created" ? 201 : 200,
    );
  } catch (error) {
    if (error instanceof LeadError) {
      return fail(
        error.code === "internal" ? "internal" : "bad_request",
        error.message,
        error.code === "internal" ? 500 : 400,
      );
    }
    return toApiErrorResponse(error);
  }
}
