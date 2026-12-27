/**
 * Arquitetura das configurações.
 *
 * As seções são agrupadas por assunto, nas palavras do dono da imobiliária:
 * o que é dele ("Você"), o que é da empresa ("Imobiliária"), por onde os
 * leads chegam ("Canais") e o que só o técnico mexe ("Avançado"). A ordem
 * de `SETTINGS_SECTIONS` é a ordem em que aparecem na lista e na visão geral.
 *
 * O parâmetro da URL continua `?tab=`, para os links do resto do sistema
 * seguirem funcionando.
 */
export const SETTINGS_SECTIONS = [
  'overview',
  'profile',
  'security',
  'appearance',
  'notifications',
  'members',
  'deals',
  'fields',
  'inbox',
  'whatsapp',
  'templates',
  'quick-replies',
  'api',
] as const;

export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

export const DEFAULT_SECTION: SettingsSection = 'overview';

export type SettingsGroup = 'top' | 'you' | 'agency' | 'channels' | 'advanced';

export const SECTION_GROUP: Record<SettingsSection, SettingsGroup> = {
  overview: 'top',
  profile: 'you',
  security: 'you',
  appearance: 'you',
  notifications: 'you',
  members: 'agency',
  deals: 'agency',
  fields: 'agency',
  inbox: 'agency',
  whatsapp: 'channels',
  templates: 'channels',
  'quick-replies': 'channels',
  api: 'advanced',
};

/** Grupos na ordem da tela. `top` não tem título: é só a visão geral. */
export const SETTINGS_GROUPS: SettingsGroup[] = [
  'top',
  'you',
  'agency',
  'channels',
  'advanced',
];

export function sectionsOf(group: SettingsGroup): SettingsSection[] {
  return SETTINGS_SECTIONS.filter((s) => SECTION_GROUP[s] === group);
}

function isSection(value: string | null): value is SettingsSection {
  return !!value && (SETTINGS_SECTIONS as readonly string[]).includes(value);
}

/**
 * Converte o valor cru de `?tab=` em seção. As abas antigas (etiquetas e
 * campos personalizados) caem na seção que as juntou. Valor desconhecido
 * volta para a visão geral.
 */
export function resolveSection(raw: string | null): SettingsSection {
  if (raw === 'tags' || raw === 'custom-fields') return 'fields';
  if (isSection(raw)) return raw;
  return DEFAULT_SECTION;
}
