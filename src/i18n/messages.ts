export type SupportedLocale = 'en' | 'fr' | 'es' | 'de';

export function normalizeLocale(value?: string): SupportedLocale {
  if (value === 'fr' || value === 'es' || value === 'de' || value === 'en') {
    return value;
  }
  return 'en';
}

export function resolveStorefrontLocale(settings: Record<string, string>): SupportedLocale {
  const activeLanguage = normalizeLocale(settings.active_language);
  const translationScope = settings.translation_scope || 'all';
  if (translationScope === 'admin_only') {
    return 'en';
  }
  return activeLanguage;
}

export function resolveAdminLocale(settings: Record<string, string>): SupportedLocale {
  const activeLanguage = normalizeLocale(settings.active_language);
  const translationScope = settings.translation_scope || 'all';
  if (translationScope === 'frontend_only') {
    return 'en';
  }
  return activeLanguage;
}

export async function loadLocaleMessages(locale: SupportedLocale) {
  switch (locale) {
    case 'fr':
      return (await import('../../messages/fr.json')).default;
    case 'es':
      return (await import('../../messages/es.json')).default;
    case 'de':
      return (await import('../../messages/de.json')).default;
    case 'en':
    default:
      return (await import('../../messages/en.json')).default;
  }
}
