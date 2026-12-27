"use client";

import { useId, type ReactNode } from "react";
import { useTranslations } from "next-intl";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { StatusChip, type StatusTone } from "@/components/ui/status-chip";
import { Switch } from "@/components/ui/switch";
import { formatMinutes, waitingState } from "@/lib/leads/waiting";
import { cn } from "@/lib/utils";
import type { LeadAssignment } from "@/types";

// Peças que se repetem nas telas de leads: painel, esqueleto, linha com
// interruptor, dias da semana, faixa de horário e o tempo de espera.

export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0] as const;

export function LeadPanel({
  title,
  count,
  hint,
  action,
  children,
  className,
}: {
  title: ReactNode;
  count?: number;
  hint?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("glass overflow-hidden rounded-3xl", className)}>
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 px-5 pb-3 pt-4">
        <div className="min-w-0">
          <h2 className="text-[1.0625rem] font-semibold tracking-[-0.012em] text-foreground">
            {title}
            {count ? (
              <span className="ml-2 font-normal tabular-nums text-muted-foreground">{count}</span>
            ) : null}
          </h2>
          {hint ? (
            <p className="mt-1 max-w-[68ch] text-sm text-muted-foreground">{hint}</p>
          ) : null}
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}

/** Carregando: painéis com linhas no formato do conteúdo que vem. */
export function PanelSkeleton({ rows = 3, panels = 1 }: { rows?: number; panels?: number }) {
  return (
    <div className="space-y-6" aria-hidden>
      {Array.from({ length: panels }).map((_, panel) => (
        <div key={panel} className="glass space-y-2 rounded-3xl p-5">
          <div className="mb-4 h-5 w-44 animate-pulse rounded-2xl bg-muted" />
          {Array.from({ length: rows }).map((_, row) => (
            <div key={row} className="h-14 animate-pulse rounded-2xl bg-muted" />
          ))}
        </div>
      ))}
    </div>
  );
}

/** Uma opção liga e desliga: o nome, o que muda e o interruptor à direita. */
export function SwitchRow({
  label,
  hint,
  checked,
  disabled,
  onCheckedChange,
  className,
}: {
  label: ReactNode;
  hint?: ReactNode;
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
  className?: string;
}) {
  const id = useId();
  return (
    <label
      className={cn(
        "flex min-h-14 items-center justify-between gap-4 px-5 py-3.5",
        disabled ? "cursor-default" : "cursor-pointer",
        className,
      )}
    >
      <span className="min-w-0">
        <span id={`${id}-label`} className="block text-sm font-medium text-foreground">
          {label}
        </span>
        {hint ? (
          <span id={`${id}-hint`} className="mt-0.5 block text-xs text-muted-foreground">
            {hint}
          </span>
        ) : null}
      </span>
      <Switch
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
        aria-labelledby={`${id}-label`}
        aria-describedby={hint ? `${id}-hint` : undefined}
      />
    </label>
  );
}

/** Rótulo pequeno em cima, campo embaixo e, se preciso, uma linha de ajuda. */
export function Field({
  label,
  htmlFor,
  hint,
  children,
  className,
}: {
  label: ReactNode;
  htmlFor?: string;
  hint?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("grid min-w-0 content-start gap-2", className)}>
      <Label htmlFor={htmlFor} className="text-xs text-muted-foreground">
        {label}
      </Label>
      {children}
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export function WeekdayPicker({
  value,
  disabled,
  onToggle,
}: {
  value: number[];
  disabled?: boolean;
  onToggle: (weekday: number, on: boolean) => void;
}) {
  const t = useTranslations("Leads.weekdays");
  return (
    <div className="grid grid-cols-7 gap-1.5 sm:flex">
      {WEEKDAYS.map((weekday) => {
        const on = value.includes(weekday);
        return (
          <button
            key={weekday}
            type="button"
            aria-pressed={on}
            disabled={disabled}
            onClick={() => onToggle(weekday, on)}
            className={cn(
              "h-11 rounded-[10px] text-xs font-medium transition-colors duration-200 disabled:opacity-50 sm:h-10 sm:w-12",
              on
                ? "bg-primary text-primary-foreground"
                : "bg-muted text-muted-foreground hover:text-foreground",
            )}
          >
            {t(String(weekday))}
          </button>
        );
      })}
    </div>
  );
}

export function TimeRange({
  start,
  end,
  startLabel,
  endLabel,
  disabled,
  onStart,
  onEnd,
}: {
  start: string;
  end: string;
  startLabel: string;
  endLabel: string;
  disabled?: boolean;
  onStart: (value: string) => void;
  onEnd: (value: string) => void;
}) {
  const t = useTranslations("Leads.shifts");
  return (
    <div className="flex items-center gap-2">
      <Input
        type="time"
        value={start}
        disabled={disabled}
        onChange={(e) => onStart(e.target.value)}
        aria-label={startLabel}
        className="w-28 tabular-nums"
      />
      <span className="text-sm text-muted-foreground">{t("until")}</span>
      <Input
        type="time"
        value={end}
        disabled={disabled}
        onChange={(e) => onEnd(e.target.value)}
        aria-label={endLabel}
        className="w-28 tabular-nums"
      />
    </div>
  );
}

/** Há quanto tempo o lead espera e quanto falta para ir a outro corretor. */
export function WaitingChip({
  assignment,
  now,
}: {
  assignment: Pick<LeadAssignment, "assigned_at" | "counting_from" | "deadline_at">;
  now?: Date;
}) {
  const t = useTranslations("Leads.overview");
  const { notStarted, waitedMinutes, minutesLeft } = waitingState(assignment, now);

  let tone: StatusTone = "neutral";
  if (!notStarted && minutesLeft !== null) {
    if (minutesLeft <= 5) tone = "error";
    else if (minutesLeft <= 15) tone = "warn";
  }

  let text = t("clockNotStarted");
  if (!notStarted) {
    text = t("waiting", { time: formatMinutes(waitedMinutes) });
    if (minutesLeft === 0) text += `, ${t("timeUp")}`;
    else if (minutesLeft !== null) {
      text += `, ${t("passesIn", { time: formatMinutes(minutesLeft) })}`;
    }
  }

  return (
    <StatusChip tone={tone} className="whitespace-normal tabular-nums">
      {text}
    </StatusChip>
  );
}
