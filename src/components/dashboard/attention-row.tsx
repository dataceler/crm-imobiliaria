'use client'

import Link from 'next/link'
import { useState, type ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { useTranslations } from 'next-intl'

import type { DashboardOverview } from '@/lib/dashboard/overview'
import { minutesBetween } from '@/lib/dashboard/overview'
import { cn } from '@/lib/utils'
import { FailedMessagesDialog } from './failed-messages-dialog'
import { Skeleton } from './skeleton'
import { useFormatDuration } from './use-format-duration'

const ROW_CLASS =
  'flex min-h-14 w-full items-center gap-4 px-5 py-3 text-left transition-colors duration-200 hover:bg-muted/50'

function RowBody({
  value,
  urgent,
  label,
  meta,
}: {
  value: number
  /** Tem alguém esperando: o número fica na cor de alerta. */
  urgent: boolean
  label: string
  meta: ReactNode
}) {
  return (
    <>
      <span
        className={cn(
          'w-9 shrink-0 text-[1.1875rem] font-semibold tabular-nums tracking-[-0.01em]',
          urgent ? 'text-status-critical' : value > 0 ? 'text-foreground' : 'text-muted-foreground',
        )}
      >
        {value}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-foreground">{label}</span>
        <span className="block text-xs text-muted-foreground">{meta}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.8} aria-hidden />
    </>
  )
}

/** O que está pendente nas conversas agora. Cada linha abre a lista já filtrada. */
export function AttentionRow({
  data,
  now,
  onlineCount,
}: {
  data: DashboardOverview | null
  now: number
  onlineCount: number
}) {
  const t = useTranslations('Dashboard.overview.attention')
  const formatDuration = useFormatDuration()
  const [failedOpen, setFailedOpen] = useState(false)

  const a = data?.attention
  const oldest = a?.oldestWaitingSince
    ? formatDuration(minutesBetween(a.oldestWaitingSince, now))
    : null

  return (
    <section className="glass overflow-hidden rounded-3xl">
      <h2 className="px-5 pb-2 pt-4 text-[1.0625rem] font-semibold tracking-[-0.012em] text-foreground">
        {t('title')}
      </h2>
      {!a ? (
        <div className="space-y-2 px-5 pb-5">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-12 w-full rounded-2xl" />
          ))}
        </div>
      ) : (
        <div className="divide-y divide-hairline">
          <Link href="/inbox?filter=waiting" className={ROW_CLASS}>
            <RowBody
              value={a.waiting}
              urgent={a.waitingOverTarget > 0}
              label={t('waiting')}
              meta={
                oldest
                  ? t('waitingMeta', { wait: oldest, count: a.waitingOverTarget })
                  : t('waitingNone')
              }
            />
          </Link>
          <Link href="/inbox?filter=unassigned" className={ROW_CLASS}>
            <RowBody
              value={a.unassigned}
              urgent={false}
              label={t('unassigned')}
              meta={t('onlineNow', { count: onlineCount })}
            />
          </Link>
          <Link href="/inbox?filter=expiring" className={ROW_CLASS}>
            <RowBody
              value={a.windowsClosing}
              urgent={a.windowsClosing > 0}
              label={t('closing')}
              meta={t('closingMeta')}
            />
          </Link>
          <button type="button" className={ROW_CLASS} onClick={() => setFailedOpen(true)}>
            <RowBody
              value={a.failed}
              urgent={a.failed > 0}
              label={t('failed')}
              meta={t('failedMeta')}
            />
          </button>
        </div>
      )}
      {a ? (
        <FailedMessagesDialog
          open={failedOpen}
          onOpenChange={setFailedOpen}
          messages={a.failedMessages}
          total={a.failed}
        />
      ) : null}
    </section>
  )
}
