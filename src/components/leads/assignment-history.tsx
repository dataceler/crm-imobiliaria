"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";

import { AssignmentExplanation } from "@/components/leads/assignment-explanation";
import { LeadPanel, PanelSkeleton } from "@/components/leads/lead-ui";
import { EmptyState } from "@/components/shared/empty-state";
import { StatusChip, type StatusTone } from "@/components/ui/status-chip";
import { createClient } from "@/lib/supabase/client";
import { memberName } from "@/lib/team";
import type { LeadAssignment, Profile } from "@/types";

interface AssignmentHistoryProps {
  profiles: Profile[];
}

const STATUS_TONE: Record<LeadAssignment["status"], StatusTone> = {
  pending: "warn",
  attended: "ok",
  expired: "error",
  replaced: "neutral",
  pool: "info",
  closed: "neutral",
};

/** As últimas decisões da distribuição, com o motivo de cada uma. */
export function AssignmentHistory({ profiles }: AssignmentHistoryProps) {
  const t = useTranslations("Leads.history");
  const supabase = useMemo(() => createClient(), []);
  const [rows, setRows] = useState<LeadAssignment[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const { data } = await supabase
      .from("lead_assignments")
      .select("*, deal:deals(id, title, lead_source, received_at)")
      .order("assigned_at", { ascending: false })
      .limit(100);
    setRows((data ?? []) as LeadAssignment[]);
    setLoading(false);
  }, [supabase]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const nameOf = useCallback(
    (userId: string) => {
      const profile = profiles.find((p) => p.user_id === userId);
      return profile ? memberName(profile) : null;
    },
    [profiles],
  );

  const format = useMemo(
    () =>
      new Intl.DateTimeFormat("pt-BR", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      }),
    [],
  );

  if (loading) return <PanelSkeleton rows={6} />;

  if (rows.length === 0) {
    return (
      <section className="glass rounded-3xl">
        <EmptyState title={t("empty")} description={t("emptyHint")} />
      </section>
    );
  }

  return (
    <LeadPanel title={t("title")} hint={t("intro")}>
      <ul className="divide-y divide-hairline">
        {rows.map((row) => (
          <li
            key={row.id}
            className="flex flex-col gap-1.5 px-5 py-3.5 sm:flex-row sm:items-start sm:gap-4"
          >
            <div className="min-w-0 flex-1">
              <Link
                href={`/pipelines?deal=${row.deal_id}`}
                className="block truncate text-sm font-medium text-foreground hover:underline"
              >
                {row.deal?.title ?? t("dealRemoved")}
              </Link>
              <p className="mt-0.5 text-sm text-foreground">
                {row.assigned_user_id
                  ? t("to", { name: nameOf(row.assigned_user_id) ?? t("formerMember") })
                  : t("toPool")}
              </p>
              <AssignmentExplanation
                assignment={row}
                nameOf={nameOf}
                className="mt-0.5 max-w-[68ch] [&>p]:text-xs [&>p]:text-muted-foreground"
              />
            </div>
            <div className="flex shrink-0 items-center gap-3 sm:flex-col sm:items-end sm:gap-1">
              <StatusChip tone={STATUS_TONE[row.status]}>{t(`status.${row.status}`)}</StatusChip>
              <span className="text-xs tabular-nums text-muted-foreground">
                {format.format(new Date(row.assigned_at))}
              </span>
            </div>
          </li>
        ))}
      </ul>
    </LeadPanel>
  );
}
