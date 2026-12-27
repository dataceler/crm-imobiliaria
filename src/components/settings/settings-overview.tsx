'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { useTheme } from '@/hooks/use-theme';
import { CURRENCIES } from '@/lib/currency';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { StatusChip } from '@/components/ui/status-chip';

import { useBrowserNotifyState } from './browser-notifications-card';
import {
  SETTINGS_GROUPS,
  sectionsOf,
  type SettingsSection,
} from './settings-sections';

interface OverviewCounts {
  members: number | null;
  pendingInvites: number | null;
  templates: number | null;
  templatesPending: number | null;
  tags: number | null;
  customFields: number | null;
}

interface WhatsAppStatus {
  configured: boolean;
  connected: boolean;
}

const ROW =
  'flex min-h-14 w-full items-center gap-3 px-5 py-3 text-left transition-colors duration-200 hover:bg-muted/50';

/**
 * Visão geral: a lista de todas as seções, com o estado atual de cada uma à
 * direita. No celular ela é o menu das configurações.
 */
export function SettingsOverview({
  onSelect,
}: {
  onSelect: (section: SettingsSection) => void;
}) {
  const { user, profile, accountId, accountRole, defaultCurrency, canManageMembers } =
    useAuth();
  const { mode } = useTheme();
  const notifications = useBrowserNotifyState();
  const t = useTranslations('Settings.overview');
  const tGroups = useTranslations('Settings.groups');
  const tRoles = useTranslations('Settings.roles');
  const tSections = useTranslations('Settings.sections');
  const tAppearance = useTranslations('Settings.appearance');

  const [counts, setCounts] = useState<OverviewCounts | null>(null);
  const [countsLoading, setCountsLoading] = useState(true);
  // WhatsApp status is tracked separately: its health check decrypts the
  // token and pings Meta, which is far slower than the cheap count
  // queries. Gating it independently keeps a slow/flaky Meta round-trip
  // from blanking the rest of the landing.
  const [whatsapp, setWhatsapp] = useState<WhatsAppStatus | null>(null);
  const [whatsappLoading, setWhatsappLoading] = useState(true);

  useEffect(() => {
    if (!user || !accountId) return;
    let cancelled = false;
    const supabase = createClient();
    const acctId = accountId;

    // Cheap counts — resolve fast, render immediately.
    (async () => {
      setCountsLoading(true);
      const [membersRes, invitesRes, templatesTotal, templatesPending, tagsRes, fieldsRes] =
        await Promise.allSettled([
          fetch('/api/account/members', { cache: 'no-store' }).then((r) => r.json()),
          canManageMembers
            ? fetch('/api/account/invitations', { cache: 'no-store' }).then((r) =>
                r.json(),
              )
            : Promise.resolve(null),
          supabase
            .from('message_templates')
            .select('id', { count: 'exact', head: true })
            .eq('account_id', acctId),
          supabase
            .from('message_templates')
            .select('id', { count: 'exact', head: true })
            .eq('account_id', acctId)
            .eq('status', 'PENDING'),
          supabase
            .from('tags')
            .select('id', { count: 'exact', head: true })
            .eq('account_id', acctId),
          supabase.from('custom_fields').select('id', { count: 'exact', head: true }),
        ]);

      if (cancelled) return;

      const members =
        membersRes.status === 'fulfilled' && Array.isArray(membersRes.value?.members)
          ? membersRes.value.members.length
          : null;
      const pendingInvites =
        invitesRes.status === 'fulfilled' &&
        invitesRes.value &&
        Array.isArray(invitesRes.value.invitations)
          ? invitesRes.value.invitations.length
          : null;

      setCounts({
        members,
        pendingInvites,
        templates:
          templatesTotal.status === 'fulfilled'
            ? templatesTotal.value.count ?? null
            : null,
        templatesPending:
          templatesPending.status === 'fulfilled'
            ? templatesPending.value.count ?? null
            : null,
        tags: tagsRes.status === 'fulfilled' ? tagsRes.value.count ?? null : null,
        customFields:
          fieldsRes.status === 'fulfilled' ? fieldsRes.value.count ?? null : null,
      });
      setCountsLoading(false);
    })();

    // WhatsApp connection status — slower, independent.
    (async () => {
      setWhatsappLoading(true);
      const [row, health] = await Promise.allSettled([
        supabase
          .from('whatsapp_config')
          .select('phone_number_id')
          .eq('account_id', acctId)
          .maybeSingle(),
        fetch('/api/whatsapp/config', { cache: 'no-store' }).then((r) => r.json()),
      ]);
      if (cancelled) return;
      setWhatsapp({
        configured: row.status === 'fulfilled' && !!row.value.data?.phone_number_id,
        connected: health.status === 'fulfilled' && !!health.value?.connected,
      });
      setWhatsappLoading(false);
    })();

    return () => {
      cancelled = true;
    };
  }, [user?.id, accountId, canManageMembers]);

  const displayName = profile?.full_name || profile?.email || t('yourAccount');
  const initial = (profile?.full_name || profile?.email || 'U').charAt(0).toUpperCase();
  const currencyLabel =
    CURRENCIES.find((c) => c.code === defaultCurrency)?.label ?? defaultCurrency;

  // Estado de cada seção. Contagem que não carregou vira linha sem estado:
  // uma consulta que falha nunca apaga o caminho para a seção.
  const states: Partial<
    Record<SettingsSection, { loading?: boolean; value: ReactNode }>
  > = {
    appearance: {
      value: <span className="capitalize">{tAppearance(`modes.${mode}`)}</span>,
    },
    notifications: { value: t(`notifications.${notifications}`) },
    members: {
      loading: countsLoading,
      value:
        counts?.members == null
          ? null
          : `${t('membersCount', { count: counts.members })}${
              counts.pendingInvites
                ? ` · ${t('pendingInvites', { count: counts.pendingInvites })}`
                : ''
            }`,
    },
    deals: { value: currencyLabel },
    fields: {
      loading: countsLoading,
      value:
        counts?.tags == null && counts?.customFields == null
          ? null
          : `${t('tagsCount', { count: counts?.tags ?? 0 })} · ${t('fieldsCount', {
              count: counts?.customFields ?? 0,
            })}`,
    },
    whatsapp: {
      loading: whatsappLoading,
      value: !whatsapp?.configured ? (
        <StatusChip>{t('notSetup')}</StatusChip>
      ) : whatsapp.connected ? (
        <StatusChip tone="ok">{t('connected')}</StatusChip>
      ) : (
        <StatusChip tone="warn">{t('needsReconnecting')}</StatusChip>
      ),
    },
    templates: {
      loading: countsLoading,
      value:
        counts?.templates == null
          ? null
          : `${t('templatesCount', { count: counts.templates })}${
              counts.templatesPending
                ? ` · ${t('pendingReview', { count: counts.templatesPending })}`
                : ''
            }`,
    },
  };

  const chevron = (
    <ChevronRight
      aria-hidden
      className="size-4 shrink-0 text-muted-foreground"
      strokeWidth={1.8}
    />
  );

  return (
    <div className="max-w-3xl space-y-6">
      {/* Quem está usando: abre o perfil. */}
      <button
        type="button"
        onClick={() => onSelect('profile')}
        className="glass flex w-full items-center gap-4 rounded-3xl px-5 py-4 text-left transition-colors duration-200 hover:bg-card-2"
      >
        <Avatar size="lg" className="size-14">
          {profile?.avatar_url ? (
            <AvatarImage src={profile.avatar_url} alt="" />
          ) : null}
          <AvatarFallback className="bg-muted text-[1.1875rem] font-semibold text-foreground">
            {initial}
          </AvatarFallback>
        </Avatar>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[1.0625rem] font-semibold tracking-[-0.012em] text-foreground">
            {displayName}
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {[accountRole ? tRoles(accountRole) : null, profile?.email]
              .filter(Boolean)
              .join(' · ')}
          </span>
          <span className="sr-only">{tSections('profile')}</span>
        </span>
        {chevron}
      </button>

      {SETTINGS_GROUPS.filter((group) => group !== 'top').map((group) => (
        <section key={group}>
          <h2 className="px-5 pb-2 text-xs font-medium text-muted-foreground">
            {tGroups(group)}
          </h2>
          <ul className="glass divide-y divide-hairline overflow-hidden rounded-3xl">
            {sectionsOf(group)
              .filter((section) => section !== 'profile')
              .map((section) => {
                const state = states[section];
                return (
                  <li key={section}>
                    <button
                      type="button"
                      onClick={() => onSelect(section)}
                      className={ROW}
                    >
                      <span className="min-w-0 flex-1 text-sm font-medium text-foreground">
                        {tSections(section)}
                      </span>
                      {state?.loading ? (
                        <span className="h-4 w-20 shrink-0 animate-pulse rounded-full bg-muted">
                          <span className="sr-only">{t('loading')}</span>
                        </span>
                      ) : state?.value ? (
                        <span className="max-w-[55%] text-right text-xs text-muted-foreground tabular-nums">
                          {state.value}
                        </span>
                      ) : null}
                      {chevron}
                    </button>
                  </li>
                );
              })}
          </ul>
        </section>
      ))}
    </div>
  );
}
