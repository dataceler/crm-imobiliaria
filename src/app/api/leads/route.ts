// POST /api/leads: cadastro manual de lead pela tela de Distribuição.
//
// Qualquer corretor pode cadastrar (o cliente que ligou, o que entrou no
// plantão). O lead passa pela mesma entrada dos portais: contato sem
// duplicar, negócio no funil e distribuição conforme os ajustes da conta.

import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { cleanLeadEmail, findLeadContact, LeadError, receiveLead } from "@/lib/leads/intake";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";

function text(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole("agent");
    const limit = checkRateLimit(`lead-manual:${ctx.userId}`, { limit: 60, windowMs: 60_000 });
    if (!limit.success) return rateLimitResponse(limit);
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "invalid_body" }, { status: 400 });
    }

    // Cliente que já é de um colega, no modo "corretor só vê os seus": o lead entra e segue a
    // regra da imobiliária, mas quem cadastrou não fica com ele nem descobre de quem é.
    // Bastaria um telefone para tomar o cliente e a conversa de outro corretor.
    let someoneElses = false;
    if (ctx.role === "agent") {
      const known = await findLeadContact(supabaseAdmin(), ctx.accountId, {
        phoneRaw: text(body.phone)?.slice(0, 40) ?? null,
        email: cleanLeadEmail(text(body.email)),
      });
      if (known) {
        const { data: visible } = await ctx.supabase
          .from("contacts").select("id").eq("id", known.id).maybeSingle();
        someoneElses = !visible;
      }
    }

    // "Atender eu mesmo": o lead nasce sem distribuição e fica com quem cadastrou.
    const keepForMe = body.keep_for_me === true && !someoneElses;

    const result = await receiveLead(supabaseAdmin(), ctx.accountId, {
      name: text(body.name),
      phone: text(body.phone),
      email: text(body.email),
      message: text(body.message),
      source: text(body.source) ?? "manual",
      propertyId: text(body.property_id),
      distribute: keepForMe ? false : undefined,
    });

    if (keepForMe && result.status === "created") {
      const { data: profile } = await supabaseAdmin()
        .from("profiles")
        .select("id")
        .eq("user_id", ctx.userId)
        .eq("account_id", ctx.accountId)
        .maybeSingle();
      if (profile) {
        // Gravado com a sessão do usuário: o histórico registra quem fez.
        const { data: taken } = await ctx.supabase
          .from("deals")
          .update({ assigned_to: profile.id })
          .eq("id", result.dealId)
          .eq("account_id", ctx.accountId)
          .select("id");

        if (!taken || taken.length === 0) {
          // No modo "corretor só vê os seus" o negócio recém-criado ainda
          // não tem dono, então a sessão do corretor não o alcança. O
          // servidor entrega, só este negócio que ele acabou de cadastrar,
          // e acerta o histórico: quem fez foi ele, e ninguém precisa ser
          // avisado de um lead que a própria pessoa criou.
          const db = supabaseAdmin();
          await db
            .from("deals")
            .update({ assigned_to: profile.id })
            .eq("id", result.dealId)
            .eq("account_id", ctx.accountId)
            .is("assigned_to", null);
          await db
            .from("lead_assignments")
            .update({ detail: { actor_user_id: ctx.userId } })
            .eq("deal_id", result.dealId)
            .eq("kind", "manual")
            .eq("assigned_user_id", ctx.userId);
          await db
            .from("notifications")
            .delete()
            .eq("deal_id", result.dealId)
            .eq("user_id", ctx.userId)
            .eq("type", "lead_assigned");
        }
      }
    }

    if (someoneElses) {
      return NextResponse.json({ status: "created", deal_id: null, contact_id: null, distribution: null });
    }
    return NextResponse.json({
      status: result.status,
      deal_id: result.dealId,
      contact_id: result.contactId,
      distribution: result.distribution,
    });
  } catch (error) {
    if (error instanceof LeadError) {
      return NextResponse.json(
        { error: error.code },
        { status: error.code === "internal" ? 500 : 400 },
      );
    }
    return toErrorResponse(error);
  }
}
