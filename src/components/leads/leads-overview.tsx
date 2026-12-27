"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { AssignmentExplanation } from "@/components/leads/assignment-explanation";
import { LeadPanel, PanelSkeleton, SwitchRow, WaitingChip } from "@/components/leads/lead-ui";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { formatMinutes } from "@/lib/leads/waiting";
import { createClient } from "@/lib/supabase/client";
import { memberName } from "@/lib/team";
import { cn } from "@/lib/utils";
import type { LeadAssignment, Profile } from "@/types";

interface PoolDeal {
  id: string;
  title: string;
  lead_source: string | null;
  pool_at: string;
  contact: { id: string; name: string | null } | null;
  property: { id: string; code: string; neighborhood: string | null } | null;
}

interface LeadsOverviewProps {
  profiles: Profile[];
  /** Muda quando um lead é cadastrado fora daqui: a lista busca de novo. */
  refreshKey?: number;
}

const PENDING_SELECT =
  "*, deal:deals(id, title, lead_source, received_at, contact:contacts(id, name, phone), property:properties(id, code))";
const REFRESH_MS = 30_000;

export function LeadsOverview({ profiles, refreshKey = 0 }: LeadsOverviewProps) {
  const t = useTranslations("Leads.overview");
  const tSource = useTranslations("Leads.sources");
  const supabase = useMemo(() => createClient(), []);
  const { user, accountId } = useAuth();
  const canAct = useCan("send-messages");
  const isManager = useCan("edit-settings");

  const [pending, setPending] = useState<LeadAssignment[]>([]);
  const [pool, setPool] = useState<PoolDeal[]>([]);
  const [available, setAvailable] = useState(true);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());

  const load = useCallback(async () => {
    const [pendingRes, poolRes, availabilityRes] = await Promise.all([
      supabase
        .from("lead_assignments")
        .select(PENDING_SELECT)
        .eq("status", "pending")
        .order("assigned_at", { ascending: true })
        .limit(200),
      supabase
        .from("deals")
        .select(
          "id, title, lead_source, pool_at, contact:contacts(id, name), property:properties(id, code, neighborhood)",
        )
        .not("pool_at", "is", null)
        .is("assigned_to", null)
        .eq("status", "open")
        .order("pool_at", { ascending: true })
        .limit(200),
      user
        ? supabase
            .from("agent_availability")
            .select("is_available")
            .eq("user_id", user.id)
            .maybeSingle()
        : Promise.resolve({ data: null }),
    ]);
    setPending((pendingRes.data ?? []) as LeadAssignment[]);
    setPool((poolRes.data ?? []) as unknown as PoolDeal[]);
    setAvailable(availabilityRes.data?.is_available ?? true);
    setNow(new Date());
    setLoading(false);
  }, [supabase, user]);

  useEffect(() => {
    // Carga inicial e atualização periódica: a fila anda sem a pessoa recarregar.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load, refreshKey]);

  const nameOf = useCallback(
    (userId: string) => {
      const profile = profiles.find((p) => p.user_id === userId);
      return profile ? memberName(profile) : null;
    },
    [profiles],
  );

  async function toggleAvailability() {
    if (!user || !accountId) return;
    const next = !available;
    setAvailable(next);
    const { error } = await supabase
      .from("agent_availability")
      .upsert(
        { account_id: accountId, user_id: user.id, is_available: next },
        { onConflict: "account_id,user_id" },
      );
    if (error) {
      setAvailable(!next);
      toast.error(t("availabilityFailed"));
      return;
    }
    toast.success(next ? t("availabilityOn") : t("availabilityOff"));
  }

  async function run(key: string, action: () => PromiseLike<{ error: unknown; data?: unknown }>, ok: string) {
    setBusy(key);
    const { error, data } = await action();
    setBusy(null);
    if (error) {
      toast.error(t("actionFailed"));
      return;
    }
    const status = (data as { status?: string } | null)?.status;
    toast.success(status === "taken" ? t("poolTaken") : ok);
    load();
  }

  const mine = pending.filter((a) => a.assigned_user_id === user?.id);
  const others = pending.filter((a) => a.assigned_user_id !== user?.id);

  const sourceLabel = (source: string | null | undefined) =>
    source ? (tSource.has(source) ? tSource(source) : source) : null;

  function renderPending(assignment: LeadAssignment, own: boolean) {
    const deal = assignment.deal;
    const meta = [
      !own && assignment.assigned_user_id
        ? t("withAgent", { name: nameOf(assignment.assigned_user_id) ?? "?" })
        : null,
      deal ? (deal.property?.code ?? t("noProperty")) : null,
      sourceLabel(deal?.lead_source),
    ]
      .filter(Boolean)
      .join(" · ");
    return (
      <li
        key={assignment.id}
        className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-start sm:gap-4"
      >
        <div className="min-w-0 flex-1">
          <Link
            href={`/pipelines?deal=${assignment.deal_id}`}
            className={cn(
              "block truncate text-foreground hover:underline",
              own ? "text-[1.0625rem] font-semibold tracking-[-0.012em]" : "text-sm font-medium",
            )}
          >
            {deal ? (deal.contact?.name ?? deal.title) : t("dealRemoved")}
          </Link>
          {meta ? <p className="mt-0.5 text-sm text-muted-foreground">{meta}</p> : null}
          <div className="mt-1.5">
            <WaitingChip assignment={assignment} now={now} />
          </div>
          <details className="group mt-0.5">
            <summary className="inline-flex min-h-8 cursor-pointer list-none items-center gap-1 text-xs text-muted-foreground transition-colors duration-200 hover:text-foreground max-sm:min-h-11 [&::-webkit-details-marker]:hidden">
              {own ? t("whyMine") : t("whyAgent")}
              <ChevronRight
                aria-hidden
                className="size-4 transition-transform duration-200 group-open:rotate-90"
                strokeWidth={1.8}
              />
            </summary>
            <AssignmentExplanation
              assignment={assignment}
              nameOf={nameOf}
              className="max-w-[68ch] pb-1 [&>p]:text-xs"
            />
          </details>
        </div>
        {own || isManager ? (
          <div className="flex shrink-0 items-center gap-2 sm:flex-row-reverse">
            <Button
              size="sm"
              variant={own ? "default" : "secondary"}
              className="max-sm:flex-1"
              disabled={busy === assignment.id}
              onClick={() =>
                run(
                  assignment.id,
                  () => supabase.rpc("crm_mark_lead_attended", { p_deal_id: assignment.deal_id }),
                  t("attended"),
                )
              }
            >
              {t("attendBtn")}
            </Button>
            {isManager ? redistributeButton(assignment.id, assignment.deal_id) : null}
          </div>
        ) : null}
      </li>
    );
  }

  function redistributeButton(key: string, dealId: string) {
    return (
      <Button
        size="sm"
        variant="ghost"
        className="text-muted-foreground"
        disabled={busy === key}
        onClick={() =>
          run(
            key,
            () => supabase.rpc("crm_distribute_deal", { p_deal_id: dealId }),
            t("redistributed"),
          )
        }
      >
        {t("redistributeBtn")}
      </Button>
    );
  }

  if (loading) return <PanelSkeleton panels={2} rows={2} />;

  return (
    <div className="space-y-6">
      <LeadPanel
        title={t("mineTitle")}
        count={mine.length}
        hint={mine.length > 0 ? t("mineHint") : undefined}
      >
        {mine.length === 0 ? (
          <EmptyState
            className="pb-10 pt-4"
            title={t("mineEmpty")}
            description={
              canAct ? t(available ? "mineEmptyHintOn" : "mineEmptyHintOff") : t("readOnly")
            }
          />
        ) : (
          <ul className="divide-y divide-hairline">{mine.map((a) => renderPending(a, true))}</ul>
        )}
        {canAct ? (
          <SwitchRow
            className="border-t border-hairline"
            label={t("availabilityLabel")}
            hint={available ? t("availabilityHintOn") : t("availabilityHintOff")}
            checked={available}
            onCheckedChange={toggleAvailability}
          />
        ) : null}
      </LeadPanel>

      <LeadPanel
        title={t("poolTitle")}
        count={pool.length}
        hint={pool.length > 0 ? t("poolHint") : undefined}
      >
        {pool.length === 0 ? (
          <p className="max-w-[68ch] px-5 pb-5 text-sm text-muted-foreground">{t("poolEmpty")}</p>
        ) : (
          <ul className="divide-y divide-hairline">
            {pool.map((deal) => {
              const waited = Math.max(
                0,
                Math.floor((now.getTime() - new Date(deal.pool_at).getTime()) / 60_000),
              );
              const property = deal.property
                ? [deal.property.code, deal.property.neighborhood].filter(Boolean).join(", ")
                : t("noProperty");
              return (
                <li
                  key={deal.id}
                  className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:gap-4"
                >
                  <div className="min-w-0 flex-1">
                    <Link
                      href={`/pipelines?deal=${deal.id}`}
                      className="block truncate text-sm font-semibold text-foreground hover:underline"
                    >
                      {deal.contact?.name ?? deal.title}
                    </Link>
                    <p className="mt-0.5 text-sm text-muted-foreground">
                      {[property, sourceLabel(deal.lead_source)].filter(Boolean).join(" · ")}
                    </p>
                    <p className="mt-1 text-xs tabular-nums text-muted-foreground">
                      {t("inPoolFor", { time: formatMinutes(waited) })}
                    </p>
                  </div>
                  {canAct || isManager ? (
                    <div className="flex shrink-0 items-center gap-2 sm:flex-row-reverse">
                      {canAct ? (
                        <Button
                          size="sm"
                          className="max-sm:flex-1"
                          disabled={busy === deal.id}
                          onClick={() =>
                            run(
                              deal.id,
                              () => supabase.rpc("crm_claim_pool_lead", { p_deal_id: deal.id }),
                              t("claimed"),
                            )
                          }
                        >
                          {t("claimBtn")}
                        </Button>
                      ) : null}
                      {isManager ? redistributeButton(deal.id, deal.id) : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </LeadPanel>

      {others.length > 0 ? (
        <LeadPanel title={t("teamTitle")} count={others.length} hint={t("teamHint")}>
          <ul className="divide-y divide-hairline">{others.map((a) => renderPending(a, false))}</ul>
        </LeadPanel>
      ) : null}
    </div>
  );
}
