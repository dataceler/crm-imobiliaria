"use client";

import { memberName } from "@/lib/team";
import type { Deal } from "@/types";
import { StatusChip } from "@/components/ui/status-chip";
import { formatCurrency } from "@/lib/currency";
import { cn } from "@/lib/utils";
import { useLocale, useTranslations } from "next-intl";

interface DealCardProps {
  deal: Deal;
  onEdit: (deal: Deal) => void;
  isOverlay?: boolean;
}

/** A coluna é DATE, sem hora: lida em UTC para não cair no dia anterior. */
function formatDate(dateStr: string, locale: string) {
  const date = new Date(dateStr);
  const sameYear = date.getUTCFullYear() === new Date().getFullYear();
  return date.toLocaleDateString(locale, {
    day: "numeric",
    month: "short",
    year: sameYear ? undefined : "numeric",
    timeZone: "UTC",
  });
}

function words(text: string) {
  return ` ${text.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
}

/** O lead nasce com o título "código · contato": o que já está nele não se repete. */
function unlessInTitle(title: string, text?: string | null) {
  if (!text?.trim()) return null;
  return words(title).includes(words(text)) ? null : text;
}

export function DealCard({ deal, onEdit, isOverlay }: DealCardProps) {
  const t = useTranslations("Pipelines.card");
  const locale = useLocale();
  const contact = unlessInTitle(
    deal.title,
    deal.contact?.name || deal.contact?.phone || t("noContact"),
  );
  const property = [
    unlessInTitle(deal.title, deal.property?.code),
    unlessInTitle(deal.title, deal.property?.title),
  ]
    .filter(Boolean)
    .join(" · ");
  const hasValue = Number(deal.value || 0) > 0;

  return (
    <button
      type="button"
      onClick={(e) => {
        // `onClick` still fires after a non-drag tap because the sensors
        // require movement (or a hold) before it counts as a drag.
        if (isOverlay) return;
        e.stopPropagation();
        onEdit(deal);
      }}
      className={cn(
        "block w-full cursor-pointer rounded-2xl p-3.5 text-left transition-colors duration-200",
        isOverlay ? "window" : "bg-card-2 hover:bg-accent",
      )}
    >
      <span className="block text-sm font-semibold leading-snug text-foreground break-words">
        {deal.title}
      </span>

      {contact && (
        <span className="mt-0.5 block truncate text-xs text-muted-foreground">{contact}</span>
      )}
      {property && (
        <span className="mt-0.5 block truncate text-xs text-muted-foreground">{property}</span>
      )}

      <span className="mt-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        {hasValue ? (
          <span className="text-[1.1875rem] font-semibold tabular-nums tracking-[-0.01em] text-foreground">
            {formatCurrency(deal.value, deal.currency)}
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">{t("noValue")}</span>
        )}
        {deal.status === "won" && <StatusChip tone="ok">{t("won")}</StatusChip>}
        {deal.status === "lost" && <StatusChip tone="error">{t("lost")}</StatusChip>}
      </span>

      <span className="mt-1.5 flex items-center justify-between gap-3 text-xs text-muted-foreground">
        <span className="min-w-0 truncate">
          {memberName(deal.assignee) || t("noAssignee")}
        </span>
        {deal.expected_close_date && (
          <span className="shrink-0 tabular-nums">
            {t("expectedClose", { date: formatDate(deal.expected_close_date, locale) })}
          </span>
        )}
      </span>
    </button>
  );
}
