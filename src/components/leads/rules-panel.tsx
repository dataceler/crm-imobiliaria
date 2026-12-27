"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Field, LeadPanel, PanelSkeleton } from "@/components/leads/lead-ui";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusChip } from "@/components/ui/status-chip";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { formatCurrency } from "@/lib/currency";
import { KNOWN_LEAD_SOURCES } from "@/lib/leads/sources";
import { parseDecimal } from "@/lib/properties/format";
import { createClient } from "@/lib/supabase/client";
import { memberName } from "@/lib/team";
import { cn } from "@/lib/utils";
import type { LeadQueue, LeadRule, Profile } from "@/types";

interface RulesPanelProps {
  profiles: Profile[];
}

/** "Asa Sul, Asa Norte" → ["Asa Sul", "Asa Norte"]; vazio → null. */
function splitList(value: string): string[] | null {
  const items = value
    .split(/[,;\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
  return items.length > 0 ? items : null;
}

const EMPTY_FORM = {
  name: "",
  source: "",
  listingType: "",
  neighborhoods: "",
  cities: "",
  minPrice: "",
  maxPrice: "",
  targetType: "queue" as LeadRule["target_type"],
  targetId: "",
};

export function RulesPanel({ profiles }: RulesPanelProps) {
  const t = useTranslations("Leads.rules");
  const tSource = useTranslations("Leads.sources");
  const supabase = useMemo(() => createClient(), []);
  const { accountId, defaultCurrency } = useAuth();
  const canEdit = useCan("edit-settings");

  const [rules, setRules] = useState<LeadRule[]>([]);
  const [queues, setQueues] = useState<LeadQueue[]>([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formOpen, setFormOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const [rulesRes, queuesRes] = await Promise.all([
      supabase.from("lead_rules").select("*").order("position").order("created_at"),
      supabase.from("lead_queues").select("*").order("position"),
    ]);
    if (rulesRes.error) toast.error(t("loadFailed"));
    setRules((rulesRes.data ?? []) as LeadRule[]);
    setQueues((queuesRes.data ?? []) as LeadQueue[]);
    setLoading(false);
  }, [supabase, t]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const eligible = profiles.filter((p) => p.account_role !== "viewer");

  function conditionsOf(rule: LeadRule): string {
    const parts: string[] = [];
    if (rule.source) {
      parts.push(
        t("condSource", {
          value: tSource.has(rule.source) ? tSource(rule.source) : rule.source,
        }),
      );
    }
    if (rule.listing_type) parts.push(t(`listing.${rule.listing_type}`));
    if (rule.neighborhoods?.length) parts.push(rule.neighborhoods.join(", "));
    if (rule.cities?.length) parts.push(rule.cities.join(", "));
    if (rule.min_price != null) {
      parts.push(t("condMin", { value: formatCurrency(Number(rule.min_price), defaultCurrency) }));
    }
    if (rule.max_price != null) {
      parts.push(t("condMax", { value: formatCurrency(Number(rule.max_price), defaultCurrency) }));
    }
    return parts.length > 0 ? parts.join(" · ") : t("condAny");
  }

  function targetOf(rule: LeadRule): string {
    if (rule.target_type === "listing_agent") return t("targetListingAgent");
    if (rule.target_type === "queue") {
      const queue = queues.find((q) => q.id === rule.target_queue_id);
      return t("targetQueueNamed", { name: queue?.name ?? "?" });
    }
    const profile = profiles.find((p) => p.user_id === rule.target_user_id);
    return t("targetUserNamed", { name: profile ? memberName(profile) : "?" });
  }

  async function swap(index: number, delta: number) {
    const other = index + delta;
    if (other < 0 || other >= rules.length) return;
    const reordered = [...rules];
    [reordered[index], reordered[other]] = [reordered[other], reordered[index]];
    await Promise.all(
      reordered.map((rule, position) =>
        supabase.from("lead_rules").update({ position }).eq("id", rule.id),
      ),
    );
    load();
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!accountId) return;
    if (!form.name.trim()) {
      toast.error(t("toastNameRequired"));
      return;
    }
    if (form.targetType !== "listing_agent" && !form.targetId) {
      toast.error(t("toastTargetRequired"));
      return;
    }
    const minPrice = parseDecimal(form.minPrice);
    const maxPrice = parseDecimal(form.maxPrice);
    if ((form.minPrice.trim() && minPrice == null) || (form.maxPrice.trim() && maxPrice == null)) {
      toast.error(t("toastInvalidPrice"));
      return;
    }

    setSaving(true);
    const { error } = await supabase.from("lead_rules").insert({
      account_id: accountId,
      name: form.name.trim(),
      position: rules.length ? Math.max(...rules.map((r) => r.position)) + 1 : 0,
      source: form.source || null,
      listing_type: form.listingType || null,
      neighborhoods: splitList(form.neighborhoods),
      cities: splitList(form.cities),
      min_price: minPrice,
      max_price: maxPrice,
      target_type: form.targetType,
      target_queue_id: form.targetType === "queue" ? form.targetId : null,
      target_user_id: form.targetType === "user" ? form.targetId : null,
    });
    setSaving(false);
    if (error) {
      toast.error(t("saveFailed"));
      return;
    }
    setForm(EMPTY_FORM);
    setFormOpen(false);
    load();
  }

  if (loading) return <PanelSkeleton />;

  const newRuleButton =
    canEdit && !formOpen ? (
      <Button size={rules.length > 0 ? "sm" : "default"} onClick={() => setFormOpen(true)}>
        {t("newBtn")}
      </Button>
    ) : null;

  return (
    <div className="max-w-3xl space-y-6">
      <p className="text-sm text-muted-foreground">{t("intro")}</p>

      {rules.length === 0 ? (
        formOpen ? null : (
          <section className="glass rounded-3xl">
            <EmptyState title={t("empty")} description={t("emptyHint")} action={newRuleButton} />
          </section>
        )
      ) : (
        <LeadPanel title={t("listTitle")} action={newRuleButton}>
          <ol className="divide-y divide-hairline">
            {rules.map((rule, index) => (
              <li
                key={rule.id}
                className="flex flex-col gap-2 px-5 py-3.5 sm:flex-row sm:items-center sm:gap-4"
              >
                <div className="flex min-w-0 flex-1 gap-3">
                  <span className="w-4 shrink-0 text-xs leading-5 tabular-nums text-muted-foreground">
                    {index + 1}
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span
                        className={cn(
                          "text-sm font-medium",
                          rule.is_active ? "text-foreground" : "text-muted-foreground",
                        )}
                      >
                        {rule.name}
                      </span>
                      {!rule.is_active ? <StatusChip>{t("inactiveBadge")}</StatusChip> : null}
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">{conditionsOf(rule)}</p>
                    <p
                      className={cn(
                        "mt-0.5 text-xs",
                        rule.is_active ? "text-foreground" : "text-muted-foreground",
                      )}
                    >
                      {t("goesTo", { target: targetOf(rule) })}
                    </p>
                  </div>
                </div>
                {canEdit && (
                  <div className="flex shrink-0 items-center gap-1 max-sm:ml-4 sm:-mr-2">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={async () => {
                        await supabase
                          .from("lead_rules")
                          .update({ is_active: !rule.is_active })
                          .eq("id", rule.id);
                        load();
                      }}
                      className="text-muted-foreground"
                    >
                      {rule.is_active ? t("deactivate") : t("activate")}
                    </Button>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      disabled={index === 0}
                      aria-label={t("moveUp")}
                      title={t("moveUp")}
                      onClick={() => swap(index, -1)}
                      className="text-muted-foreground"
                    >
                      <ArrowUp strokeWidth={1.8} />
                    </Button>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      disabled={index === rules.length - 1}
                      aria-label={t("moveDown")}
                      title={t("moveDown")}
                      onClick={() => swap(index, 1)}
                      className="text-muted-foreground"
                    >
                      <ArrowDown strokeWidth={1.8} />
                    </Button>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={t("delete")}
                      title={t("delete")}
                      onClick={async () => {
                        if (!window.confirm(t("deleteConfirm", { name: rule.name }))) return;
                        await supabase.from("lead_rules").delete().eq("id", rule.id);
                        load();
                      }}
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 strokeWidth={1.8} />
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ol>
        </LeadPanel>
      )}

      {canEdit && formOpen && (
        <LeadPanel title={t("formTitle")}>
          <form onSubmit={handleCreate}>
            <div className="px-5 pb-5">
              <Field label={t("name")} htmlFor="rule-name">
                <Input
                  id="rule-name"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder={t("namePlaceholder")}
                  maxLength={80}
                  autoFocus
                />
              </Field>
            </div>

            <fieldset className="border-t border-hairline px-5 py-5">
              <legend className="sr-only">{t("when")}</legend>
              <p aria-hidden className="text-sm font-medium text-foreground">
                {t("when")}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">{t("conditionsHint")}</p>
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <Field label={t("source")} htmlFor="rule-source">
                  <select
                    id="rule-source"
                    value={form.source}
                    onChange={(e) => setForm({ ...form, source: e.target.value })}
                    className="field field-select w-full"
                  >
                    <option value="">{t("any")}</option>
                    {KNOWN_LEAD_SOURCES.map((value) => (
                      <option key={value} value={value}>
                        {tSource(value)}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label={t("listingType")} htmlFor="rule-listing">
                  <select
                    id="rule-listing"
                    value={form.listingType}
                    onChange={(e) => setForm({ ...form, listingType: e.target.value })}
                    className="field field-select w-full"
                  >
                    <option value="">{t("any")}</option>
                    <option value="sale">{t("listing.sale")}</option>
                    <option value="rent">{t("listing.rent")}</option>
                  </select>
                </Field>
                <Field
                  label={t("neighborhoods")}
                  htmlFor="rule-neighborhoods"
                  hint={t("listHint")}
                >
                  <Input
                    id="rule-neighborhoods"
                    value={form.neighborhoods}
                    onChange={(e) => setForm({ ...form, neighborhoods: e.target.value })}
                    placeholder={t("listPlaceholder")}
                  />
                </Field>
                <Field label={t("cities")} htmlFor="rule-cities" hint={t("listHint")}>
                  <Input
                    id="rule-cities"
                    value={form.cities}
                    onChange={(e) => setForm({ ...form, cities: e.target.value })}
                  />
                </Field>
                <Field label={t("minPrice")} htmlFor="rule-min">
                  <Input
                    id="rule-min"
                    value={form.minPrice}
                    onChange={(e) => setForm({ ...form, minPrice: e.target.value })}
                    inputMode="decimal"
                  />
                </Field>
                <Field label={t("maxPrice")} htmlFor="rule-max">
                  <Input
                    id="rule-max"
                    value={form.maxPrice}
                    onChange={(e) => setForm({ ...form, maxPrice: e.target.value })}
                    inputMode="decimal"
                  />
                </Field>
              </div>
            </fieldset>

            <fieldset className="border-t border-hairline px-5 py-5">
              <legend className="sr-only">{t("then")}</legend>
              <p aria-hidden className="text-sm font-medium text-foreground">
                {t("then")}
              </p>
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <Field label={t("targetType")} htmlFor="rule-target-type">
                  <select
                    id="rule-target-type"
                    value={form.targetType}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        targetType: e.target.value as LeadRule["target_type"],
                        targetId: "",
                      })
                    }
                    className="field field-select w-full"
                  >
                    <option value="queue">{t("targetQueue")}</option>
                    <option value="user">{t("targetUser")}</option>
                    <option value="listing_agent">{t("targetListingAgent")}</option>
                  </select>
                </Field>
                {form.targetType !== "listing_agent" && (
                  <Field
                    label={form.targetType === "queue" ? t("whichQueue") : t("whichUser")}
                    htmlFor="rule-target"
                  >
                    <select
                      id="rule-target"
                      value={form.targetId}
                      onChange={(e) => setForm({ ...form, targetId: e.target.value })}
                      className="field field-select w-full"
                    >
                      <option value="">{t("choose")}</option>
                      {form.targetType === "queue"
                        ? queues.map((q) => (
                            <option key={q.id} value={q.id}>
                              {q.name}
                            </option>
                          ))
                        : eligible.map((p) => (
                            <option key={p.user_id} value={p.user_id}>
                              {memberName(p)}
                            </option>
                          ))}
                    </select>
                  </Field>
                )}
              </div>
              <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <Button type="button" variant="ghost" onClick={() => setFormOpen(false)}>
                  {t("cancel")}
                </Button>
                <Button type="submit" disabled={saving}>
                  {t("create")}
                </Button>
              </div>
            </fieldset>
          </form>
        </LeadPanel>
      )}
    </div>
  );
}
