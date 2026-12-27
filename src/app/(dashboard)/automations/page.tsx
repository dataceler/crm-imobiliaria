"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import {
  ChevronRight,
  Copy,
  FileText,
  Loader2,
  MoreVertical,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react"

import { createClient } from "@/lib/supabase/client"
import { useAuth } from "@/hooks/use-auth"
import { useCan } from "@/hooks/use-can"
import { useTranslations } from "next-intl"
import type { Automation } from "@/types"
import { PageHeader } from "@/components/layout/page-header"
import { EmptyState } from "@/components/shared/empty-state"
import { Button } from "@/components/ui/button"
import { GatedButton } from "@/components/ui/gated-button"
import { Switch } from "@/components/ui/switch"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { AUTOMATION_TEMPLATES, type TemplateSlug } from "@/lib/automations/templates"
import { formatRelative, isKnownTrigger } from "@/lib/automations/trigger-meta"

const TEMPLATE_ORDER: TemplateSlug[] = [
  "welcome_message",
  "out_of_office",
  "lead_qualifier",
  "follow_up_reminder",
]

export default function AutomationsPage() {
  const router = useRouter()
  const canCreate = useCan("edit-settings")
  const { profileLoading } = useAuth()
  const t = useTranslations("Automations.list")
  const tGate = useTranslations("GatedButton")
  const [automations, setAutomations] = useState<Automation[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pendingDelete, setPendingDelete] = useState<Automation | null>(null)
  const [deleting, setDeleting] = useState(false)

  async function load() {
    try {
      const supabase = createClient()
      const { data, error: fetchErr } = await supabase
        .from("automations")
        .select("*")
        .order("created_at", { ascending: false })
      if (fetchErr) throw fetchErr
      setAutomations((data ?? []) as Automation[])
    } catch {
      setError(t("loadFailed"))
    }
  }

  useEffect(() => {
    load()
  }, [])

  async function toggleActive(a: Automation, next: boolean) {
    // Optimistic flip so the switch feels instant.
    setAutomations((prev) =>
      prev?.map((x) => (x.id === a.id ? { ...x, is_active: next } : x)) ?? prev,
    )
    const res = await fetch(`/api/automations/${a.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ is_active: next }),
    })
    if (!res.ok) {
      // Roll back on error.
      setAutomations((prev) =>
        prev?.map((x) => (x.id === a.id ? { ...x, is_active: !next } : x)) ?? prev,
      )
      const body = await res.json().catch(() => ({}))
      toast.error(body?.error ?? t("toasts.updateError"))
      return
    }
    toast.success(next ? t("toasts.activated") : t("toasts.paused"))
  }

  async function duplicate(a: Automation) {
    const res = await fetch(`/api/automations/${a.id}/duplicate`, { method: "POST" })
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      toast.error(body?.error ?? t("toasts.duplicateError"))
      return
    }
    toast.success(t("toasts.duplicated"))
    load()
  }

  async function confirmDelete() {
    if (!pendingDelete) return
    setDeleting(true)
    const res = await fetch(`/api/automations/${pendingDelete.id}`, { method: "DELETE" })
    setDeleting(false)
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      toast.error(body?.error ?? t("toasts.deleteError"))
      return
    }
    toast.success(t("toasts.deleted"))
    setPendingDelete(null)
    load()
  }

  async function startFromTemplate(slug: TemplateSlug) {
    router.push(`/automations/new?template=${slug}`)
  }

  const header = (
    <PageHeader
      title={t("title")}
      description={t("subtitle")}
      actions={
        <GatedButton
          canAct={canCreate}
          gateReason={tGate("reasons.createAutomations")}
          onClick={() => router.push("/automations/new")}
          className="max-sm:w-full"
        >
          <Plus strokeWidth={1.8} />
          {t("create")}
        </GatedButton>
      }
    />
  )

  // Chegou pelo endereço: o menu não mostra este item para quem não administra.
  if (!profileLoading && !canCreate) {
    return (
      <>
        <PageHeader title={t("title")} description={t("subtitle")} />
        <section className="glass rounded-3xl">
          <EmptyState title={t("managersOnlyTitle")} description={t("managersOnlyDesc")} />
        </section>
      </>
    )
  }

  if (error) {
    return (
      <>
        {header}
        <section className="glass rounded-3xl">
          <EmptyState
            title={t("loadFailed")}
            description={t("loadFailedHint")}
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

  if (automations === null) {
    return (
      <>
        {header}
        <section className="glass space-y-2 rounded-3xl p-5" aria-hidden>
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-14 animate-pulse rounded-2xl bg-muted" />
          ))}
        </section>
      </>
    )
  }

  const showTemplates = automations.length < 3

  return (
    <div className="space-y-6">
      {header}

      <section className="glass overflow-hidden rounded-3xl">
        {automations.length === 0 ? (
          <EmptyState title={t("emptyTitle")} description={t("emptyDesc")} />
        ) : (
          <ul className="divide-y divide-hairline">
            {automations.map((a) => (
              <AutomationRow
                key={a.id}
                automation={a}
                onToggle={(next) => toggleActive(a, next)}
                onEdit={() => router.push(`/automations/${a.id}/edit`)}
                onDuplicate={() => duplicate(a)}
                onLogs={() => router.push(`/automations/${a.id}/logs`)}
                onDelete={() => setPendingDelete(a)}
                t={t}
              />
            ))}
          </ul>
        )}
      </section>

      {showTemplates && (
        <section className="glass overflow-hidden rounded-3xl">
          <h2 className="px-5 pb-2 pt-4 text-[1.0625rem] font-semibold tracking-[-0.012em] text-foreground">
            {t("templatesTitle")}
          </h2>
          <ul className="divide-y divide-hairline">
            {TEMPLATE_ORDER.map((slug) => {
              const template = AUTOMATION_TEMPLATES[slug]
              return (
                <li key={slug}>
                  <button
                    type="button"
                    onClick={() => startFromTemplate(slug)}
                    className="flex min-h-14 w-full items-center gap-4 px-5 py-3.5 text-left transition-colors duration-200 hover:bg-muted/50 focus-visible:-outline-offset-2"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-foreground">
                        {template.name}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {template.description}
                      </span>
                    </span>
                    <ChevronRight
                      className="size-4 shrink-0 text-muted-foreground"
                      strokeWidth={1.8}
                    />
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      <Dialog open={!!pendingDelete} onOpenChange={(v) => !v && setPendingDelete(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("deleteTitle")}</DialogTitle>
            <DialogDescription>
              {t("deleteDesc", { name: pendingDelete?.name ?? "" })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="ghost"
              onClick={() => setPendingDelete(null)}
              disabled={deleting}
            >
              {t("cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={confirmDelete}
              disabled={deleting}
            >
              {deleting ? <Loader2 className="animate-spin" /> : <Trash2 strokeWidth={1.8} />}
              {t("delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function AutomationRow({
  automation,
  onToggle,
  onEdit,
  onDuplicate,
  onLogs,
  onDelete,
  t,
}: {
  automation: Automation
  onToggle: (next: boolean) => void
  onEdit: () => void
  onDuplicate: () => void
  onLogs: () => void
  onDelete: () => void
  t: ReturnType<typeof useTranslations>
}) {
  const tTriggers = useTranslations("Automations.builder.triggers")
  const tRelative = useTranslations("Automations.relative")
  const triggerLabel = isKnownTrigger(automation.trigger_type)
    ? tTriggers(`${automation.trigger_type}.label`)
    : automation.trigger_type
  const history = automation.last_executed_at
    ? [
        t("lastRun", { time: formatRelative(automation.last_executed_at, tRelative) }),
        automation.execution_count === 1
          ? t("runs", { count: automation.execution_count })
          : t("runsPlural", { count: automation.execution_count }),
      ].join(" · ")
    : t("neverRan")
  return (
    <li className="flex items-center gap-1 pr-3">
      <button
        type="button"
        onClick={onEdit}
        className="grid min-h-14 min-w-0 flex-1 gap-x-6 gap-y-0.5 px-5 py-3.5 text-left transition-colors duration-200 hover:bg-muted/50 focus-visible:-outline-offset-2 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)] md:items-center"
      >
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold text-foreground">
            {automation.name}
          </span>
          {automation.description && (
            <span className="block truncate text-xs text-muted-foreground">
              {automation.description}
            </span>
          )}
        </span>
        <span className="truncate text-xs text-foreground md:text-sm">{triggerLabel}</span>
        <span className="truncate text-xs tabular-nums text-muted-foreground">{history}</span>
      </button>

      <div className="flex shrink-0 items-center gap-1">
        <span className="flex min-h-11 items-center px-1.5">
          <Switch
            checked={automation.is_active}
            onCheckedChange={(v) => onToggle(!!v)}
            aria-label={`${automation.is_active ? t("deactivate") : t("activate")}: ${automation.name}`}
          />
        </span>

        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label={t("openMenu")}
            className="inline-flex size-11 items-center justify-center rounded-full text-muted-foreground transition-colors duration-200 hover:bg-muted hover:text-foreground data-[popup-open]:bg-muted"
          >
            <MoreVertical className="size-[18px]" strokeWidth={1.8} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto min-w-52">
            <DropdownMenuItem onClick={onEdit}>
              <Pencil strokeWidth={1.8} />
              {t("edit")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onDuplicate}>
              <Copy strokeWidth={1.8} />
              {t("duplicate")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onLogs}>
              <FileText strokeWidth={1.8} />
              {t("viewLogs")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={onDelete}>
              <Trash2 strokeWidth={1.8} />
              {t("delete")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  )
}
