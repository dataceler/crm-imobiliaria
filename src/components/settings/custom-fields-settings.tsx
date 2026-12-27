'use client';

import { useTranslations } from 'next-intl';

import { CustomFieldsPanel } from '@/components/contacts/custom-fields-manager';
import { SettingsPanel } from './settings-ui';

/**
 * Campos extras do contato: o mesmo painel que a tela de Contatos abre em
 * janela. Quem chama só mostra para gestor, e a RLS de `custom_fields`
 * recusa a gravação de quem não é.
 */
export function CustomFieldsSettings() {
  const t = useTranslations('Settings.tagsAndFields');

  return (
    <SettingsPanel title={t('fieldsTitle')} description={t('fieldsDesc')}>
      <CustomFieldsPanel />
    </SettingsPanel>
  );
}
