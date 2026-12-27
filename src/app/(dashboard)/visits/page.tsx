"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Plus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";

import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { GatedButton } from "@/components/ui/gated-button";
import { StatusChip, type StatusTone } from "@/components/ui/status-chip";
import { VisitForm, type VisitPreset } from "@/components/visits/visit-form";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { createClient } from "@/lib/supabase/client";
import { indexByUserId, memberName, TEAM_COLUMNS } from "@/lib/team";
import {
  ACTIVE_VISIT_STATUSES,
  VISIT_STATUSES,
  type VisitStatus,
} from "@/lib/visits/options";
import { dayBucket, toDateInput, visitConflictFromError, type DayBucket } from "@/lib/visits/time";
import type { Profile, Visit } from "@/types";

const STATUS_TONE: Record<VisitStatus, StatusTone> = {
  scheduled: "neutral",
  confirmed: "ok",
  done: "info",
  no_show: "error",
  canceled: "neutral",
};

// A agenda mostra do mês passado em diante. Histórico mais antigo fica no
// banco e aparece no imóvel e no negócio.
const PAST_WINDOW_DAYS = 30;
const LOAD_LIMIT = 500;
const BUCKET_ORDER: DayBucket[] = ["today", "tomorrow", "later", "past"];

interface DayGroup {
  key: string;
  bucket: DayBucket;
  day: Date;
  visits: Visit[];
}

const VISIT_SELECT =
  "*, property:properties(id, code, title, neighborhood, city), contact:contacts(id, name, phone)";

export default function VisitsPage() {
  const t = useTranslations("Visits");
  const locale = useLocale();
  const tGate = useTranslations("GatedButton");
  const supabase = useMemo(() => createClient(), []);
  const { user } = useAuth();
  const canEdit = useCan("send-messages");

  const [visits, setVisits] = useState<Visit[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState("active");
  const [agentFilter, setAgentFilter] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Visit | null>(null);
  const [preset, setPreset] = useState<VisitPreset | null>(null);

  const fetchVisits = useCallback(async () => {
    const since = new Date(Date.now() - PAST_WINDOW_DAYS * 86_400_000).toISOString();
    const [visitsRes, teamRes] = await Promise.all([
      supabase
        .from("visits")
        .select(VISIT_SELECT)
        .gte("scheduled_at", since)
        .order("scheduled_at", { ascending: true })
        .limit(LOAD_LIMIT),
      supabase.from("profiles").select(TEAM_COLUMNS).order("full_name"),
    ]);
    if (visitsRes.error) {
      toast.error(t("page.loadFailed"));
    } else {
      setVisits((visitsRes.data ?? []) as Visit[]);
    }
    setProfiles((teamRes.data ?? []) as Profile[]);
    setLoading(false);
  }, [supabase, t]);

  useEffect(() => {
    // Carga inicial: o estado só muda depois da resposta do banco.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchVisits();
  }, [fetchVisits]);

  // Chegada pelo negócio do funil: /visits?new=1&property=...&deal=...&contact=...
  // abre o formulário já preenchido.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("new") !== "1") return;
    const contactId = params.get("contact");
    let cancelled = false;
    (async () => {
      let contact = null;
      if (contactId) {
        const { data } = await supabase
          .from("contacts")
          .select("id, name, phone")
          .eq("id", contactId)
          .maybeSingle();
        contact = data ?? null;
      }
      if (cancelled) return;
      setPreset({
        propertyId: params.get("property") ?? undefined,
        dealId: params.get("deal") ?? undefined,
        contact,
      });
      setEditing(null);
      setFormOpen(true);
      // Tira os parâmetros do endereço para o recarregar não reabrir o formulário.
      window.history.replaceState(null, "", window.location.pathname);
    })();
    return () => {
      cancelled = true;
    };
  }, [supabase]);

  const team = useMemo(() => indexByUserId(profiles), [profiles]);

  const groups = useMemo<DayGroup[]>(() => {
    const filtered = visits.filter((v) => {
      if (statusFilter === "active" && !ACTIVE_VISIT_STATUSES.includes(v.status)) return false;
      if (statusFilter !== "active" && statusFilter !== "all" && v.status !== statusFilter) {
        return false;
      }
      if (agentFilter && v.agent_id !== agentFilter) return false;
      return true;
    });
    const buckets: Record<DayBucket, Visit[]> = { today: [], tomorrow: [], later: [], past: [] };
    const now = new Date();
    for (const visit of filtered) buckets[dayBucket(visit.scheduled_at, now)].push(visit);
    // O passado é lido do mais recente para o mais antigo.
    buckets.past.reverse();
    // Dentro de cada parte da agenda, um grupo por dia. A lista já vem em
    // ordem, então basta abrir grupo quando o dia muda.
    const result: DayGroup[] = [];
    for (const bucket of BUCKET_ORDER) {
      for (const visit of buckets[bucket]) {
        const day = new Date(visit.scheduled_at);
        const key = toDateInput(day);
        const last = result[result.length - 1];
        if (last?.key === key) last.visits.push(visit);
        else result.push({ key, bucket, day, visits: [visit] });
      }
    }
    // Dia passado: a ordem dos dias é do mais novo para o mais antigo, mas
    // dentro do dia o horário corre para a frente.
    for (const group of result) if (group.bucket === "past") group.visits.reverse();
    return result;
  }, [visits, statusFilter, agentFilter]);

  function openNew() {
    setEditing(null);
    setPreset(null);
    setFormOpen(true);
  }

  function openEdit(visit: Visit) {
    setEditing(visit);
    setPreset(null);
    setFormOpen(true);
  }

  async function changeStatus(visit: Visit, status: VisitStatus) {
    const { error } = await supabase.from("visits").update({ status }).eq("id", visit.id);
    if (error) {
      // Reativar uma visita cancelada pode bater em outra que ocupou o horário.
      toast.error(
        visitConflictFromError(error) ? t("page.statusConflict") : t("page.statusFailed"),
      );
      return;
    }
    setVisits((prev) => prev.map((v) => (v.id === visit.id ? { ...v, status } : v)));
  }

  const dayFormat = useMemo(
    () => new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long" }),
    [locale],
  );
  const timeFormat = useMemo(
    () => new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }),
    [locale],
  );

  /** "Segunda-feira, 28 de dezembro", com a primeira letra maiúscula. */
  function dayLabel(day: Date): string {
    const label = dayFormat.format(day);
    return label.charAt(0).toLocaleUpperCase(locale) + label.slice(1);
  }

  // O bloco dos dias passados ganha um título próprio antes do primeiro dia.
  const firstPast = groups.find((group) => group.bucket === "past")?.key;

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("page.title")}
        description={t("page.subtitle")}
        actions={
          <GatedButton
            canAct={canEdit}
            gateReason={tGate("reasons.manageVisits")}
            onClick={openNew}
          >
            <Plus className="size-4" strokeWidth={1.8} />
            {t("page.addBtn")}
          </GatedButton>
        }
      />

      {loading || visits.length > 0 ? (
        <div className="flex flex-col gap-2 sm:flex-row">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label={t("page.filterStatus")}
            className="field field-select"
          >
            <option value="active">{t("page.filterActive")}</option>
            <option value="all">{t("page.filterAll")}</option>
            {VISIT_STATUSES.map((value) => (
              <option key={value} value={value}>
                {t(`statuses.${value}`)}
              </option>
            ))}
          </select>
          <select
            value={agentFilter}
            onChange={(e) => setAgentFilter(e.target.value)}
            aria-label={t("page.filterAgent")}
            className="field field-select"
          >
            <option value="">{t("page.allAgents")}</option>
            {user && <option value={user.id}>{t("page.myVisits")}</option>}
            {profiles
              .filter((p) => p.user_id !== user?.id)
              .map((p) => (
                <option key={p.user_id} value={p.user_id}>
                  {memberName(p)}
                </option>
              ))}
          </select>
        </div>
      ) : null}

      {loading ? (
        <div className="space-y-2" aria-hidden>
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-16 animate-pulse rounded-2xl bg-muted" />
          ))}
        </div>
      ) : groups.length === 0 ? (
        <section className="glass rounded-3xl">
          {visits.length === 0 ? (
            <EmptyState
              title={t("page.empty")}
              description={t("page.emptyHint")}
              action={
                canEdit ? (
                  <Button variant="secondary" onClick={openNew}>
                    {t("page.addFirst")}
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <EmptyState
              title={t("page.emptyFiltered")}
              description={t("page.emptyFilteredHint")}
              action={
                <Button
                  variant="secondary"
                  onClick={() => {
                    setStatusFilter("all");
                    setAgentFilter("");
                  }}
                >
                  {t("page.clearFilters")}
                </Button>
              }
            />
          )}
        </section>
      ) : (
        groups.map((group) => (
          <section key={group.key} className="space-y-3">
            {group.key === firstPast ? (
              <p className="border-t border-hairline pt-6 text-sm text-muted-foreground">
                {t("page.buckets.past")}
              </p>
            ) : null}
            <h2 className="section-title">
              {group.bucket === "today" || group.bucket === "tomorrow" ? (
                <>
                  {t(`page.buckets.${group.bucket}`)}
                  <span className="ml-2 text-sm font-normal tracking-normal text-muted-foreground">
                    {dayLabel(group.day)}
                  </span>
                </>
              ) : (
                dayLabel(group.day)
              )}
            </h2>
            <ul className="glass divide-y divide-hairline overflow-hidden rounded-3xl">
              {group.visits.map((visit) => {
                const start = timeFormat.format(new Date(visit.scheduled_at));
                const end = timeFormat.format(new Date(visit.ends_at));
                const agent = visit.agent_id ? team.get(visit.agent_id) : null;
                return (
                  <li
                    key={visit.id}
                    className="flex flex-col transition-colors duration-200 hover:bg-muted/50 sm:flex-row sm:items-center"
                  >
                    <button
                      type="button"
                      onClick={() => openEdit(visit)}
                      className="flex min-h-14 min-w-0 flex-1 items-center gap-4 px-5 py-3.5 text-left"
                    >
                      <span className="w-16 shrink-0">
                        <span className="block text-[1.1875rem] font-semibold tabular-nums tracking-[-0.01em] text-foreground">
                          {start}
                        </span>
                        <span className="block text-xs tabular-nums text-muted-foreground">
                          {t("page.until", { time: end })}
                        </span>
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-foreground">
                          {visit.property
                            ? [visit.property.code, visit.property.title]
                                .filter(Boolean)
                                .join(" · ")
                            : t("page.propertyRemoved")}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {[
                            visit.contact
                              ? visit.contact.name || visit.contact.phone
                              : t("page.noContact"),
                            agent ? memberName(agent) : t("page.noAgent"),
                          ].join(" · ")}
                        </span>
                      </span>
                    </button>
                    <div className="flex shrink-0 items-center gap-3 pb-3.5 pl-[6.25rem] pr-5 sm:py-2 sm:pl-0">
                      {canEdit ? (
                        <select
                          value={visit.status}
                          onChange={(e) => changeStatus(visit, e.target.value as VisitStatus)}
                          aria-label={t("page.changeStatusOf", { time: start })}
                          className="field field-select w-full sm:w-44"
                        >
                          {VISIT_STATUSES.map((value) => (
                            <option key={value} value={value}>
                              {t(`statuses.${value}`)}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <StatusChip tone={STATUS_TONE[visit.status]}>
                          {t(`statuses.${visit.status}`)}
                        </StatusChip>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}

      <VisitForm
        open={formOpen}
        onOpenChange={setFormOpen}
        visit={editing}
        preset={preset}
        canEdit={canEdit}
        onSaved={fetchVisits}
      />
    </div>
  );
}
