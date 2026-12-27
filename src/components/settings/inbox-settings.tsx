"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";

import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { parseReplyTarget } from "@/lib/settings/reply-target";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SettingsPanelHead } from "./settings-panel-head";
import { FIELD_LABEL, SettingsPanel } from "./settings-ui";

export function InboxSettings() {
  const { accountId, canEditSettings, profileLoading } = useAuth();
  const t = useTranslations("Settings.inbox");
  const [saved, setSaved] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;
    createClient()
      .from("accounts")
      .select("reply_target_minutes")
      .eq("id", accountId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error || !data) {
          toast.error(t("loadFailed"));
          return;
        }
        setSaved(data.reply_target_minutes);
        setDraft(String(data.reply_target_minutes));
      });
    return () => {
      cancelled = true;
    };
  }, [accountId, t]);

  const parsed = parseReplyTarget(draft);
  const dirty = parsed !== null && parsed !== saved;

  async function handleSave() {
    if (!accountId || parsed === null || !dirty) return;
    setSaving(true);
    const { error } = await createClient()
      .from("accounts")
      .update({ reply_target_minutes: parsed })
      .eq("id", accountId);
    setSaving(false);
    if (error) {
      toast.error(t("saveFailed"));
      return;
    }
    setSaved(parsed);
    toast.success(t("saveSuccess"));
  }

  const disabled = !canEditSettings || profileLoading || saved === null;

  const invalid = draft !== "" && parsed === null;

  return (
    <section className="max-w-2xl">
      <SettingsPanelHead title={t("title")} description={t("description")} />
      <SettingsPanel title={t("replyTarget")} description={t("replyTargetDesc")}>
        <div className="grid gap-1.5">
          <label htmlFor="reply-target" className={FIELD_LABEL}>
            {t("minutesLabel")}
          </label>
          <div className="flex items-center gap-3">
            <Input
              id="reply-target"
              type="number"
              inputMode="numeric"
              min={1}
              max={1440}
              step={1}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              disabled={disabled}
              aria-invalid={invalid}
              aria-describedby="reply-target-hint"
              className="w-28 tabular-nums"
            />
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
          <p
            id="reply-target-hint"
            className={cn(
              "text-xs",
              invalid ? "text-destructive" : "text-muted-foreground",
            )}
          >
            {invalid
              ? t("invalid")
              : canEditSettings
                ? t("hint")
                : t("adminOnlyHint")}
          </p>
        </div>
      </SettingsPanel>
    </section>
  );
}
