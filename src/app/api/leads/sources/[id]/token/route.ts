// POST /api/leads/sources/<id>/token: troca o token de uma entrada.
// O endereço antigo para de funcionar na hora.

import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { generateLeadToken } from "@/lib/leads/source-token";

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const ctx = await requireRole("admin");
    const { id } = await params;
    const { token, hash, prefix } = generateLeadToken();

    const { data, error } = await supabaseAdmin()
      .from("lead_sources")
      .update({ token_hash: hash, token_prefix: prefix })
      .eq("id", id)
      .eq("account_id", ctx.accountId)
      .select("id");

    if (error) {
      console.error("[leads/sources] rotate error:", error);
      return NextResponse.json({ error: "internal" }, { status: 500 });
    }
    if (!data || data.length === 0) {
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    }
    return NextResponse.json({ id, token });
  } catch (error) {
    return toErrorResponse(error);
  }
}
