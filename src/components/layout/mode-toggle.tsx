"use client";

import { useRef } from "react";
import { Moon, Sun } from "lucide-react";
import { useTranslations } from "next-intl";

import { useTheme } from "@/hooks/use-theme";
import type { Mode } from "@/lib/themes";
import { cn } from "@/lib/utils";

type ViewTransitionDocument = Document & {
  startViewTransition?: (update: () => void) => { ready: Promise<void> };
};

/**
 * Troca entre claro e escuro. Até o primeiro clique, o CRM segue o sistema.
 * O tema novo abre num círculo a partir do botão (View Transitions); sem
 * suporte ou com movimento reduzido, troca seco.
 *
 * `variant="row"` é a linha do menu lateral, com o nome do destino;
 * `variant="icon"` é o botão redondo das barras do celular.
 */
export function ModeToggle({
  className,
  variant = "icon",
}: {
  className?: string;
  variant?: "icon" | "row";
}) {
  const t = useTranslations("ModeToggle");
  const tAppearance = useTranslations("Settings.appearance");
  const { mode, setMode } = useTheme();
  const button = useRef<HTMLButtonElement>(null);
  const goingTo: Mode = mode === "dark" ? "light" : "dark";
  const switchLabel = t("switchMode", { mode: tAppearance(`modes.${goingTo}`) });

  const toggle = () => {
    const doc = document as ViewTransitionDocument;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!doc.startViewTransition || reduced || !button.current) {
      setMode(goingTo);
      return;
    }
    const rect = button.current.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const radius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y),
    );
    doc
      .startViewTransition(() => {
        // Aplicado direto no documento para a foto da transição já sair no
        // tema novo; o estado do React acompanha logo em seguida.
        document.documentElement.dataset.mode = goingTo;
        setMode(goingTo);
      })
      .ready.then(() => {
        document.documentElement.animate(
          {
            clipPath: [
              `circle(0px at ${x}px ${y}px)`,
              `circle(${radius}px at ${x}px ${y}px)`,
            ],
          },
          {
            duration: 550,
            easing: "cubic-bezier(0.22, 1, 0.36, 1)",
            pseudoElement: "::view-transition-new(root)",
          },
        );
      })
      .catch(() => {});
  };

  const Icon = mode === "dark" ? Sun : Moon;

  if (variant === "row") {
    return (
      <button
        ref={button}
        type="button"
        onClick={toggle}
        className={cn(
          "flex min-h-11 w-full items-center gap-3 rounded-[14px] px-3 text-left text-sm font-medium text-muted-foreground transition-colors duration-200 hover:bg-muted hover:text-foreground",
          className,
        )}
      >
        <Icon className="size-[18px] shrink-0" strokeWidth={1.8} />
        {t(goingTo === "dark" ? "darkTheme" : "lightTheme")}
      </button>
    );
  }

  return (
    <button
      ref={button}
      type="button"
      onClick={toggle}
      aria-label={switchLabel}
      title={switchLabel}
      className={cn(
        "flex size-11 items-center justify-center rounded-full text-muted-foreground transition-colors duration-200 hover:bg-muted hover:text-foreground",
        className,
      )}
    >
      <Icon className="size-5" strokeWidth={1.8} />
    </button>
  );
}
