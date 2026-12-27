"use client";

import { Check, Moon, Sun } from "lucide-react";

import { useTheme } from "@/hooks/use-theme";
import { MODES, THEMES, type Mode, type ThemeId } from "@/lib/themes";
import { cn } from "@/lib/utils";
import { useTranslations } from "next-intl";
import { SettingsPanelHead } from "./settings-panel-head";
import { SettingsPanel } from "./settings-ui";

/** Cartão de escolha: contorno azul no ativo, mesma espessura nos dois. */
const CHOICE =
  "rounded-2xl border-2 bg-card-2 p-4 text-left transition-colors duration-200";
const CHOICE_IDLE = "border-transparent hover:bg-muted";

/**
 * Appearance panel — light/dark mode + accent-color picker.
 *
 * Two independent controls: a mode toggle (light / dark) and the
 * accent grid. Either applies + persists immediately. No save button:
 * each change is a single attribute swap on <html>, there's nothing
 * to roll back.
 *
 * Persistence: localStorage only (device-scoped). The boot script in
 * layout.tsx replays both choices before first paint on subsequent
 * loads.
 */
export function AppearancePanel() {
  const { theme, setTheme, mode, setMode } = useTheme();
  const t = useTranslations("Settings.appearance");

  return (
    <section className="max-w-2xl">
      <SettingsPanelHead title={t("title")} description={t("description")} />

      <div className="space-y-6">
        <SettingsPanel title={t("mode")}>
          <div
            role="radiogroup"
            aria-label={t("colorMode")}
            className="grid grid-cols-2 gap-3"
          >
            {MODES.map((m) => (
              <ModeCard
                key={m}
                mode={m}
                isActive={m === mode}
                onPick={() => setMode(m)}
              />
            ))}
          </div>
        </SettingsPanel>

        {/* Hoje há um só realce, e a escolha some. Volta sozinha se o
            catálogo de cores ganhar mais de um item. */}
        {THEMES.length > 1 && (
          <SettingsPanel title={t("accentColor")}>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {THEMES.map((tObj) => (
                <ThemeCard
                  key={tObj.id}
                  id={tObj.id}
                  name={t(`themes.${tObj.id}.name`)}
                  tagline={t(`themes.${tObj.id}.tagline`)}
                  swatch={tObj.swatch}
                  isActive={tObj.id === theme}
                  onPick={() => setTheme(tObj.id)}
                />
              ))}
            </div>
          </SettingsPanel>
        )}
      </div>
    </section>
  );
}

function ActiveMark() {
  const t = useTranslations("Settings.appearance");
  return (
    <span className="inline-flex shrink-0 items-center text-azul">
      <Check aria-hidden className="size-[18px]" strokeWidth={2.4} />
      <span className="sr-only">{t("active")}</span>
    </span>
  );
}

function ModeCard({
  mode,
  isActive,
  onPick,
}: {
  mode: Mode;
  isActive: boolean;
  onPick: () => void;
}) {
  const t = useTranslations("Settings.appearance");
  const isLight = mode === "light";
  const Icon = isLight ? Sun : Moon;
  return (
    <button
      type="button"
      role="radio"
      onClick={onPick}
      aria-checked={isActive}
      aria-label={t("useMode", { mode: t(`modes.${mode}`) })}
      className={cn(
        CHOICE,
        "flex min-h-16 items-center gap-3",
        isActive ? "border-azul" : CHOICE_IDLE,
      )}
    >
      <Icon aria-hidden className="size-5 shrink-0 text-foreground" strokeWidth={1.8} />
      <span className="flex-1 text-sm font-medium capitalize text-foreground">
        {t(`modes.${mode}`)}
      </span>
      {isActive && <ActiveMark />}
    </button>
  );
}

function ThemeCard({
  id,
  name,
  tagline,
  swatch,
  isActive,
  onPick,
}: {
  id: ThemeId;
  name: string;
  tagline: string;
  swatch: string;
  isActive: boolean;
  onPick: () => void;
}) {
  const t = useTranslations("Settings.appearance");
  return (
    <button
      type="button"
      onClick={onPick}
      aria-pressed={isActive}
      aria-label={t("useTheme", { name })}
      className={cn(CHOICE, "grid gap-2", isActive ? "border-azul" : CHOICE_IDLE)}
    >
      <span className="flex items-center gap-3">
        <span
          aria-hidden
          className="size-6 shrink-0 rounded-full"
          style={{ background: swatch }}
        />
        <span className="flex-1 text-sm font-medium text-foreground">{name}</span>
        {isActive && <ActiveMark />}
      </span>
      <span className="text-xs text-muted-foreground">{tagline}</span>
      <span className="sr-only">{t("themeId", { id })}</span>
    </button>
  );
}
