'use client';

import { useTranslations } from 'next-intl';

import { cn } from '@/lib/utils';
import {
  SETTINGS_GROUPS,
  sectionsOf,
  type SettingsSection,
} from './settings-sections';

/**
 * Lista de seções à esquerda, só no computador. No celular quem faz esse
 * papel é a visão geral, que é a própria lista, e cada seção tem um voltar.
 */
export function SettingsRail({
  active,
  onSelect,
  className,
}: {
  active: SettingsSection;
  onSelect: (section: SettingsSection) => void;
  className?: string;
}) {
  const t = useTranslations('Settings');

  return (
    <nav
      aria-label={t('sectionsNav')}
      className={cn('flex flex-col gap-5', className)}
    >
      {SETTINGS_GROUPS.map((group) => (
        <div key={group}>
          {group !== 'top' ? (
            <h2 className="px-3 pb-1 text-xs font-medium text-muted-foreground">
              {t(`groups.${group}`)}
            </h2>
          ) : null}
          <ul className="flex flex-col gap-0.5">
            {sectionsOf(group).map((section) => {
              const isActive = section === active;
              return (
                <li key={section}>
                  <button
                    type="button"
                    onClick={() => onSelect(section)}
                    aria-current={isActive ? 'page' : undefined}
                    className={cn(
                      'flex min-h-11 w-full items-center rounded-2xl px-3 text-left text-sm text-foreground transition-colors duration-200',
                      isActive
                        ? 'bg-muted font-semibold'
                        : 'font-medium hover:bg-muted/50',
                    )}
                  >
                    {t(`sections.${section}`)}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}
