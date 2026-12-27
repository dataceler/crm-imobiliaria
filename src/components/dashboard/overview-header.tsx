'use client'

import { useRouter } from 'next/navigation'
import { Briefcase, ChevronDown, Plus, Radio, UserPlus, Zap } from 'lucide-react'
import { useTranslations } from 'next-intl'

import { buttonVariants } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { OVERVIEW_RANGES, type OverviewRange } from '@/lib/dashboard/overview'
import { useCan } from '@/hooks/use-can'
import { isDisabledModule } from '@/lib/product'
import { WhatsAppHealthChip } from './whatsapp-health-chip'

const ALL_NEW_ITEMS = [
  { key: 'newContact', href: '/contacts', icon: UserPlus },
  { key: 'newDeal', href: '/pipelines', icon: Briefcase },
  { key: 'newBroadcast', href: '/broadcasts/new', icon: Radio },
  { key: 'newAutomation', href: '/automations/new', icon: Zap },
] as const

// Recorte do CRM Imob: sem atalho para módulo desligado.
const NEW_ITEMS = ALL_NEW_ITEMS.filter((item) => !isDisabledModule(item.href))

/**
 * Linha de controles da visão "Atendimento": a situação do WhatsApp, o
 * período dos números e o atalho de criar. A saudação e o resumo ficam na
 * cabeça da página (src/app/(dashboard)/dashboard/page.tsx).
 */
export function OverviewHeader({
  range,
  onRangeChange,
}: {
  range: OverviewRange
  onRangeChange: (range: OverviewRange) => void
}) {
  const t = useTranslations('Dashboard.overview.header')
  const router = useRouter()
  // Automação é do gestor: quem não administra não vê o atalho.
  const isManager = useCan('edit-settings')
  const newItems = NEW_ITEMS.filter((item) => isManager || item.key !== 'newAutomation')

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <WhatsAppHealthChip />
      <div className="flex flex-wrap items-center gap-2">
        <Tabs value={String(range)} onValueChange={(v) => onRangeChange(Number(v) as OverviewRange)}>
          <TabsList aria-label={t('rangeLabel')} data-pill-track data-pill-radius="999px" className="relative">
            {OVERVIEW_RANGES.map((r) => (
              <TabsTrigger key={r} value={String(r)} className="z-1">
                {t(`range.${r}`)}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <DropdownMenu>
          <DropdownMenuTrigger className={buttonVariants({ variant: 'secondary' })}>
            <Plus aria-hidden />
            {t('new')}
            <ChevronDown className="opacity-70" aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            {newItems.map(({ key, href, icon: Icon }) => (
              <DropdownMenuItem key={key} onClick={() => router.push(href)}>
                <Icon aria-hidden />
                {t(key)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  )
}
