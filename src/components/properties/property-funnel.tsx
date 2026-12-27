"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { EmptyState } from "@/components/shared/empty-state";
import { StatusChip, type StatusTone } from "@/components/ui/status-chip";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  compareDiagnosis,
  diagnoseProperty,
  type FunnelDiagnosis,
  type PropertyFunnelRow,
} from "@/lib/properties/funnel";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import type { Property } from "@/types";

interface PropertyFunnelProps {
  properties: Property[];
  onOpen: (property: Property) => void;
}

const DIAGNOSIS_TONE: Record<FunnelDiagnosis, StatusTone> = {
  leads_no_visit: "warn",
  visits_no_deal: "warn",
  no_leads: "warn",
  healthy: "ok",
  off_market: "neutral",
};

const PERIODS = [30, 60, 90, 180] as const;

/** Funil por imóvel: qual imóvel recebe lead e não recebe visita. */
export function PropertyFunnel({ properties, onOpen }: PropertyFunnelProps) {
  const t = useTranslations("Properties.funnel");
  const supabase = useMemo(() => createClient(), []);
  const [days, setDays] = useState<number>(90);
  const [onlyAlerts, setOnlyAlerts] = useState(false);
  const [rows, setRows] = useState<PropertyFunnelRow[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data, error } = await supabase.rpc("crm_property_funnel", { p_days: days });
      if (cancelled) return;
      if (error) toast.error(t("loadFailed"));
      setRows((data ?? []) as PropertyFunnelRow[]);
    })();
    return () => {
      cancelled = true;
    };
    // `properties.length`: imóvel cadastrado ou apagado com esta visão
    // aberta entra ou sai da lista sem precisar recarregar a página.
  }, [supabase, days, t, properties.length]);

  const dateFormat = useMemo(
    () => new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", year: "2-digit" }),
    [],
  );

  const lines = useMemo(() => {
    if (!rows) return [];
    const byProperty = new Map(rows.map((row) => [row.property_id, row]));
    return properties
      .map((property) => {
        const row = byProperty.get(property.id);
        if (!row) return null;
        return { property, row, diagnosis: diagnoseProperty(row, property.status) };
      })
      .filter((line): line is NonNullable<typeof line> => line !== null)
      .filter(
        (line) => !onlyAlerts || (line.diagnosis !== "healthy" && line.diagnosis !== "off_market"),
      )
      .sort(
        (a, b) =>
          compareDiagnosis(a.diagnosis, b.diagnosis) ||
          b.row.leads - a.row.leads ||
          a.property.code.localeCompare(b.property.code),
      );
  }, [rows, properties, onlyAlerts]);

  if (!rows) {
    return (
      <div className="space-y-2" aria-hidden>
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="h-14 animate-pulse rounded-2xl bg-muted" />
        ))}
      </div>
    );
  }

  const alerts = lines.filter((line) => line.diagnosis === "leads_no_visit").length;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-x-4 gap-y-2 sm:flex-row sm:items-center">
        <p
          className={cn(
            "text-sm sm:mr-auto",
            alerts > 0 ? "font-medium text-foreground" : "text-muted-foreground",
          )}
          aria-live="polite"
        >
          {t("alertCount", { count: alerts })}
        </p>
        <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-foreground">
          <input
            type="checkbox"
            checked={onlyAlerts}
            onChange={(e) => setOnlyAlerts(e.target.checked)}
            className="size-[18px] accent-primary"
          />
          {t("onlyAlerts")}
        </label>
        <select
          value={days}
          onChange={(e) => setDays(Number(e.target.value))}
          aria-label={t("period")}
          className="field field-select"
        >
          {PERIODS.map((value) => (
            <option key={value} value={value}>
              {t("lastDays", { days: value })}
            </option>
          ))}
        </select>
      </div>

      <section className="glass overflow-hidden rounded-3xl">
        {lines.length === 0 ? (
          <EmptyState
            title={onlyAlerts ? t("emptyAlerts") : t("empty")}
            description={onlyAlerts ? t("emptyAlertsHint") : t("emptyHint")}
          />
        ) : (
          <Table>
            <TableHeader className="max-md:hidden">
              <TableRow className="border-hairline hover:bg-transparent">
                <TableHead className="pl-5">{t("colProperty")}</TableHead>
                <TableHead>{t("colDiagnosis")}</TableHead>
                <TableHead className="text-right">{t("colLeads")}</TableHead>
                <TableHead className="text-right">{t("colUpcoming")}</TableHead>
                <TableHead className="pr-5 text-right xl:pr-3">{t("colDone")}</TableHead>
                <TableHead className="hidden pr-5 text-right xl:table-cell">
                  {t("colLastLead")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {lines.map(({ property, row, diagnosis }) => {
                const chip = (
                  <StatusChip tone={DIAGNOSIS_TONE[diagnosis]}>
                    {t(`diagnosis.${diagnosis}`)}
                  </StatusChip>
                );
                const name = property.title || property.neighborhood;
                return (
                  <TableRow
                    key={property.id}
                    onClick={() => onOpen(property)}
                    className="cursor-pointer border-hairline"
                  >
                    {/* `w-full max-w-0` deixa a célula ocupar a sobra e cortar o texto. */}
                    <TableCell className="w-full max-w-0 pl-5 max-md:pr-5">
                      {/* O clique sobe para a linha; o botão existe para o teclado. */}
                      <button type="button" className="block w-full text-left">
                        <span className="block truncate font-medium text-foreground">
                          {name || property.code}
                        </span>
                        {name ? (
                          <span className="block truncate text-xs text-muted-foreground">
                            {property.code}
                          </span>
                        ) : null}
                      </button>
                      <span className="mt-1.5 block space-y-1 md:hidden">
                        {chip}
                        <span className="block whitespace-normal text-xs tabular-nums text-muted-foreground">
                          {t("mobileSummary", {
                            leads: row.leads,
                            upcoming: row.visits_upcoming,
                            done: row.visits_done,
                          })}{" "}
                          {row.visits_no_show > 0 ? t("noShow", { count: row.visits_no_show }) : null}
                        </span>
                      </span>
                    </TableCell>
                    <TableCell className="hidden md:table-cell">{chip}</TableCell>
                    <TableCell className="hidden text-right tabular-nums text-foreground md:table-cell">
                      {row.leads}
                    </TableCell>
                    <TableCell className="hidden text-right tabular-nums text-foreground md:table-cell">
                      {row.visits_upcoming}
                    </TableCell>
                    <TableCell className="hidden pr-5 text-right tabular-nums text-foreground md:table-cell xl:pr-3">
                      {row.visits_done}
                      {row.visits_no_show > 0 && (
                        <span className="ml-1 text-xs text-muted-foreground">
                          {t("noShow", { count: row.visits_no_show })}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="hidden pr-5 text-right tabular-nums text-muted-foreground xl:table-cell">
                      {row.last_lead_at ? dateFormat.format(new Date(row.last_lead_at)) : "·"}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </section>
    </div>
  );
}
