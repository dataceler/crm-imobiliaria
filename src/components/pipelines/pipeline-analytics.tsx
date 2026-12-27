"use client";

import { useMemo } from "react";
import type { Deal, PipelineStage } from "@/types";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useAuth } from "@/hooks/use-auth";
import { formatCurrency } from "@/lib/currency";
import { useTranslations } from "next-intl";

interface PipelineAnalyticsProps {
  stages: PipelineStage[];
  deals: Deal[];
}

/**
 * Weighted pipeline value: value × per-stage probability.
 * First stage ≈ 10%, stages interpolate up to 90% before the final stage,
 * final stage (Won) = 100%. Lost deals excluded.
 */
function computeStageProbability(
  stage: PipelineStage,
  sortedStages: PipelineStage[],
): number {
  const n = sortedStages.length;
  if (n <= 1) return 1;
  const index = sortedStages.findIndex((s) => s.id === stage.id);
  if (index < 0) return 0;
  if (index === n - 1) return 1;
  const slots = n - 1;
  if (slots <= 1) return 0.1;
  const t = index / (slots - 1);
  return 0.1 + t * (0.9 - 0.1);
}

export function PipelineAnalytics({ stages, deals }: PipelineAnalyticsProps) {
  const t = useTranslations("Pipelines.analytics");
  const { defaultCurrency } = useAuth();
  const sortedStages = useMemo(
    () => [...stages].sort((a, b) => a.position - b.position),
    [stages],
  );

  const stats = useMemo(() => {
    const active = deals.filter((d) => d.status !== "lost");
    const openDeals = active.filter((d) => d.status !== "won");

    const openValue = openDeals.reduce((sum, d) => sum + Number(d.value || 0), 0);

    const totalCount = active.length;
    const totalValue = active.reduce((sum, d) => sum + Number(d.value || 0), 0);
    const avgValue = totalCount > 0 ? totalValue / totalCount : 0;

    const stageById = new Map(sortedStages.map((s) => [s.id, s]));
    const weightedValue = openDeals.reduce((sum, d) => {
      const stage = stageById.get(d.stage_id);
      if (!stage) return sum;
      const prob = computeStageProbability(stage, sortedStages);
      return sum + Number(d.value || 0) * prob;
    }, 0);

    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const thisMonth = (d: Deal) => {
      const ts = d.updated_at ?? d.created_at;
      return ts ? new Date(ts) >= monthStart : false;
    };
    const wonThisMonth = deals.filter(
      (d) => d.status === "won" && thisMonth(d),
    ).length;
    const lostThisMonth = deals.filter(
      (d) => d.status === "lost" && thisMonth(d),
    ).length;

    return {
      openCount: openDeals.length,
      openValue,
      avgValue,
      weightedValue,
      wonThisMonth,
      lostThisMonth,
    };
  }, [deals, sortedStages]);

  const details = [
    {
      key: "avg",
      label: t("avgDealSize"),
      value: formatCurrency(stats.avgValue, defaultCurrency),
      hint: t("avgDealSizeTooltip"),
    },
    {
      key: "weighted",
      label: t("weightedValue"),
      value: formatCurrency(stats.weightedValue, defaultCurrency),
      hint: t("weightedValueTooltip"),
    },
  ];

  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <p className="text-sm text-muted-foreground">
        {t.rich("summary", {
          open: stats.openCount,
          value: formatCurrency(stats.openValue, defaultCurrency),
          won: stats.wonThisMonth,
          lost: stats.lostThisMonth,
          b: (chunks) => (
            <b className="font-semibold tabular-nums text-foreground">{chunks}</b>
          ),
        })}
      </p>
      <Popover>
        <PopoverTrigger
          render={
            <Button variant="ghost" size="sm" className="-ml-2 text-muted-foreground" />
          }
        >
          {t("details")}
          <ChevronDown strokeWidth={1.8} />
        </PopoverTrigger>
        <PopoverContent align="start" className="w-80 max-w-[calc(100vw-2rem)] gap-4 p-5">
          <PopoverTitle className="sr-only">{t("details")}</PopoverTitle>
          <dl className="space-y-4">
            {details.map((item) => (
              <div key={item.key}>
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-sm font-medium text-foreground">{item.label}</dt>
                  <dd className="text-[1.1875rem] font-semibold tabular-nums tracking-[-0.01em] text-foreground">
                    {item.value}
                  </dd>
                </div>
                <dd className="mt-1 text-xs text-muted-foreground">{item.hint}</dd>
              </div>
            ))}
          </dl>
        </PopoverContent>
      </Popover>
    </div>
  );
}
