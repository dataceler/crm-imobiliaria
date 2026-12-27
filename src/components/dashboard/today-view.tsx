"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Check, ChevronRight } from "lucide-react";
import { toast } from "sonner";

import { Button, buttonVariants } from "@/components/ui/button";
import { StatusChip } from "@/components/ui/status-chip";
import { EmptyState } from "@/components/shared/empty-state";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { formatMinutes, waitingState } from "@/lib/leads/waiting";
import { createClient } from "@/lib/supabase/client";
import { taskDueState } from "@/lib/tasks/due";
import { ACTIVE_VISIT_STATUSES } from "@/lib/visits/options";
import { cn } from "@/lib/utils";
import type { LeadAssignment, Task, Visit } from "@/types";

interface PoolDeal {
  id: string;
  title: string;
  lead_source: string | null;
  pool_at: string;
  property: { id: string; code: string; neighborhood: string | null } | null;
}

interface SetupState {
  properties: number;
  team: number;
  queues: number;
}

export interface TodaySummary {
  leads: number;
  visits: number;
  tasks: number;
}

const PENDING_SELECT =
  "*, deal:deals(id, title, lead_source, received_at, contact:contacts(id, name, phone), property:properties(id, code))";
const VISIT_SELECT =
  "*, property:properties(id, code, title, neighborhood, city), contact:contacts(id, name, phone)";
const TASK_SELECT =
  "*, contact:contacts(id, name, phone), property:properties(id, code, title), deal:deals(id, title)";
const REFRESH_MS = 30_000;
const ROWS = 5;

function startOfDay(date: Date): Date {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

// O lead que entra sozinho já vem com o código do imóvel no título.
function codeUnlessInTitle(code?: string | null, title?: string | null): string | null {
  return code && !title?.includes(code) ? code : null;
}

function Panel({
  title,
  count,
  href,
  hrefLabel,
  children,
}: {
  title: string;
  count?: number;
  href?: string;
  hrefLabel?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="glass overflow-hidden rounded-3xl">
      <header className="flex items-center justify-between gap-3 px-5 pb-2 pt-4">
        <h2 className="text-[1.0625rem] font-semibold tracking-[-0.012em] text-foreground">
          {title}
          {count ? (
            <span className="ml-2 font-normal tabular-nums text-muted-foreground">{count}</span>
          ) : null}
        </h2>
        {href && hrefLabel ? (
          <Link
            href={href}
            className="-mr-2 inline-flex min-h-9 items-center gap-0.5 rounded-full px-2 text-xs font-medium text-muted-foreground transition-colors duration-200 hover:bg-muted hover:text-foreground"
          >
            {hrefLabel}
            <ChevronRight className="size-4" strokeWidth={1.8} />
          </Link>
        ) : null}
      </header>
      {children}
    </section>
  );
}

function RowsSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-2 px-5 pb-5 pt-1" aria-hidden>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-12 animate-pulse rounded-2xl bg-muted" />
      ))}
    </div>
  );
}

/**
 * Tela "Hoje": o que está esperando por quem abriu o sistema. Lead primeiro,
 * depois as visitas e as tarefas do dia, cada um com a ação na própria linha.
 * Para o gestor de uma conta nova, os primeiros passos vêm no alto.
 */
export function TodayView({ onSummary }: { onSummary?: (summary: TodaySummary | null) => void }) {
  const t = useTranslations("Today");
  const tSource = useTranslations("Leads.sources");
  const locale = useLocale();
  const supabase = useMemo(() => createClient(), []);
  const { user, account, profile } = useAuth();
  const canAct = useCan("send-messages");
  const isManager = useCan("edit-settings");

  const [pending, setPending] = useState<LeadAssignment[]>([]);
  const [pool, setPool] = useState<PoolDeal[]>([]);
  const [visits, setVisits] = useState<Visit[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [setup, setSetup] = useState<SetupState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());

  const load = useCallback(async () => {
    if (!user) return;
    const today = startOfDay(new Date());
    const afterTomorrow = new Date(today.getTime() + 2 * 86_400_000);

    let visitsQuery = supabase
      .from("visits")
      .select(VISIT_SELECT)
      .gte("scheduled_at", today.toISOString())
      .lt("scheduled_at", afterTomorrow.toISOString())
      .in("status", [...ACTIVE_VISIT_STATUSES])
      .order("scheduled_at", { ascending: true })
      .limit(50);
    // O gestor acompanha a agenda de todos; o corretor, a dele.
    if (!isManager) visitsQuery = visitsQuery.eq("agent_id", user.id);

    const [pendingRes, poolRes, visitsRes, tasksRes] = await Promise.all([
      supabase
        .from("lead_assignments")
        .select(PENDING_SELECT)
        .eq("status", "pending")
        .order("assigned_at", { ascending: true })
        .limit(200),
      supabase
        .from("deals")
        .select("id, title, lead_source, pool_at, property:properties(id, code, neighborhood)")
        .not("pool_at", "is", null)
        .is("assigned_to", null)
        .eq("status", "open")
        .order("pool_at", { ascending: true })
        .limit(200),
      visitsQuery,
      supabase
        .from("tasks")
        .select(TASK_SELECT)
        .eq("status", "open")
        .eq("assigned_to", user.id)
        .not("due_at", "is", null)
        .lt("due_at", new Date(today.getTime() + 86_400_000).toISOString())
        .order("due_at", { ascending: true })
        .limit(50),
    ]);
    setPending((pendingRes.data ?? []) as LeadAssignment[]);
    setPool((poolRes.data ?? []) as unknown as PoolDeal[]);
    setVisits((visitsRes.data ?? []) as Visit[]);
    setTasks((tasksRes.data ?? []) as Task[]);
    setNow(new Date());
    setLoading(false);
  }, [supabase, user, isManager]);

  useEffect(() => {
    // Carga inicial e atualização periódica: a fila anda sem recarregar a tela.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  // Primeiros passos: só o gestor vê, e só enquanto falta algum.
  useEffect(() => {
    if (!isManager) return;
    let cancelled = false;
    Promise.all([
      supabase.from("properties").select("id", { count: "exact", head: true }),
      supabase.from("profiles").select("user_id", { count: "exact", head: true }),
      supabase.from("lead_queues").select("id", { count: "exact", head: true }),
    ]).then(([properties, team, queues]) => {
      if (cancelled) return;
      setSetup({
        properties: properties.count ?? 0,
        team: team.count ?? 0,
        queues: queues.count ?? 0,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [supabase, isManager]);

  const mine = useMemo(
    () => pending.filter((a) => a.assigned_user_id === user?.id),
    [pending, user],
  );
  const others = useMemo(
    () => pending.filter((a) => a.assigned_user_id !== user?.id),
    [pending, user],
  );
  const todayVisits = useMemo(
    () => visits.filter((v) => startOfDay(new Date(v.scheduled_at)).getTime() === startOfDay(now).getTime()),
    [visits, now],
  );
  const tomorrowVisits = useMemo(
    () => visits.filter((v) => !todayVisits.includes(v)),
    [visits, todayVisits],
  );

  useEffect(() => {
    onSummary?.(
      loading ? null : { leads: mine.length, visits: todayVisits.length, tasks: tasks.length },
    );
  }, [onSummary, loading, mine.length, todayVisits.length, tasks.length]);

  async function act(
    key: string,
    action: () => PromiseLike<{ error: unknown; data?: unknown }>,
    ok: string,
  ) {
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

  async function completeTask(task: Task) {
    setTasks((prev) => prev.filter((item) => item.id !== task.id));
    const { error } = await supabase.from("tasks").update({ status: "done" }).eq("id", task.id);
    if (error) {
      toast.error(t("actionFailed"));
      load();
      return;
    }
    toast.success(t("taskDone"));
  }

  const timeFormat = useMemo(
    () => new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }),
    [locale],
  );
  const dayFormat = useMemo(
    () => new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit" }),
    [locale],
  );

  const sourceLabel = (source: string | null) =>
    source ? (tSource.has(source) ? tSource(source) : source) : null;

  const steps = setup
    ? [
        {
          // A conta nasce com o nome de quem a criou.
          key: "name",
          done: !!account?.name && account.name !== profile?.full_name,
          href: "/settings?tab=deals",
        },
        {
          key: "property",
          done: setup.properties > 0,
          href: "/properties",
        },
        {
          key: "team",
          done: setup.team > 1,
          href: "/settings?tab=members",
        },
        {
          key: "queue",
          done: setup.queues > 0,
          href: "/leads?tab=queues",
        },
      ]
    : [];
  const showSetup = isManager && steps.some((step) => !step.done);
  const nextStep = steps.find((step) => !step.done)?.key;

  function visitRow(visit: Visit) {
    return (
      <li key={visit.id}>
        <Link
          href="/visits"
          className="flex min-h-14 items-center gap-4 px-5 py-3 transition-colors duration-200 hover:bg-muted/50"
        >
          <span className="w-12 shrink-0 text-[1.0625rem] font-semibold tabular-nums tracking-[-0.01em] text-foreground">
            {timeFormat.format(new Date(visit.scheduled_at))}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium text-foreground">
              {visit.property
                ? `${visit.property.code} · ${visit.property.title ?? visit.property.neighborhood ?? ""}`
                : t("visitNoProperty")}
            </span>
            <span className="block truncate text-xs text-muted-foreground">
              {visit.contact?.name ?? t("visitNoContact")}
            </span>
          </span>
          {visit.status === "confirmed" ? (
            <StatusChip tone="ok">{t("visitConfirmed")}</StatusChip>
          ) : null}
        </Link>
      </li>
    );
  }

  return (
    <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1.55fr)_minmax(300px,1fr)]">
      <div className="grid min-w-0 gap-5">
        {showSetup ? (
          <Panel title={t("setupTitle")}>
            <p className="px-5 pb-2 text-sm text-muted-foreground">{t("setupLead")}</p>
            <ol className="divide-y divide-hairline">
              {steps.map((step) => (
                <li key={step.key} className="flex items-center gap-4 px-5 py-3.5">
                  <span
                    aria-hidden
                    className={cn(
                      "flex size-6 shrink-0 items-center justify-center rounded-full",
                      step.done
                        ? "bg-status-good text-white"
                        : "border border-input bg-card-2",
                    )}
                  >
                    {step.done ? <Check className="size-3.5" strokeWidth={3} /> : null}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span
                      className={cn(
                        "block text-sm font-medium",
                        step.done ? "text-muted-foreground" : "text-foreground",
                      )}
                    >
                      {t(`setup.${step.key}.title`)}
                    </span>
                    {!step.done ? (
                      <span className="block text-xs text-muted-foreground">
                        {t(`setup.${step.key}.hint`)}
                      </span>
                    ) : null}
                  </span>
                  {step.done ? (
                    <span className="sr-only">{t("setupDone")}</span>
                  ) : (
                    <Link
                      href={step.href}
                      className={buttonVariants({
                        size: "sm",
                        variant: step.key === nextStep ? "default" : "secondary",
                      })}
                    >
                      {t(`setup.${step.key}.action`)}
                    </Link>
                  )}
                </li>
              ))}
            </ol>
          </Panel>
        ) : null}

        <Panel
          title={t("leadsTitle")}
          count={mine.length}
          href="/leads"
          hrefLabel={t("seeAll")}
        >
          {loading ? (
            <RowsSkeleton />
          ) : mine.length === 0 ? (
            <EmptyState
              className="py-9"
              title={t("leadsEmptyTitle")}
              description={t("leadsEmptyHint")}
            />
          ) : (
            <ul className="divide-y divide-hairline">
              {mine.slice(0, ROWS).map((assignment) => {
                const state = waitingState(assignment, now);
                const urgent =
                  !state.notStarted && state.minutesLeft !== null && state.minutesLeft <= 5;
                const deal = assignment.deal;
                const meta = [codeUnlessInTitle(deal?.property?.code, deal?.title), sourceLabel(deal?.lead_source ?? null)]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <li
                    key={assignment.id}
                    className="flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center"
                  >
                    <div className="min-w-0 flex-1">
                      <Link
                        href={`/pipelines?deal=${assignment.deal_id}`}
                        className="block truncate text-sm font-semibold text-foreground hover:underline"
                      >
                        {deal?.title ?? t("dealRemoved")}
                      </Link>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                        {meta ? <span>{meta}</span> : null}
                        {state.notStarted ? (
                          <span>{t("clockNotStarted")}</span>
                        ) : (
                          <StatusChip tone={urgent ? "error" : "neutral"}>
                            {state.minutesLeft !== null
                              ? t("passesIn", { time: formatMinutes(state.minutesLeft) })
                              : t("waiting", { time: formatMinutes(state.waitedMinutes) })}
                          </StatusChip>
                        )}
                      </div>
                    </div>
                    {canAct ? (
                      <Button
                        size="sm"
                        className="max-sm:w-full"
                        disabled={busy === assignment.id}
                        onClick={() =>
                          act(
                            assignment.id,
                            () =>
                              supabase.rpc("crm_mark_lead_attended", {
                                p_deal_id: assignment.deal_id,
                              }),
                            t("attended"),
                          )
                        }
                      >
                        {t("attendBtn")}
                      </Button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>

        {!loading && pool.length > 0 ? (
          <Panel
            title={t("poolTitle")}
            count={pool.length}
            href="/leads"
            hrefLabel={t("seeAll")}
          >
            <p className="px-5 pb-2 text-sm text-muted-foreground">{t("poolHint")}</p>
            <ul className="divide-y divide-hairline">
              {pool.slice(0, ROWS).map((deal) => {
                const waited = Math.max(
                  0,
                  Math.floor((now.getTime() - new Date(deal.pool_at).getTime()) / 60_000),
                );
                const meta = [
                  codeUnlessInTitle(deal.property?.code, deal.title),
                  deal.property?.neighborhood,
                  sourceLabel(deal.lead_source),
                ]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <li
                    key={deal.id}
                    className="flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center"
                  >
                    <div className="min-w-0 flex-1">
                      <Link
                        href={`/pipelines?deal=${deal.id}`}
                        className="block truncate text-sm font-semibold text-foreground hover:underline"
                      >
                        {deal.title}
                      </Link>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
                        {meta ? <span>{meta}</span> : null}
                        <span className="tabular-nums">
                          {t("inPoolFor", { time: formatMinutes(waited) })}
                        </span>
                      </p>
                    </div>
                    {canAct ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        className="max-sm:w-full"
                        disabled={busy === deal.id}
                        onClick={() =>
                          act(
                            deal.id,
                            () => supabase.rpc("crm_claim_pool_lead", { p_deal_id: deal.id }),
                            t("claimed"),
                          )
                        }
                      >
                        {t("claimBtn")}
                      </Button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </Panel>
        ) : null}

        {isManager && !loading && others.length > 0 ? (
          <Link
            href="/leads"
            className="glass flex min-h-14 items-center gap-3 rounded-3xl px-5 py-4 text-sm text-foreground transition-colors duration-200 hover:bg-card-2"
          >
            <span className="min-w-0 flex-1">
              {t("teamWaiting", {
                count: others.length,
                time: formatMinutes(waitingState(others[0], now).waitedMinutes),
              })}
            </span>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.8} />
          </Link>
        ) : null}
      </div>

      <div className="grid min-w-0 gap-5">
        <Panel
          title={t("visitsTitle")}
          count={todayVisits.length}
          href="/visits"
          hrefLabel={t("agenda")}
        >
          {loading ? (
            <RowsSkeleton rows={2} />
          ) : visits.length === 0 ? (
            <div className="flex flex-col items-start gap-3 px-5 pb-5 pt-1">
              <p className="text-sm text-muted-foreground">{t("visitsEmptyTitle")}</p>
              <Link href="/visits" className={buttonVariants({ size: "sm", variant: "secondary" })}>
                {t("scheduleVisit")}
              </Link>
            </div>
          ) : (
            <>
              {todayVisits.length > 0 ? (
                <ul className="divide-y divide-hairline">{todayVisits.map(visitRow)}</ul>
              ) : (
                <p className="px-5 pb-3 pt-1 text-sm text-muted-foreground">
                  {t("visitsNoneToday")}
                </p>
              )}
              {tomorrowVisits.length > 0 ? (
                <>
                  <h3 className="border-t border-hairline px-5 pb-1 pt-3 text-xs font-medium text-muted-foreground">
                    {t("tomorrow")}
                  </h3>
                  <ul className="divide-y divide-hairline">{tomorrowVisits.map(visitRow)}</ul>
                </>
              ) : null}
            </>
          )}
        </Panel>

        <Panel
          title={t("tasksTitle")}
          count={tasks.length}
          href="/tasks"
          hrefLabel={t("seeAll")}
        >
          {loading ? (
            <RowsSkeleton rows={2} />
          ) : tasks.length === 0 ? (
            <p className="px-5 pb-5 pt-1 text-sm text-muted-foreground">{t("tasksEmptyHint")}</p>
          ) : (
            <ul className="divide-y divide-hairline">
              {tasks.slice(0, ROWS + 1).map((task) => {
                const overdue = taskDueState(task.due_at, now) === "overdue";
                const about = task.deal?.title ?? task.contact?.name ?? task.property?.code ?? null;
                return (
                  <li key={task.id} className="flex items-center gap-1 py-1 pl-2 pr-5">
                    <button
                      type="button"
                      onClick={() => completeTask(task)}
                      disabled={!canAct}
                      aria-label={t("completeTask", { title: task.title })}
                      className="group flex size-11 shrink-0 items-center justify-center rounded-full disabled:opacity-50"
                    >
                      <span className="flex size-[22px] items-center justify-center rounded-full border border-input bg-card-2 text-transparent transition-colors duration-200 group-hover:border-status-good group-hover:text-status-good">
                        <Check className="size-3.5" strokeWidth={3} />
                      </span>
                    </button>
                    <div className="min-w-0 flex-1 py-2">
                      <p className="truncate text-sm font-medium text-foreground">{task.title}</p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
                        {overdue && task.due_at ? (
                          <StatusChip tone="error">
                            {t("taskOverdue", { date: dayFormat.format(new Date(task.due_at)) })}
                          </StatusChip>
                        ) : task.due_at ? (
                          <span className="tabular-nums">
                            {t("taskToday", { time: timeFormat.format(new Date(task.due_at)) })}
                          </span>
                        ) : null}
                        {about ? <span className="truncate">{about}</span> : null}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}
