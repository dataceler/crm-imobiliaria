'use client'

import type { ReactNode } from 'react'
import { ArrowDown, ArrowUp, Info } from 'lucide-react'
import { useFormatter, useTranslations } from 'next-intl'

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { formatCurrency } from '@/lib/currency'
import { compare, ratio, type Change, type DashboardOverview } from '@/lib/dashboard/overview'
import { isDisabledModule } from '@/lib/product'
import { cn } from '@/lib/utils'
import { Skeleton } from './skeleton'
import { useFormatDuration } from './use-format-duration'

const CHANGE_CLASS = {
  good: 'text-status-good',
  bad: 'text-status-critical',
  neutral: 'text-muted-foreground',
} as const

/** Variação contra o período anterior: seta, percentual e, para leitor de tela, o sentido. */
function ChangeText({ change }: { change: Change }) {
  const t = useTranslations('Dashboard.overview.kpi')
  const Icon = change.trend === 'up' ? ArrowUp : change.trend === 'down' ? ArrowDown : null
  const label =
    change.percent == null
      ? change.trend === 'flat'
        ? t('noComparison')
        : t('new')
      : `${Math.abs(change.percent)}%`
  return (
    <span
      className={cn(
        'inline-flex items-center justify-end gap-1 text-xs font-medium tabular-nums',
        CHANGE_CLASS[change.tone],
      )}
    >
      {Icon ? <Icon className="size-3.5" strokeWidth={2} aria-hidden /> : null}
      {label}
      <span className="sr-only">
        {change.tone === 'good' ? t('better') : change.tone === 'bad' ? t('worse') : t('unchanged')}
      </span>
    </span>
  )
}

function MetricRow({
  title,
  info,
  value,
  note,
  change,
}: {
  title: string
  info: string
  value: ReactNode
  note?: ReactNode
  change: Change
}) {
  return (
    <div className="flex min-h-14 items-center gap-4 px-5 py-3">
      <dt className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-sm font-medium text-foreground">
          <span>{title}</span>
          <Tooltip>
            <TooltipTrigger
              className="-m-1.5 inline-flex shrink-0 rounded-full p-1.5 text-muted-foreground transition-colors duration-200 hover:text-foreground"
              aria-label={info}
            >
              <Info className="size-4" strokeWidth={1.8} />
            </TooltipTrigger>
            <TooltipContent>{info}</TooltipContent>
          </Tooltip>
        </span>
        {note ? <span className="block text-xs text-muted-foreground">{note}</span> : null}
      </dt>
      <dd className="shrink-0 text-right">
        <span className="block text-[1.1875rem] font-semibold leading-tight tabular-nums tracking-[-0.01em] text-foreground">
          {value}
        </span>
        <ChangeText change={change} />
      </dd>
    </div>
  )
}

/** Os números do período, em linhas, cada um comparado com o período anterior. */
export function KpiRow({ data, currency }: { data: DashboardOverview | null; currency: string }) {
  const t = useTranslations('Dashboard.overview.kpi')
  const format = useFormatter()
  const formatDuration = useFormatDuration()

  const body = () => {
    if (!data)
      return (
        <div className="space-y-2 px-5 pb-5">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-12 w-full rounded-2xl" />
          ))}
        </div>
      )
    const { kpis, replies } = data
    const readRate = ratio(kpis.broadcastRead, kpis.broadcastDelivered)
    const readRatePrevious = ratio(kpis.broadcastReadPrevious, kpis.broadcastDeliveredPrevious)
    return (
      <dl className="divide-y divide-hairline">
        <MetricRow
          title={t('newConversations')}
          info={t('newConversationsInfo')}
          value={format.number(kpis.newConversations)}
          change={compare(kpis.newConversations, kpis.newConversationsPrevious)}
        />
        <MetricRow
          title={t('medianReply')}
          info={t('medianReplyInfo')}
          value={replies.medianHuman == null ? t('none') : formatDuration(replies.medianHuman)}
          note={t('target', { minutes: data.replyTargetMinutes })}
          change={compare(replies.medianHuman, replies.medianHumanPrevious, true)}
        />
        <MetricRow
          title={t('resolved')}
          info={t('resolvedInfo')}
          value={format.number(kpis.resolved)}
          change={compare(kpis.resolved, kpis.resolvedPrevious)}
        />
        <MetricRow
          title={t('dealsWon')}
          info={t('dealsWonInfo')}
          value={format.number(kpis.dealsWon)}
          note={kpis.dealsWon ? formatCurrency(kpis.dealsWonValue, currency) : undefined}
          change={compare(kpis.dealsWon, kpis.dealsWonPrevious)}
        />
        {!isDisabledModule('/broadcasts') ? (
          <MetricRow
            title={t('readRate')}
            info={t('readRateInfo')}
            value={
              readRate == null
                ? t('none')
                : format.number(readRate, { style: 'percent', maximumFractionDigits: 0 })
            }
            change={compare(readRate, readRatePrevious)}
          />
        ) : null}
      </dl>
    )
  }

  return (
    <section className="glass overflow-hidden rounded-3xl">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 px-5 pb-2 pt-4">
        <h2 className="text-[1.0625rem] font-semibold tracking-[-0.012em] text-foreground">
          {t('title')}
        </h2>
        {data ? (
          <p className="text-xs text-muted-foreground">{t(`vsPrevious.${data.days}`)}</p>
        ) : null}
      </div>
      {body()}
    </section>
  )
}
