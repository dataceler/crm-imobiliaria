"use client";

import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  /** Contador ao lado do nome. Some quando é zero ou ausente. */
  count?: number;
}

/**
 * Abas em pílula do design system: uma faixa cinza com o item ativo numa
 * pílula clara, que desliza até o clicado (components/layout/sliding-pill.tsx).
 * Para trocar a visão dentro de uma tela. Rola de lado quando não cabe.
 */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  className,
  "aria-label": ariaLabel,
}: {
  options: ReadonlyArray<SegmentedOption<T>>;
  value: T;
  onChange: (value: T) => void;
  className?: string;
  "aria-label"?: string;
}) {
  return (
    <div className={cn("max-w-full overflow-x-auto rounded-full [scrollbar-width:none]", className)}>
      <div
        role="tablist"
        aria-label={ariaLabel}
        data-pill-track
        data-pill-radius="999px"
        className="relative inline-flex gap-1 rounded-full bg-muted p-1"
      >
        {options.map((option) => {
          const selected = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => onChange(option.value)}
              className={cn(
                "relative z-1 inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-sm font-medium text-muted-foreground transition-colors duration-200 hover:text-foreground",
                selected && "font-semibold text-foreground",
              )}
            >
              {option.label}
              {option.count ? (
                <span className="rounded-full bg-primary px-1.5 text-[12px] font-semibold leading-5 tabular-nums text-primary-foreground">
                  {option.count}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
