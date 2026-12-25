import { MetadataRoute } from 'next';
import { SITE_URL } from '@/lib/site';
import { getCachedSettings } from '@/lib/cache';

export const revalidate = 86400; // Revalidate robots.txt every 24 hours (ISR)

const DEFAULT_DISALLOW_PATHS = [
  '/admin/',
  '/admin',
  '/account/',
  '/account',
  '/checkout/',
  '/checkout',
  '/cart/',
  '/cart',
  '/wishlist/',
  '/wishlist',
  '/compare/',
  '/compare',
  '/order-tracking/',
  '/order-tracking',
  '/search',
  '/search/',
  '/api/',
  '/api',
  '/*?*q=',
  '/*?*sort=',
  '/*?*page=',
  '/*?*filter',
  '/*?*minPrice=',
  '/*?*maxPrice=',
  '/*?*rating=',
  '/*?*brand=',
  '/*?*view=',
  '/*?*category=',
  '/*?filter_cat=',
  '/*?column=',
  '/*?per_page=',
  '/*?rating_filter=',
  '/*?stock_status=',
  '/*?featured=',
  '/*?best_seller=',
  '/*?add-to-cart=',
  '/*?min_price=',
  '/*?max_price=',
];

// AI crawlers and aggressive commercial scrapers that exhaust DB compute & egress
const BLOCKED_SCRAPERS = [
  'GPTBot',
  'OAI-SearchBot',
  'ChatGPT-User',
  'CCBot',
  'PerplexityBot',
  'ClaudeBot',
  'Bytespider',
  'Meta-ExternalAgent',
  'FacebookBot',
  'Google-Extended',
  'Applebot-Extended',
  'AhrefsBot',
  'SemrushBot',
  'DotBot',
  'PetalBot',
  'MJ12bot',
  'DataForSeoBot',
  'Amazonbot',
  'BLEXBot',
  'Barkrowler',
  'ImagesiftBot',
  'YandexBot',
  'Baiduspider',
  'Sogou',
  'SeznamBot',
  'Diffbot',
  'Omgilibot',
  'Scrapy',
];

export default async function robots(): Promise<MetadataRoute.Robots> {
  const baseUrl = SITE_URL;

  // Anti-CPU & Anti-Egress: Use cached settings (0 DB hit)
  const settingsMap = await getCachedSettings();

  // Parse disallow paths from DB or use defaults
  let disallowPaths: string[] = DEFAULT_DISALLOW_PATHS;
  if (settingsMap['ROBOTS_DISALLOW_PATHS']) {
    try {
      const parsed = JSON.parse(settingsMap['ROBOTS_DISALLOW_PATHS']);
      if (Array.isArray(parsed)) {
        disallowPaths = parsed;
      }
    } catch {
      disallowPaths = DEFAULT_DISALLOW_PATHS;
    }
  }

  // Ensure filter/pagination query params remain disallowed
  const mandatoryDisallows = ['/*?*filter', '/*?*sort=', '/*?*page=', '/*?*rating='];
  const mergedDisallows = Array.from(new Set([...disallowPaths, ...mandatoryDisallows]));

  // Parse crawl delay (optional)
  const crawlDelay = settingsMap['ROBOTS_CRAWL_DELAY']
    ? parseInt(settingsMap['ROBOTS_CRAWL_DELAY'], 10)
    : undefined;

  return {
    rules: [
      {
        userAgent: BLOCKED_SCRAPERS,
        disallow: ['/'],
      },
      {
        userAgent: '*',
        allow: '/',
        disallow: mergedDisallows,
        ...(crawlDelay && !isNaN(crawlDelay) ? { crawlDelay } : {}),
      },
    ],
    sitemap: `${baseUrl}/sitemap.xml`,
  };
}
