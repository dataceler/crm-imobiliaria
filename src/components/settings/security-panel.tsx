'use client';

import { PasswordForm } from './password-form';
import { SessionsCard } from './sessions-card';
import { SettingsPanelHead } from './settings-panel-head';
import { useTranslations } from 'next-intl';

/**
 * Senha e acesso: troca de senha e saída de todos os aparelhos.
 */
export function SecurityPanel() {
  const t = useTranslations('Settings.security');
  return (
    <section className="max-w-2xl">
      <SettingsPanelHead
        title={t('title')}
        description={t('description')}
      />
      <div className="space-y-6">
        <PasswordForm />
        <SessionsCard />
      </div>
    </section>
  );
}
