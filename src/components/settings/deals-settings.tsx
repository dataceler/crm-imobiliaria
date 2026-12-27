"use client";

import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";

import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { CURRENCIES } from "@/lib/currency";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useTranslations } from "next-intl";
import { SettingsPanelHead } from "./settings-panel-head";
import { Field, SettingsPanel } from "./settings-ui";

/**
 * Nome da imobiliária. Aparece no alto do menu e no convite do corretor.
 * A conta nasce com o nome de quem a criou; é aqui que ele vira o da empresa.
 */
function AgencyNamePanel() {
  const { account, canEditSettings, refreshProfile } = useAuth();
  const t = useTranslations("Settings.deals");
  const current = account?.name ?? "";
  const [name, setName] = useState(current);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setName(current);
  }, [current]);

  const next = name.trim();
  const dirty = next.length > 0 && next !== current;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!dirty) return;
    setSaving(true);
    const res = await fetch("/api/account", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: next }),
    }).catch(() => null);
    if (!res?.ok) {
      const body = (await res?.json().catch(() => null)) as { error?: string } | null;
      toast.error(body?.error ?? t("nameFailed"));
      setSaving(false);
      return;
    }
    await refreshProfile();
    setSaving(false);
    toast.success(t("nameSaved"));
  }

  return (
    <SettingsPanel title={t("nameTitle")} description={t("nameDesc")}>
      <form onSubmit={handleSubmit} className="flex flex-col gap-4 sm:flex-row sm:items-end">
        <Field
          label={t("nameLabel")}
          htmlFor="agency-name"
          hint={canEditSettings ? undefined : t("adminOnlyHint")}
          className="flex-1 sm:max-w-xs"
        >
          <Input
            id="agency-name"
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
            disabled={!canEditSettings}
          />
        </Field>
        {canEditSettings && (
          <Button type="submit" disabled={saving || !dirty}>
            {saving ? t("saving") : t("save")}
          </Button>
        )}
      </form>
    </SettingsPanel>
  );
}

/**
 * Deals settings — account-wide default currency.
 *
 * One currency per account (issue #218): the chosen code seeds new
 * deals and formats every aggregated total. Existing deals keep their
 * own saved currency. Writes go straight to `accounts.default_currency`;
 * the `accounts_update` RLS policy (017) already restricts that to
 * admins+, so non-admins see a disabled, read-only control.
 */
export function DealsSettings() {
  const supabase = createClient();
  const {
    accountId,
    defaultCurrency,
    canEditSettings,
    profileLoading,
    refreshProfile,
  } = useAuth();

  const [selected, setSelected] = useState(defaultCurrency);
  const [saving, setSaving] = useState(false);
  const t = useTranslations("Settings.deals");

  // Keep the select in sync once the profile (and its account default)
  // resolves, and after a save round-trips through refreshProfile.
  useEffect(() => {
    setSelected(defaultCurrency);
  }, [defaultCurrency]);

  const dirty = selected !== defaultCurrency;

  async function handleSave() {
    if (!accountId || !dirty) return;
    setSaving(true);
    const { error } = await supabase
      .from("accounts")
      .update({ default_currency: selected })
      .eq("id", accountId);
    if (error) {
      toast.error(t("saveFailed"));
      setSaving(false);
      return;
    }
    // Pull the new value back into the auth context so the deal form
    // and every total pick it up without a full reload.
    await refreshProfile();
    setSaving(false);
    toast.success(t("saveSuccess"));
  }

  return (
    <section className="max-w-2xl">
      <SettingsPanelHead title={t("title")} description={t("description")} />
      <div className="space-y-6">
        <AgencyNamePanel />
        <SettingsPanel title={t("defaultCurrency")} description={t("defaultCurrencyDesc")}>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
            <Field
              label={t("currencyLabel")}
              htmlFor="default-currency"
              hint={canEditSettings ? undefined : t("adminOnlyHint")}
              className="flex-1 sm:max-w-xs"
            >
              <select
                id="default-currency"
                value={selected}
                onChange={(e) => setSelected(e.target.value)}
                disabled={!canEditSettings || profileLoading}
                className="field field-select w-full"
              >
                {CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label} ({c.code})
                  </option>
                ))}
              </select>
            </Field>

            {canEditSettings && (
              <Button onClick={handleSave} disabled={saving || !dirty}>
                {saving ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    {t("saving")}
                  </>
                ) : (
                  t("save")
                )}
              </Button>
            )}
          </div>
        </SettingsPanel>
      </div>
    </section>
  );
}
