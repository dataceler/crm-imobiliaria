'use client'

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'

import { createClient } from '@/lib/supabase/client'
import { useAuth } from '@/hooks/use-auth'
import { useRealtime } from '@/hooks/use-realtime'
import { Button } from '@/components/ui/button'
import { loadActivity } from '@/lib/dashboard/queries'
import type { ActivityItem } from '@/lib/dashboard/types'
import {
  browserTimeZone,
  loadOverview,
  needsSetup,
  parseOverviewRange,
  type DashboardOverview,
  type OverviewRange,
} from '@/lib/dashboard/overview'
import { derivePresence } from '@/lib/presence'

import { ActivityFeed } from '@/components/dashboard/activity-feed'
import { AttentionRow } from '@/components/dashboard/attention-row'
import { CampaignsCard } from '@/components/dashboard/campaigns-card'
import { isDisabledModule } from '@/lib/product'
import { KpiRow } from '@/components/dashboard/kpi-row'
import { MessageVolumeCard } from '@/components/dashboard/message-volume-card'
import { OverviewHeader } from '@/components/dashboard/overview-header'
import { PipelineCard } from '@/components/dashboard/pipeline-card'
import { ReplyQueueCard } from '@/components/dashboard/reply-queue-card'
import { SetupChecklist } from '@/components/dashboard/setup-checklist'
import { TeamCard } from '@/components/dashboard/team-card'
import { TodayView, type TodaySummary } from '@/components/dashboard/today-view'
import { PageHeader } from '@/components/layout/page-header'
import { Segmented } from '@/components/ui/segmented'
import { EmptyState } from '@/components/shared/empty-state'

const POLL_MS = 60_000
const REALTIME_DEBOUNCE_MS = 2_000

type DashboardView = 'today' | 'service'

export default function DashboardPage() {
  return (
    <Suspense fallback={null}>
      <DashboardSwitch />
    </Suspense>
  )
}

function partOfDay(date: Date): 'morning' | 'afternoon' | 'evening' {
  const h = date.getHours()
  if (h < 12) return 'morning'
  if (h < 18) return 'afternoon'
  return 'evening'
}

// A tela de entrada tem duas visões: "Hoje" (o que espera por quem abriu) e
// "Atendimento" (os números das conversas do WhatsApp, a visão que veio da
// base). A escolha fica na URL, em `?view=`.
function DashboardSwitch() {
  const t = useTranslations('Today')
  const tGreeting = useTranslations('Dashboard.overview.header')
  const router = useRouter()
  const searchParams = useSearchParams()
  const { profile } = useAuth()
  const view: DashboardView = searchParams.get('view') === 'service' ? 'service' : 'today'
  const [summary, setSummary] = useState<TodaySummary | null>(null)
  // A saudação depende da hora do aparelho: só depois de montar.
  const [part, setPart] = useState<'morning' | 'afternoon' | 'evening' | null>(null)
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPart(partOfDay(new Date()))
  }, [])

  const setView = useCallback(
    (next: DashboardView) => {
      const params = new URLSearchParams(searchParams.toString())
      if (next === 'today') params.delete('view')
      else params.set('view', next)
      const query = params.toString()
      router.replace(query ? `/dashboard?${query}` : '/dashboard', { scroll: false })
    },
    [router, searchParams],
  )

  const firstName = profile?.full_name?.trim().split(/\s+/)[0] || null
  const title = part
    ? firstName
      ? tGreeting(`greeting.${part}`, { name: firstName })
      : tGreeting(`greetingNoName.${part}`)
    : t('title')

  return (
    <>
      <PageHeader
        title={title}
        description={
          view === 'today'
            ? summary
              ? t('summary', { ...summary })
              : t('summaryLoading')
            : t('serviceLead')
        }
        actions={
          <Segmented<DashboardView>
            aria-label={t('viewLabel')}
            value={view}
            onChange={setView}
            options={[
              { value: 'today', label: t('viewToday') },
              { value: 'service', label: t('viewService') },
            ]}
          />
        }
      />
      {view === 'today' ? <TodayView onSummary={setSummary} /> : <ServiceOverview />}
    </>
  )
}

function ServiceOverview() {
  const t = useTranslations('Dashboard.overview')
  const router = useRouter()
  const searchParams = useSearchParams()
  const range = parseOverviewRange(searchParams.get('range'))
  const { defaultCurrency } = useAuth()

  const [overview, setOverview] = useState<DashboardOverview | null>(null)
  const [failed, setFailed] = useState(false)
  const [activity, setActivity] = useState<ActivityItem[] | null>(null)
  const [activityLoading, setActivityLoading] = useState(true)
  const [now, setNow] = useState(() => Date.now())
  const requestRef = useRef(0)
  const debounceRef = useRef<number | null>(null)

  const refresh = useCallback((days: OverviewRange) => {
    const request = ++requestRef.current
    loadOverview(createClient(), days, browserTimeZone())
      .then((data) => {
        if (request !== requestRef.current) return
        setOverview(data)
        setFailed(false)
        setNow(Date.now())
      })
      .catch((err) => {
        if (request !== requestRef.current) return
        console.error('[dashboard] overview failed:', err)
        setFailed(true)
      })
  }, [])

  useEffect(() => {
    refresh(range)
  }, [range, refresh])

  useEffect(() => {
    loadActivity(createClient(), 50)
      .then(setActivity)
      .catch((err) => console.error('[dashboard] activity failed:', err))
      .finally(() => setActivityLoading(false))
  }, [])

  useEffect(() => {
    const tick = window.setInterval(() => {
      setNow(Date.now())
      if (document.visibilityState === 'visible') refresh(range)
    }, POLL_MS)
    return () => window.clearInterval(tick)
  }, [range, refresh])

  useEffect(
    () => () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current)
    },
    [],
  )

  const scheduleRefresh = useCallback(() => {
    if (debounceRef.current) window.clearTimeout(debounceRef.current)
    debounceRef.current = window.setTimeout(() => refresh(range), REALTIME_DEBOUNCE_MS)
  }, [range, refresh])

  useRealtime({
    channelName: 'dashboard-overview',
    onMessageEvent: scheduleRefresh,
    onConversationEvent: scheduleRefresh,
  })

  const handleRangeChange = useCallback(
    (next: OverviewRange) => {
      const params = new URLSearchParams(searchParams.toString())
      params.set('range', String(next))
      params.set('view', 'service')
      setFailed(false)
      router.replace(`/dashboard?${params.toString()}`, { scroll: false })
    },
    [router, searchParams],
  )

  const data = overview?.days === range ? overview : null

  const onlineCount = useMemo(
    () =>
      (overview?.replies.team ?? []).filter(
        (m) => derivePresence(m.presence ?? undefined, m.lastSeenAt, now) === 'online',
      ).length,
    [overview, now],
  )

  if (failed && !data) {
    return (
      <div className="glass rounded-3xl">
        <EmptyState
          title={t('loadFailed')}
          action={
            <Button variant="secondary" size="sm" onClick={() => refresh(range)}>
              {t('retry')}
            </Button>
          }
        />
      </div>
    )
  }

  return (
    <div className="space-y-5">
      <OverviewHeader range={range} onRangeChange={handleRangeChange} />

      {data && needsSetup(data.setup) ? (
        <SetupChecklist setup={data.setup} />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <AttentionRow data={data} now={now} onlineCount={onlineCount} />
            <KpiRow data={data} currency={defaultCurrency} />
          </div>

          <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
            <MessageVolumeCard data={data} />
            <ReplyQueueCard data={data} now={now} />
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 2xl:grid-cols-3">
            <PipelineCard data={data} currency={defaultCurrency} />
            <TeamCard data={data} now={now} />
            {!isDisabledModule('/broadcasts') && (
              <div className="lg:col-span-2 2xl:col-span-1">
                <CampaignsCard data={data} />
              </div>
            )}
          </div>

          <ActivityFeed items={activity} loading={activityLoading} />
        </>
      )}
    </div>
  )
}
