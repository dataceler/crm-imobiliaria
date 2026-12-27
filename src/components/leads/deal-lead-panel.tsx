"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { AssignmentExplanation } from "@/components/leads/assignment-explanation";
import { WaitingChip } from "@/components/leads/lead-ui";
import { Button } from "@/components/ui/button";
import { StatusChip } from "@/components/ui/status-chip";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { createClient } from "@/lib/supabase/client";
import { memberName } from "@/lib/team";
import type { Deal, LeadAssignment, Profile } from "@/types";

interface DealLeadPanelProps {
  deal: Deal;
  profiles: Profile[];
  /** Chamado depois de "Iniciar atendimento", para a lista de fora se atualizar. */
  onChanged?: () => void;
}

/**
 * O lead dentro do negócio: de onde veio, o que o cliente escreveu e por
 * que está com este corretor. Só aparece em negócio que nasceu de um
 * lead ou que já passou pela distribuição.
 */
export function DealLeadPanel({ deal, profiles, onChanged }: DealLeadPanelProps) {
  const t = useTranslations("Leads.dealPanel");
  const tSource = useTranslations("Leads.sources");
  const supabase = useMemo(() => createClient(), []);
  const { user } = useAuth();
  const isManager = useCan("edit-settings");

  const [assignment, setAssignment] = useState<LeadAssignment | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data } = await supabase
      .from("lead_assignments")
      .select("*")
      .eq("deal_id", deal.id)
      .order("assigned_at", { ascending: false })
      .limit(1);
    setAssignment(((data ?? [])[0] as LeadAssignment | undefined) ?? null);
    setLoaded(true);
  }, [supabase, deal.id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const nameOf = useCallback(
    (userId: string) => {
      const profile = profiles.find((p) => p.user_id === userId);
      return profile ? memberName(profile) : null;
    },
    [profiles],
  );

  if (!loaded || (!assignment && !deal.lead_source && !deal.lead_message)) return null;

  const received = deal.received_at
    ? new Intl.DateTimeFormat("pt-BR", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(deal.received_at))
    : null;
  const pending = assignment?.status === "pending" ? assignment : null;
  const canAttend = !!pending && (isManager || pending.assigned_user_id === user?.id);
  const unmatchedCode = deal.lead_meta?.unmatched_property_code;

  async function attend() {
    setBusy(true);
    const { error } = await supabase.rpc("crm_mark_lead_attended", { p_deal_id: deal.id });
    setBusy(false);
    if (error) {
      toast.error(t("attendFailed"));
      return;
    }
    toast.success(t("attended"));
    await load();
    onChanged?.();
  }

  return (
    <section className="space-y-3 rounded-2xl bg-card-2 p-4">
      <div>
        <h3 className="text-sm font-semibold text-foreground">{t("title")}</h3>
        {(deal.lead_source || received) && (
          <p className="mt-0.5 text-xs text-muted-foreground">
            {[
              deal.lead_source
                ? t("source", {
                    source: tSource.has(deal.lead_source)
                      ? tSource(deal.lead_source)
                      : deal.lead_source,
                  })
                : null,
              received ? t("received", { when: received }) : null,
            ]
              .filter(Boolean)
              .join(", ")}
          </p>
        )}
      </div>

      {pending && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <WaitingChip assignment={pending} />
          {canAttend && (
            <Button type="button" size="sm" onClick={attend} disabled={busy}>
              {t("attendBtn")}
            </Button>
          )}
        </div>
      )}

      {deal.lead_message && (
        <div>
          <p className="text-xs text-muted-foreground">{t("message")}</p>
          <p className="mt-0.5 whitespace-pre-wrap break-words text-sm text-foreground">
            {deal.lead_message}
          </p>
        </div>
      )}

      {typeof unmatchedCode === "string" && (
        <StatusChip tone="warn" className="whitespace-normal">
          {t("unmatchedCode", { code: unmatchedCode })}
        </StatusChip>
      )}

      {assignment && (
        <div>
          <p className="text-xs text-muted-foreground">
            {assignment.assigned_user_id
              ? t("whyWith", { name: nameOf(assignment.assigned_user_id) ?? t("formerMember") })
              : t("whyPool")}
          </p>
          <AssignmentExplanation assignment={assignment} nameOf={nameOf} className="mt-0.5" />
        </div>
      )}
    </section>
  );
}
