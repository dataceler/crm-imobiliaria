import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export type StatusTone = "ok" | "warn" | "error" | "info" | "neutral";

const TONE: Record<StatusTone, string> = {
  ok: "text-status-good",
  warn: "text-status-warning",
  error: "text-status-critical",
  info: "text-foreground",
  neutral: "text-muted-foreground",
};

const DOT: Record<StatusTone, string> = {
  ok: "bg-status-good",
  warn: "bg-status-warning",
  error: "bg-status-critical",
  info: "bg-azul",
  neutral: "bg-[color-mix(in_srgb,var(--foreground)_38%,transparent)]",
};

/**
 * Situação de um item: um ponto na cor do estado e a palavra. A cor nunca vai
 * sozinha, e não há fundo colorido: numa lista com vinte linhas, vinte
 * etiquetas coloridas brigam com o conteúdo.
 */
export function StatusChip({
  tone = "neutral",
  children,
  className,
}: {
  tone?: StatusTone;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium",
        TONE[tone],
        className,
      )}
    >
      <span aria-hidden className={cn("size-2 shrink-0 rounded-full", DOT[tone])} />
      {children}
    </span>
  );
}
