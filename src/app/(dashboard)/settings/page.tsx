'use client';

import { Suspense, useEffect, type ReactNode } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ChevronLeft } from 'lucide-react';

import { PageHeader } from '@/components/layout/page-header';
import { BrowserNotificationsCard } from '@/components/settings/browser-notifications-card';
import { SettingsRail } from '@/components/settings/settings-rail';
import { SettingsOverview } from '@/components/settings/settings-overview';
import { ProfileForm } from '@/components/settings/profile-form';
import { SecurityPanel } from '@/components/settings/security-panel';
import { AppearancePanel } from '@/components/settings/appearance-panel';
import { WhatsAppConfig } from '@/components/settings/whatsapp-config';
import { TemplateManager } from '@/components/settings/template-manager';
import { QuickRepliesManager } from '@/components/settings/quick-replies-manager';
import { FieldsAndTagsPanel } from '@/components/settings/fields-and-tags-panel';
import { DealsSettings } from '@/components/settings/deals-settings';
import { InboxSettings } from '@/components/settings/inbox-settings';
import { MembersTab } from '@/components/settings/members-tab';
import { ApiKeysSettings } from '@/components/settings/api-keys-settings';
import {
  resolveSection,
  type SettingsSection,
} from '@/components/settings/settings-sections';

// `useSearchParams` opts this page out of static prerendering unless it
// sits under a Suspense boundary. Without one, the production build hits
// the "missing Suspense with CSR bailout" error and the whole page bails
// to client-side rendering — shipping a settings screen whose rail never
// wires up its click handlers. You land on the section the URL carried
// (the account-menu Settings link points at `?tab=whatsapp`) and can't
// navigate away. Mirror the login/signup split: a thin wrapper supplies
// the boundary; the inner component reads the query string.
export default function SettingsPage() {
  return (
    <Suspense fallback={null}>
      <SettingsPageInner />
    </Suspense>
  );
}

function SettingsPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const t = useTranslations('Settings');

  // The URL (`?tab=`) is the single source of truth for the active
  // section — deep-linkable, and it keeps the existing links in the
  // app sidebar/header working. Legacy tab values (tags, custom-fields)
  // resolve onto their new home; unknown/empty → the Overview landing.
  const section = resolveSection(searchParams.get('tab'));

  const go = (next: SettingsSection) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set('tab', next);
    const url = `/settings?${params.toString()}`;
    // Quem abre uma seção pela visão geral espera que o voltar do aparelho
    // traga a lista de novo. Entre seções, a troca não enche o histórico.
    if (section === 'overview') router.push(url, { scroll: false });
    else router.replace(url, { scroll: false });
  };

  // Quem rola é o <main> da casca, e ele guarda a posição entre seções.
  // Sem isto, tocar no fim da lista abriria a seção já rolada.
  useEffect(() => {
    document.getElementById('conteudo')?.scrollTo({ top: 0 });
  }, [section]);

  const panel: Record<SettingsSection, ReactNode> = {
    overview: <SettingsOverview onSelect={go} />,
    profile: <ProfileForm />,
    security: <SecurityPanel />,
    appearance: <AppearancePanel />,
    notifications: <BrowserNotificationsCard />,
    whatsapp: <WhatsAppConfig />,
    templates: <TemplateManager />,
    'quick-replies': <QuickRepliesManager />,
    fields: <FieldsAndTagsPanel />,
    inbox: <InboxSettings />,
    deals: <DealsSettings />,
    members: <MembersTab />,
    api: <ApiKeysSettings />,
  };

  const isOverview = section === 'overview';

  return (
    <>
      {/* No celular, dentro de uma seção, o título dela já é o da tela. */}
      <PageHeader
        title={t('pageTitle')}
        description={t('pageDesc')}
        className={isOverview ? undefined : 'max-lg:sr-only'}
      />

      <div className="grid gap-6 lg:grid-cols-[220px_minmax(0,1fr)] lg:items-start lg:gap-8">
        <SettingsRail
          active={section}
          onSelect={go}
          className="hidden lg:sticky lg:top-8 lg:flex lg:max-h-[calc(100dvh-4rem)] lg:overflow-y-auto"
        />
        <div className="min-w-0">
          {isOverview ? null : (
            <button
              type="button"
              onClick={() => go('overview')}
              className="-ml-2 mb-2 inline-flex min-h-11 items-center gap-1 rounded-full pr-3 pl-1 text-sm font-medium text-muted-foreground transition-colors duration-200 hover:text-foreground lg:hidden"
            >
              <ChevronLeft aria-hidden className="size-5" strokeWidth={1.8} />
              {t('pageTitle')}
            </button>
          )}
          {panel[section]}
        </div>
      </div>
    </>
  );
}
