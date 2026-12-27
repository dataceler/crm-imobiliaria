// GET /api/leads/cron: cobrança dos leads (alertas e repasse por falta de
// atendimento), para um agendador externo chamar a cada minuto.
//
// Onde o banco tem pg_cron a cobrança já roda sozinha (migração 904) e
// esta rota é só reserva. Usa o mesmo segredo do agendador de automações,
// no cabeçalho `x-cron-secret`.

import { timingSafeEqual } from "node:crypto";

import { NextResponse } from "next/server";

import { supabaseAdmin } from "@/lib/flows/admin-client";

export async function GET(request: Request) {
  const expected = process.env.AUTOMATION_CRON_SECRET;
  if (!expected) {
    return NextResponse.json({ error: "cron not configured" }, { status: 503 });
  }
  const supplied = Buffer.from(request.headers.get("x-cron-secret") ?? "");
  const expectedBuf = Buffer.from(expected);
  if (supplied.length !== expectedBuf.length || !timingSafeEqual(supplied, expectedBuf)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { data, error } = await supabaseAdmin().rpc("crm_distribution_tick");
  if (error) {
    console.error("[leads/cron] tick error:", error);
    return NextResponse.json({ error: "tick failed" }, { status: 500 });
  }
  return NextResponse.json(data ?? {});
}
