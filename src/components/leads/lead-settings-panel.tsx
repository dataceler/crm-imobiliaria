"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import {
  Field,
  LeadPanel,
  PanelSkeleton,
  SwitchRow,
  TimeRange,
  WeekdayPicker,
} from "@/components/leads/lead-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { createClient } from "@/lib/supabase/client";
import type { LeadSettings } from "@/types";

// Os fusos do Brasil. O nome é o do banco de fusos; o rótulo é o da tela.
const TIMEZONES = [
  "America/Sao_Paulo",
  "America/Manaus",
  "America/Cuiaba",
  "America/Belem",
  "America/Fortaleza",
  "America/Recife",
  "America/Bahia",
  "America/Porto_Velho",
  "America/Boa_Vista",
  "America/Rio_Branco",
  "America/Noronha",
] as const;

const DEFAULTS: Omit<LeadSettings, "account_id"> = {
  auto_distribute: true,
  whatsapp_creates_lead: true,
  default_pipeline_id: null,
  timezone: "America/Sao_Paulo",
  memory_days: 90,
  response_minutes: 30,
  alert_minutes: [5, 15],
  max_passes: 2,
  pool_enabled: true,
  business_hours_enabled: true,
  business_start: "08:00:00",
  business_end: "20:00:00",
  business_weekdays: [1, 2, 3, 4, 5, 6],
  agent_visibility: "own",
};

export function LeadSettingsPanel() {
  const t = useTranslations("Leads.settings");
  const supabase = useMemo(() => createClient(), []);
  const { accountId } = useAuth();
  const canEdit = useCan("edit-settings");

  const [settings, setSettings] = useState(DEFAULTS);
  const [responseText, setResponseText] = useState("30");
  const [alertsText, setAlertsText] = useState("5, 15");
  const [pipelines, setPipelines] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [settingsRes, pipelinesRes] = await Promise.all([
        supabase.from("lead_settings").select("*").maybeSingle(),
        supabase.from("pipelines").select("id, name").order("created_at"),
      ]);
      if (cancelled) return;
      if (settingsRes.data) {
        const loaded = settingsRes.data as LeadSettings;
        setSettings(loaded);
        setResponseText(loaded.response_minutes?.toString() ?? "");
        setAlertsText(loaded.alert_minutes.join(", "));
      }
      setPipelines(pipelinesRes.data ?? []);
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [supabase]);

  function set<K extends keyof typeof DEFAULTS>(key: K, value: (typeof DEFAULTS)[K]) {
    setSettings((prev) => ({ ...prev, [key]: value }));
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!accountId || !canEdit) return;

    const response = responseText.trim() ? Number(responseText) : null;
    if (response !== null && (!Number.isInteger(response) || response < 1 || response > 10080)) {
      toast.error(t("toastInvalidResponse"));
      return;
    }
    const alerts = alertsText
      .split(/[,; ]+/)
      .filter(Boolean)
      .map(Number);
    const increasing = alerts.every(
      (value, index) => Number.isInteger(value) && value > 0 && (index === 0 || value > alerts[index - 1]),
    );
    if (!increasing || alerts.length > 6) {
      toast.error(t("toastInvalidAlerts"));
      return;
    }
    if (settings.business_hours_enabled && settings.business_end <= settings.business_start) {
      toast.error(t("toastInvalidHours"));
      return;
    }

    setSaving(true);
    const { error } = await supabase.from("lead_settings").upsert(
      {
        ...settings,
        account_id: accountId,
        response_minutes: response,
        alert_minutes: alerts,
      },
      { onConflict: "account_id" },
    );
    setSaving(false);
    toast[error ? "error" : "success"](error ? t("toastFailed") : t("toastSaved"));
  }

  if (loading) return <PanelSkeleton panels={3} rows={2} />;

  const switchRow = (
    key: "auto_distribute" | "whatsapp_creates_lead" | "pool_enabled" | "business_hours_enabled",
    label: string,
    hint: string,
  ) => (
    <SwitchRow
      label={label}
      hint={hint}
      checked={settings[key]}
      disabled={!canEdit}
      onCheckedChange={(checked) => set(key, checked)}
    />
  );

  return (
    <form onSubmit={handleSave} className="max-w-3xl space-y-6">
      {!canEdit && <p className="text-sm text-muted-foreground">{t("readOnly")}</p>}

      <LeadPanel title={t("groupArrival")}>
        <div className="divide-y divide-hairline">
          {switchRow("auto_distribute", t("autoDistribute"), t("autoDistributeHint"))}
          {switchRow("whatsapp_creates_lead", t("whatsappCreatesLead"), t("whatsappCreatesLeadHint"))}
          <div className="grid gap-4 px-5 pb-5 pt-4 sm:grid-cols-2">
            <Field label={t("defaultPipeline")} htmlFor="ls-pipeline">
              <select
                id="ls-pipeline"
                value={settings.default_pipeline_id ?? ""}
                disabled={!canEdit}
                onChange={(e) => set("default_pipeline_id", e.target.value || null)}
                className="field field-select w-full"
              >
                <option value="">{t("defaultPipelineOldest")}</option>
                {pipelines.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("memoryDays")} htmlFor="ls-memory" hint={t("memoryDaysHint")}>
              <Input
                id="ls-memory"
                type="number"
                min={0}
                max={3650}
                value={settings.memory_days}
                disabled={!canEdit}
                onChange={(e) => set("memory_days", Math.max(0, Number(e.target.value) || 0))}
              />
            </Field>
          </div>
        </div>
      </LeadPanel>

      <LeadPanel title={t("groupResponse")}>
        <div className="divide-y divide-hairline">
          <div className="grid gap-4 px-5 pb-5 sm:grid-cols-3">
            <Field
              label={t("responseMinutes")}
              htmlFor="ls-response"
              hint={t("responseMinutesHint")}
            >
              <Input
                id="ls-response"
                value={responseText}
                disabled={!canEdit}
                onChange={(e) => setResponseText(e.target.value)}
                inputMode="numeric"
                placeholder={t("responseNever")}
              />
            </Field>
            <Field label={t("alertMinutes")} htmlFor="ls-alerts" hint={t("alertMinutesHint")}>
              <Input
                id="ls-alerts"
                value={alertsText}
                disabled={!canEdit}
                onChange={(e) => setAlertsText(e.target.value)}
                placeholder="5, 15"
              />
            </Field>
            <Field label={t("maxPasses")} htmlFor="ls-passes" hint={t("maxPassesHint")}>
              <Input
                id="ls-passes"
                type="number"
                min={0}
                max={20}
                value={settings.max_passes}
                disabled={!canEdit}
                onChange={(e) => set("max_passes", Math.max(0, Number(e.target.value) || 0))}
              />
            </Field>
          </div>
          {switchRow("pool_enabled", t("poolEnabled"), t("poolEnabledHint"))}
        </div>
      </LeadPanel>

      <LeadPanel title={t("groupHours")}>
        <div className="divide-y divide-hairline">
          {switchRow("business_hours_enabled", t("businessHours"), t("businessHoursHint"))}
          <div className="grid gap-4 px-5 pb-5 pt-4">
            {settings.business_hours_enabled && (
              <>
                <Field label={t("daysLabel")}>
                  <WeekdayPicker
                    value={settings.business_weekdays}
                    disabled={!canEdit}
                    onToggle={(weekday, on) =>
                      set(
                        "business_weekdays",
                        on
                          ? settings.business_weekdays.filter((d) => d !== weekday)
                          : [...settings.business_weekdays, weekday].sort(),
                      )
                    }
                  />
                </Field>
                <Field label={t("hoursLabel")}>
                  <TimeRange
                    start={settings.business_start.slice(0, 5)}
                    end={settings.business_end.slice(0, 5)}
                    startLabel={t("businessStart")}
                    endLabel={t("businessEnd")}
                    disabled={!canEdit}
                    onStart={(value) => set("business_start", value)}
                    onEnd={(value) => set("business_end", value)}
                  />
                </Field>
              </>
            )}
            <Field label={t("timezone")} htmlFor="ls-timezone" className="sm:max-w-xs">
              <select
                id="ls-timezone"
                value={settings.timezone}
                disabled={!canEdit}
                onChange={(e) => set("timezone", e.target.value)}
                className="field field-select w-full"
              >
                {(TIMEZONES as readonly string[]).includes(settings.timezone) ? null : (
                  <option value={settings.timezone}>{settings.timezone}</option>
                )}
                {TIMEZONES.map((zone) => (
                  <option key={zone} value={zone}>
                    {t(`timezones.${zone.split("/")[1]}`)}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </div>
      </LeadPanel>

      <LeadPanel title={t("groupVisibility")}>
        <div role="radiogroup" aria-label={t("groupVisibility")} className="divide-y divide-hairline">
          {(["all", "own"] as const).map((value) => (
            <label key={value} className="flex min-h-14 cursor-pointer items-start gap-3 px-5 py-3.5">
              <input
                type="radio"
                name="agent-visibility"
                checked={settings.agent_visibility === value}
                disabled={!canEdit}
                onChange={() => set("agent_visibility", value)}
                className="mt-0.5 size-[18px] shrink-0 accent-primary"
              />
              <span className="min-w-0">
                <span className="block text-sm font-medium text-foreground">
                  {t(`visibility.${value}`)}
                </span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {t(`visibility.${value}Hint`)}
                </span>
              </span>
            </label>
          ))}
        </div>
      </LeadPanel>

      {canEdit && (
        <div className="flex justify-end">
          <Button type="submit" className="max-sm:w-full" disabled={saving}>
            {t("save")}
          </Button>
        </div>
      )}
    </form>
  );
}
