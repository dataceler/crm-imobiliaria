import type { ComponentType } from 'react'
import { cn } from '@/lib/utils'

import { useTranslations } from 'next-intl'

/**
 * Shared empty-state panel for charts that can't render meaningfully
 * without a minimum amount of data. Kept minimal and uniform so the
 * three empty states on the dashboard don't each feel like a
 * different widget.
 */
export function EmptyState({
  title,
  hint,
  className,
}: {
  title?: string
  hint?: string
  /** Aceito por compatibilidade: o vazio é só texto, sem ícone de enfeite. */
  icon?: ComponentType<{ className?: string }>
  className?: string
}) {
  const t = useTranslations('Dashboard.emptyState')
  const defaultTitle = t('title')
  
  return (
    <div
      className={cn(
        'flex h-full min-h-32 flex-col items-center justify-center gap-1.5 px-4 py-6 text-center',
        className,
      )}
    >
      <p className="text-sm font-semibold text-foreground">{title || defaultTitle}</p>
      {hint && <p className="max-w-[40ch] text-sm text-muted-foreground">{hint}</p>}
    </div>
  )
}
