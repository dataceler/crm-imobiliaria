"use client"

import { use, useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { ArrowLeft, ChevronRight } from "lucide-react"
import { useTranslations } from "next-intl"

import { createClient } from "@/lib/supabase/client"
import type {
  Automation,
  AutomationLog,
  AutomationLogStepResult,
} from "@/types"
import { PageHeader } from "@/components/layout/page-header"
import { EmptyState } from "@/components/shared/empty-state"
import { Button } from "@/components/ui/button"
import { StatusChip, type StatusTone } from "@/components/ui/status-chip"
import { cn } from "@/lib/utils"
import { formatRelative, isKnownTrigger } from "@/lib/automations/trigger-meta"

const LOG_TONE: Record<AutomationLog["status"], StatusTone> = {
  success: "ok",
  partial: "warn",
  failed: "error",
}

const STEP_TONE: Record<AutomationLogStepResult["status"], StatusTone> = {
  success: "ok",
  skipped: "neutral",
  failed: "error",
}

export default function AutomationLogsPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = use(params)
  const router = useRouter()
  const t = useTranslations("Automations.logs")
  const tRelative = useTranslations("Automations.relative")
  const tTriggers = useTranslations("Automations.builder.triggers")

  const [automation, setAutomation] = useState<Automation | null>(null)
  const [logs, setLogs] = useState<AutomationLog[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [openLogId, setOpenLogId] = useState<string | null>(null)

  useEffect(() => {
    async function load() {
      try {
        const supabase = createClient()
        const [autRes, logRes] = await Promise.all([
          supabase
            .from("automations")
            .select("*")
            .eq("id", id)
            .maybeSingle(),
          supabase
            .from("automation_logs")
            .select("*, contact:contacts(id, name, phone)")
            .eq("automation_id", id)
            .order("created_at", { ascending: false })
            .limit(100),
        ])
        if (autRes.error) throw autRes.error
        if (logRes.error) throw logRes.error
        setAutomation(autRes.data as Automation | null)
        setLogs((logRes.data ?? []) as AutomationLog[])
      } catch {
        setError(t("loadError"))
      }
    }
    load()
  }, [id])

  const back = (
    <Button
      variant="ghost"
      size="sm"
      onClick={() => router.push("/automations")}
      className="-ml-3 mb-2 text-muted-foreground"
    >
      <ArrowLeft strokeWidth={1.8} />
      {t("back")}
    </Button>
  )

  if (error) {
    return (
      <>
        {back}
        <section className="glass rounded-3xl">
          <EmptyState
            title={t("loadError")}
            description={t("loadErrorHint")}
            action={
              <Button variant="secondary" onClick={() => window.location.reload()}>
                {t("retry")}
              </Button>
            }
          />
        </section>
      </>
    )
  }

  if (!automation || logs === null) {
    return (
      <>
        {back}
        <div className="space-y-6" aria-hidden>
          <div className="h-9 w-64 max-w-full animate-pulse rounded-2xl bg-muted" />
          <section className="glass space-y-2 rounded-3xl p-5">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-14 animate-pulse rounded-2xl bg-muted" />
            ))}
          </section>
        </div>
      </>
    )
  }

  return (
    <>
      {back}
      <PageHeader title={automation.name} description={t("title")} />

      <section className="glass overflow-hidden rounded-3xl">
        {logs.length === 0 ? (
          <EmptyState title={t("emptyTitle")} description={t("emptyDesc")} />
        ) : (
          <ul className="divide-y divide-hairline">
            {logs.map((log) => {
              const isOpen = openLogId === log.id
              const stepCount = log.steps_executed?.length ?? 0
              return (
                <li key={log.id}>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setOpenLogId(isOpen ? null : log.id)}
                    className="flex min-h-14 w-full items-center gap-4 px-5 py-3.5 text-left transition-colors duration-200 hover:bg-muted/50 focus-visible:-outline-offset-2"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-foreground">
                        {log.contact?.name ?? log.contact?.phone ?? t("unknownContact")}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {isKnownTrigger(log.trigger_event)
                          ? tTriggers(`${log.trigger_event}.label`)
                          : log.trigger_event}
                        {" · "}
                        {stepCount === 1
                          ? t("step", { count: 1 })
                          : t("stepPlural", { count: stepCount })}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-0.5 sm:flex-row-reverse sm:items-center sm:gap-5">
                      <span className="text-xs tabular-nums text-muted-foreground">
                        {formatRelative(log.created_at, tRelative)}
                      </span>
                      <StatusChip tone={LOG_TONE[log.status] ?? "neutral"}>
                        {t(`status.${log.status}`)}
                      </StatusChip>
                    </span>
                    <ChevronRight
                      className={cn(
                        "size-4 shrink-0 text-muted-foreground transition-transform duration-200",
                        isOpen && "rotate-90",
                      )}
                      strokeWidth={1.8}
                    />
                  </button>
                  {isOpen && (
                    <div className="space-y-3 px-5 pb-4">
                      {log.error_message && (
                        <p className="rounded-2xl bg-destructive/10 px-4 py-3 text-sm break-words text-destructive">
                          {log.error_message}
                        </p>
                      )}
                      {stepCount === 0 ? (
                        <p className="text-xs text-muted-foreground">{t("noSteps")}</p>
                      ) : (
                        <ol className="divide-y divide-hairline rounded-2xl bg-card-2 px-4">
                          {log.steps_executed.map((r, i) => (
                            <StepRow key={i} result={r} />
                          ))}
                        </ol>
                      )}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </>
  )
}

function StepRow({ result }: { result: AutomationLogStepResult }) {
  const t = useTranslations("Automations.logs")
  const tBuilder = useTranslations("Automations.builder")
  const name = tBuilder.has(`steps.${result.step_type}`)
    ? tBuilder(`steps.${result.step_type}`)
    : result.step_type
  // Para onde a condição foi: é o único detalhe técnico que vira frase.
  const branch = /^branch=(yes|no)$/.exec(result.detail ?? "")?.[1]
  const detail = branch
    ? t("branchTaken", { branch: tBuilder(`branches.${branch}`) })
    : result.detail
  return (
    <li className="flex items-start justify-between gap-4 py-2.5">
      <span className="min-w-0">
        <span className="block text-sm text-foreground">{name}</span>
        {detail && (
          <span className="block text-xs break-words text-muted-foreground">{detail}</span>
        )}
      </span>
      <StatusChip tone={STEP_TONE[result.status] ?? "neutral"} className="mt-0.5 shrink-0">
        {t(`stepStatus.${result.status}`)}
      </StatusChip>
    </li>
  )
}
