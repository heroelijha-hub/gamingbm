import { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getCachedSettings } from '@/lib/cache';
import {
  loadLocaleMessages,
  resolveAdminLocale,
  resolveStorefrontLocale,
} from '@/i18n/messages';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Administration',
  robots: {
    index: false,
    follow: false,
  },
};

export default async function AdminRootLayout({ children }: { children: React.ReactNode }) {
  let settings: Record<string, string> = {};
  try {
    settings = await getCachedSettings();
  } catch (error) {
    console.error('Failed to load settings for admin locale', error);
  }

  const storefrontLocale = resolveStorefrontLocale(settings);
  const adminLocale = resolveAdminLocale(settings);

  if (adminLocale !== storefrontLocale) {
    const adminMessages = await loadLocaleMessages(adminLocale);
    return (
      <NextIntlClientProvider locale={adminLocale} messages={adminMessages}>
        {children}
      </NextIntlClientProvider>
    );
  }

  return <>{children}</>;
}
