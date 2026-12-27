"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Field, LeadPanel, PanelSkeleton } from "@/components/leads/lead-ui";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusChip, type StatusTone } from "@/components/ui/status-chip";
import { useCan } from "@/hooks/use-can";
import { KNOWN_LEAD_SOURCES } from "@/lib/leads/sources";
import { createClient } from "@/lib/supabase/client";

interface LeadSourceRow {
  id: string;
  name: string;
  kind: "webhook" | "email";
  default_source: string | null;
  token_prefix: string;
  is_active: boolean;
  received_count: number;
  last_received_at: string | null;
}

interface IntakeLogRow {
  id: string;
  source_id: string | null;
  received_at: string;
  status: "created" | "duplicate" | "rejected";
  reason: string | null;
  lead_source: string | null;
  property_code: string | null;
}

const STATUS_TONE: Record<IntakeLogRow["status"], StatusTone> = {
  created: "ok",
  duplicate: "neutral",
  rejected: "error",
};

/** Endereços por onde portais, sites e e-mails mandam lead para a conta. */
export function LeadSourcesPanel() {
  const t = useTranslations("Leads.sourcesPanel");
  const tSource = useTranslations("Leads.sources");
  const supabase = useMemo(() => createClient(), []);
  const canEdit = useCan("edit-settings");

  const [sources, setSources] = useState<LeadSourceRow[]>([]);
  const [log, setLog] = useState<IntakeLogRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"webhook" | "email">("webhook");
  const [defaultSource, setDefaultSource] = useState("site");
  const [saving, setSaving] = useState(false);
  // O endereço completo só existe aqui, logo depois de criar ou trocar.
  const [revealed, setRevealed] = useState<{ id: string; url: string } | null>(null);

  const load = useCallback(async () => {
    const [sourcesRes, logRes] = await Promise.all([
      supabase
        .from("lead_sources")
        .select("id, name, kind, default_source, token_prefix, is_active, received_count, last_received_at")
        .order("created_at"),
      supabase
        .from("lead_intake_log")
        .select("id, source_id, received_at, status, reason, lead_source, property_code")
        .order("received_at", { ascending: false })
        .limit(30),
    ]);
    setSources((sourcesRes.data ?? []) as LeadSourceRow[]);
    setLog((logRes.data ?? []) as IntakeLogRow[]);
    setLoading(false);
  }, [supabase]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const dateFormat = useMemo(
    () =>
      new Intl.DateTimeFormat("pt-BR", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      }),
    [],
  );

  function urlFor(token: string): string {
    return `${window.location.origin}/api/leads/in/${token}`;
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      toast.error(t("toastNameRequired"));
      return;
    }
    setSaving(true);
    const response = await fetch("/api/leads/sources", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, kind, default_source: defaultSource }),
    });
    const body = (await response.json().catch(() => null)) as { id?: string; token?: string } | null;
    setSaving(false);
    if (!response.ok || !body?.id || !body.token) {
      toast.error(t("toastFailed"));
      return;
    }
    setName("");
    setRevealed({ id: body.id, url: urlFor(body.token) });
    load();
  }

  async function rotate(source: LeadSourceRow) {
    if (!window.confirm(t("rotateConfirm", { name: source.name }))) return;
    const response = await fetch(`/api/leads/sources/${source.id}/token`, { method: "POST" });
    const body = (await response.json().catch(() => null)) as { token?: string } | null;
    if (!response.ok || !body?.token) {
      toast.error(t("toastFailed"));
      return;
    }
    setRevealed({ id: source.id, url: urlFor(body.token) });
    load();
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(t("copied"));
    } catch {
      toast.error(t("copyFailed"));
    }
  }

  if (!canEdit) {
    return (
      <section className="glass max-w-3xl rounded-3xl p-5">
        <p className="text-sm text-muted-foreground">{t("adminOnly")}</p>
      </section>
    );
  }
  if (loading) return <PanelSkeleton />;

  const isLocalhost =
    typeof window !== "undefined" && /^(localhost|127\.|\[::1\])/.test(window.location.hostname);
  const sourceName = (id: string | null) =>
    sources.find((s) => s.id === id)?.name ?? t("sourceRemoved");
  const sourceLabel = (value: string) => (tSource.has(value) ? tSource(value) : value);

  return (
    <div className="max-w-3xl space-y-6">
      <p className="text-sm text-muted-foreground">{t("intro")}</p>

      {isLocalhost && (
        <p
          role="note"
          className="rounded-2xl bg-status-warning/10 px-5 py-4 text-sm text-foreground"
        >
          {t("localhostWarning")}
        </p>
      )}

      {sources.length === 0 ? (
        <section className="glass rounded-3xl">
          <EmptyState title={t("empty")} description={t("emptyHint")} />
        </section>
      ) : (
        <LeadPanel title={t("listTitle")}>
          <ul className="divide-y divide-hairline">
            {sources.map((source) => (
              <li key={source.id} className="space-y-3 px-5 py-4">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="text-sm font-medium text-foreground">{source.name}</span>
                      <StatusChip tone={source.is_active ? "ok" : "neutral"}>
                        {source.is_active ? t("activeBadge") : t("inactiveBadge")}
                      </StatusChip>
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {[
                        t(`kind.${source.kind}`),
                        source.default_source
                          ? t("defaultSource", { source: sourceLabel(source.default_source) })
                          : null,
                        t("received", { count: source.received_count }),
                        source.last_received_at
                          ? t("lastReceived", {
                              when: dateFormat.format(new Date(source.last_received_at)),
                            })
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>
                  <div className="-ml-3 flex shrink-0 flex-wrap items-center gap-1 sm:-mr-2 sm:ml-0">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={async () => {
                        await supabase
                          .from("lead_sources")
                          .update({ is_active: !source.is_active })
                          .eq("id", source.id);
                        load();
                      }}
                      className="text-muted-foreground"
                    >
                      {source.is_active ? t("deactivate") : t("activate")}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => rotate(source)}
                      className="text-muted-foreground"
                    >
                      {t("rotate")}
                    </Button>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={t("delete")}
                      title={t("delete")}
                      onClick={async () => {
                        if (!window.confirm(t("deleteConfirm", { name: source.name }))) return;
                        await supabase.from("lead_sources").delete().eq("id", source.id);
                        if (revealed?.id === source.id) setRevealed(null);
                        load();
                      }}
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 strokeWidth={1.8} />
                    </Button>
                  </div>
                </div>

                {revealed?.id === source.id ? (
                  <div className="grid gap-3 rounded-2xl bg-card-2 p-4">
                    <p className="text-sm font-medium text-foreground">{t("revealTitle")}</p>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <Input
                        readOnly
                        value={revealed.url}
                        aria-label={t("addressLabel")}
                        onFocus={(e) => e.currentTarget.select()}
                        className="font-mono"
                      />
                      <Button onClick={() => copy(revealed.url)}>{t("copy")}</Button>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {t(source.kind === "email" ? "revealHintEmail" : "revealHintWebhook")}
                    </p>
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    <span className="break-all font-mono text-foreground">
                      …/api/leads/in/{source.token_prefix}…
                    </span>
                    <span className="mt-0.5 block">{t("hiddenHint")}</span>
                  </p>
                )}
              </li>
            ))}
          </ul>
        </LeadPanel>
      )}

      <LeadPanel title={t("newTitle")}>
        <form onSubmit={handleCreate} className="grid gap-4 px-5 pb-5">
          <Field label={t("name")} htmlFor="source-name">
            <Input
              id="source-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("namePlaceholder")}
              maxLength={80}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("kindLabel")} htmlFor="source-kind">
              <select
                id="source-kind"
                value={kind}
                onChange={(e) => setKind(e.target.value as "webhook" | "email")}
                className="field field-select w-full"
              >
                <option value="webhook">{t("kind.webhook")}</option>
                <option value="email">{t("kind.email")}</option>
              </select>
            </Field>
            <Field label={t("defaultSourceLabel")} htmlFor="source-default">
              <select
                id="source-default"
                value={defaultSource}
                onChange={(e) => setDefaultSource(e.target.value)}
                className="field field-select w-full"
              >
                {KNOWN_LEAD_SOURCES.filter((s) => s !== "manual" && s !== "whatsapp").map(
                  (value) => (
                    <option key={value} value={value}>
                      {tSource(value)}
                    </option>
                  ),
                )}
              </select>
            </Field>
          </div>
          <Button type="submit" className="sm:justify-self-end" disabled={saving}>
            {t("create")}
          </Button>
        </form>
      </LeadPanel>

      {log.length > 0 && (
        <LeadPanel title={t("logTitle")}>
          <ul className="divide-y divide-hairline">
            {log.map((row) => (
              <li
                key={row.id}
                className="flex flex-col gap-1 px-5 py-3 sm:min-h-14 sm:flex-row sm:items-center sm:gap-4"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-foreground">{sourceName(row.source_id)}</p>
                  <p className="text-xs tabular-nums text-muted-foreground">
                    {[
                      dateFormat.format(new Date(row.received_at)),
                      row.property_code,
                      row.reason
                        ? t.has(`reason.${row.reason}`)
                          ? t(`reason.${row.reason}`)
                          : row.reason
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
                <StatusChip tone={STATUS_TONE[row.status]}>{t(`status.${row.status}`)}</StatusChip>
              </li>
            ))}
          </ul>
        </LeadPanel>
      )}
    </div>
  );
}
