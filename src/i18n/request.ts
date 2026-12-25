import { getRequestConfig } from 'next-intl/server';
import { getCachedSettings } from '@/lib/cache';
import { loadLocaleMessages, resolveStorefrontLocale } from './messages';

// Anti-Compute / ISR: Never call headers() or cookies() here.
// Admin-specific locale overrides are applied in src/app/admin/layout.tsx.
export default getRequestConfig(async () => {
  let settings: Record<string, string> = {};
  try {
    settings = await getCachedSettings();
  } catch (error) {
    console.error('Failed to fetch cached i18n settings', error);
  }

  const locale = resolveStorefrontLocale(settings);
  const messages = await loadLocaleMessages(locale);

  return {
    locale,
    messages,
  };
});
