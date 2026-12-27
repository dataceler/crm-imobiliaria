"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import {
  Field,
  LeadPanel,
  PanelSkeleton,
  TimeRange,
  WEEKDAYS,
  WeekdayPicker,
} from "@/components/leads/lead-ui";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { createClient } from "@/lib/supabase/client";
import { memberName } from "@/lib/team";
import { cn } from "@/lib/utils";
import type { AgentShift, Profile } from "@/types";

interface ShiftsPanelProps {
  profiles: Profile[];
}

export function ShiftsPanel({ profiles }: ShiftsPanelProps) {
  const t = useTranslations("Leads.shifts");
  const tDay = useTranslations("Leads.weekdays");
  const supabase = useMemo(() => createClient(), []);
  const { accountId } = useAuth();
  const canEdit = useCan("edit-settings");

  const [shifts, setShifts] = useState<AgentShift[]>([]);
  const [loading, setLoading] = useState(true);
  const [userId, setUserId] = useState("");
  const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [start, setStart] = useState("08:00");
  const [end, setEnd] = useState("18:00");

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from("agent_shifts")
      .select("*")
      .order("weekday")
      .order("starts_at");
    if (error) toast.error(t("loadFailed"));
    setShifts((data ?? []) as AgentShift[]);
    setLoading(false);
  }, [supabase, t]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const eligible = profiles.filter((p) => p.account_role !== "viewer");

  async function addShifts() {
    if (!userId || !accountId || days.length === 0) return;
    if (end <= start) {
      toast.error(t("invalidTime"));
      return;
    }
    const { error } = await supabase.from("agent_shifts").insert(
      days.map((weekday) => ({
        account_id: accountId,
        user_id: userId,
        weekday,
        starts_at: start,
        ends_at: end,
      })),
    );
    if (error) toast.error(t("saveFailed"));
    load();
  }

  async function removeShift(id: string) {
    const { error } = await supabase.from("agent_shifts").delete().eq("id", id);
    if (error) toast.error(t("saveFailed"));
    load();
  }

  if (loading) return <PanelSkeleton />;

  const byUser = eligible
    .map((profile) => ({
      profile,
      shifts: shifts.filter((s) => s.user_id === profile.user_id),
    }))
    .filter((entry) => entry.shifts.length > 0);

  return (
    <div className="max-w-3xl space-y-6">
      <p className="text-sm text-muted-foreground">{t("intro")}</p>

      {byUser.length === 0 ? (
        <section className="glass rounded-3xl">
          <EmptyState title={t("empty")} description={canEdit ? t("emptyHint") : undefined} />
        </section>
      ) : (
        <LeadPanel title={t("listTitle")}>
          <ul className="divide-y divide-hairline">
            {byUser.map(({ profile, shifts: own }) => (
              <li
                key={profile.user_id}
                className="flex flex-col gap-2 px-5 py-3.5 sm:flex-row sm:items-start sm:gap-4"
              >
                <h3 className="truncate text-sm font-medium text-foreground sm:w-44 sm:shrink-0 sm:py-1.5">
                  {memberName(profile)}
                </h3>
                <ul className="flex flex-1 flex-wrap gap-2">
                  {WEEKDAYS.flatMap((weekday) =>
                    own
                      .filter((s) => s.weekday === weekday)
                      .map((shift) => (
                        <li
                          key={shift.id}
                          className={cn(
                            "flex min-h-9 items-center rounded-full bg-muted pl-3.5 text-xs text-foreground",
                            !canEdit && "pr-3.5",
                          )}
                        >
                          <span className="font-medium">{tDay(String(weekday))}</span>
                          <span className="ml-1.5 tabular-nums text-muted-foreground">
                            {shift.starts_at.slice(0, 5)} {t("until")} {shift.ends_at.slice(0, 5)}
                          </span>
                          {canEdit && (
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              onClick={() => removeShift(shift.id)}
                              aria-label={t("remove")}
                              title={t("remove")}
                              className="text-muted-foreground hover:text-destructive"
                            >
                              <X strokeWidth={1.8} />
                            </Button>
                          )}
                        </li>
                      )),
                  )}
                </ul>
              </li>
            ))}
          </ul>
        </LeadPanel>
      )}

      {canEdit && (
        <LeadPanel title={t("addTitle")}>
          <div className="grid gap-4 px-5 pb-5">
            <div className="flex flex-col gap-4 sm:flex-row">
              <Field label={t("agent")} htmlFor="shift-agent" className="flex-1">
                <select
                  id="shift-agent"
                  value={userId}
                  onChange={(e) => setUserId(e.target.value)}
                  className="field field-select w-full"
                >
                  <option value="">{t("agentPlaceholder")}</option>
                  {eligible.map((p) => (
                    <option key={p.user_id} value={p.user_id}>
                      {memberName(p)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t("hours")}>
                <TimeRange
                  start={start}
                  end={end}
                  startLabel={t("start")}
                  endLabel={t("end")}
                  onStart={setStart}
                  onEnd={setEnd}
                />
              </Field>
            </div>
            <Field label={t("days")}>
              <WeekdayPicker
                value={days}
                onToggle={(weekday, on) =>
                  setDays((prev) => (on ? prev.filter((d) => d !== weekday) : [...prev, weekday]))
                }
              />
            </Field>
            <Button
              className="sm:justify-self-end"
              onClick={addShifts}
              disabled={!userId || days.length === 0}
            >
              {t("addBtn")}
            </Button>
          </div>
        </LeadPanel>
      )}
    </div>
  );
}
