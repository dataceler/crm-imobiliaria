import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

/**
 * Cabeça de cada seção das configurações: o título, uma frase de ajuda e,
 * à direita, a ação principal da seção (convidar, criar modelo). No celular
 * a ação desce para baixo do texto e ocupa a largura.
 */
export function SettingsPanelHead({
  title,
  description,
  action,
  className,
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'mb-5 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between',
        className,
      )}
    >
      <div className="min-w-0">
        <h2 className="section-title">{title}</h2>
        {description ? (
          <p className="mt-1 max-w-[62ch] text-sm text-muted-foreground">
            {description}
          </p>
        ) : null}
      </div>
      {action ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2 [&>*]:max-sm:flex-1">
          {action}
        </div>
      ) : null}
    </div>
  );
}
