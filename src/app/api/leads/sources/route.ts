// POST /api/leads/sources: cria uma entrada de lead e devolve o token.
//
// O token só existe em texto nesta resposta. No banco fica o SHA-256.
// Listar, ligar, desligar e apagar a tela faz direto, pela RLS.

import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { normalizeLeadSource } from "@/lib/leads/sources";
import { generateLeadToken } from "@/lib/leads/source-token";

export async function POST(request: Request) {
  try {
    const ctx = await requireRole("admin");
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const name = typeof body?.name === "string" ? body.name.trim().slice(0, 80) : "";
    const kind = body?.kind === "email" ? "email" : "webhook";
    if (!name) {
      return NextResponse.json({ error: "name_required" }, { status: 400 });
    }

    const { token, hash, prefix } = generateLeadToken();
    const { data, error } = await supabaseAdmin()
      .from("lead_sources")
      .insert({
        account_id: ctx.accountId,
        name,
        kind,
        default_source: normalizeLeadSource(
          typeof body?.default_source === "string" ? body.default_source : null,
        ),
        token_hash: hash,
        token_prefix: prefix,
        created_by: ctx.userId,
      })
      .select("id")
      .single();

    if (error || !data) {
      console.error("[leads/sources] create error:", error);
      return NextResponse.json({ error: "internal" }, { status: 500 });
    }
    return NextResponse.json({ id: data.id, token });
  } catch (error) {
    return toErrorResponse(error);
  }
}
