// Conversa nova de WhatsApp vira lead: negócio no funil e distribuição.
//
// Chamado pelo webhook quando um contato escreve pela primeira vez.
// Nunca derruba o recebimento da mensagem: qualquer falha fica no log e
// a conversa segue na caixa de entrada.

import type { SupabaseClient } from "@supabase/supabase-js";

import { receiveLead } from "./intake";

export async function createLeadFromNewConversation(
  db: SupabaseClient,
  accountId: string,
  contactId: string,
): Promise<void> {
  try {
    const { data: settings } = await db
      .from("lead_settings")
      .select("whatsapp_creates_lead")
      .eq("account_id", accountId)
      .maybeSingle();
    // Sem ajuste gravado vale o padrão da conta: ligado.
    if (settings && settings.whatsapp_creates_lead === false) return;

    await receiveLead(db, accountId, { contactId, source: "whatsapp" });
  } catch (error) {
    console.error("[leads] failed to create lead from WhatsApp conversation:", error);
  }
}
