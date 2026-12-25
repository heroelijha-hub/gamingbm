import { unstable_cache } from 'next/cache';
import prisma from '@/lib/prisma';

export const PUBLIC_CACHE_TTL = 86400; // 24 hours

// Sensitive secret keys that must NEVER be leaked to public cache or RSC props
const HIDDEN_SETTING_KEYS = new Set([
  'STRIPE_SECRET_KEY',
  'PAYPAL_SECRET',
  'CRON_SECRET',
  'SMTP_PASSWORD',
  'SMTP_PASS',
  'SMTP_HOST',
  'SMTP_USER',
  'CONTACT_RECEIVER_EMAIL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SETUP_TOKEN',
]);

const isUuid = (str: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(str);

export function trimProductCardImages<T extends { images: string[] }>(items: T[]): T[] {
  return items.map((item) => ({
    ...item,
    images: Array.isArray(item.images) ? item.images.slice(0, 2) : [],
  }));
}

// Anti-Egress #1: Strict projection for product cards/grids (excludes heavy columns: description, shortDescription, attributes, variations, etc.)
export const PRODUCT_CARD_SELECT = {
  id: true,
  title: true,
  slug: true,
  price: true,
  compareAtPrice: true,
  images: true,
  type: true,
  stock: true,
  isBestSeller: true,
  isDealOfTheDay: true,
  discountLabel: true,
  categories: {
    select: {
      id: true,
      name: true,
      slug: true,
    }
  },
  reviews: {
    where: { isApproved: true },
    select: {
      rating: true,
    }
  }
} as const;

// Anti-Egress #1: Strict projection for blog article cards (excludes heavy HTML content)
export const ARTICLE_CARD_SELECT = {
  id: true,
  title: true,
  slug: true,
  image: true,
  excerpt: true,
  category: true,
  authorName: true,
  metaDescription: true,
  createdAt: true,
  updatedAt: true,
  _count: {
    select: {
      comments: { where: { isApproved: true } }
    }
  }
} as const;

// Resilient retry helper for transient Neon scale-to-zero cold-start errors
function isTransientDbError(error: any): boolean {
  const name = String(error?.name || '');
  const code = String(error?.code || error?.errorCode || '');
  const message = String(error?.message || '');
  return (
    name === 'PrismaClientInitializationError' ||
    code === 'P1001' ||
    code === 'P1017' ||
    message.includes("Can't reach database server") ||
    message.includes('Connection closed')
  );
}

async function withDbRetry<T>(fn: () => Promise<T>, retries = 2): Promise<T> {
  let lastError: any;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (attempt < retries && isTransientDbError(error)) {
        const delayMs = 1000 * (attempt + 1);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }
      throw error;
    }
  }
  throw lastError;
}

// Helper to get raw settings with minimal projection, excluding secrets and heavy PREVIEW_* drafts
async function fetchSettings() {
  const settingsDb = await withDbRetry(() =>
    prisma.setting.findMany({
      where: {
        NOT: {
          key: { startsWith: 'PREVIEW_' },
        },
      },
      select: { key: true, value: true },
    })
  );
  return settingsDb
    .filter((s) => !HIDDEN_SETTING_KEYS.has(s.key) && !s.key.startsWith('PREVIEW_'))
    .reduce((acc, s) => ({ ...acc, [s.key]: s.value }), {} as Record<string, string>);
}

// Cached version of global settings (24h)
export const getCachedSettings = unstable_cache(
  async () => fetchSettings(),
  ['global-settings'],
  { tags: ['settings'], revalidate: PUBLIC_CACHE_TTL }
);

// Cached contact settings derived from global settings (0 extra DB query)
export const getCachedContactSettings = async () => {
  const settingsMap = await getCachedSettings();
  return {
    title: settingsMap.CONTACT_TITLE !== undefined ? settingsMap.CONTACT_TITLE : 'Content Responsibility',
    slug: settingsMap.CONTACT_SLUG !== undefined ? settingsMap.CONTACT_SLUG : 'contact',
    text:
      settingsMap.CONTACT_TEXT !== undefined
        ? settingsMap.CONTACT_TEXT
        : `Als Diensteanbieter sind wir gemäß § 7 Abs. 1 TMG für eigene Inhalte auf diesen Seiten nach den allgemeinen Gesetzen verantwortlich.\n\nNach §§ 8 bis 10 TMG sind wir als Diensteanbieter jedoch nicht verpflichtet, übermittelte oder gespeicherte fremde Informationen zu überwachen oder nach Umständen zu forschen, die auf eine rechtswidrige Tätigkeit hinweisen.\n\nVerpflichtungen zur Entfernung oder Sperrung der Nutzung von Informationen nach den allgemeinen Gesetzen bleiben hiervon unberührt.`,
    address:
      settingsMap.CONTACT_ADDRESS !== undefined
        ? settingsMap.CONTACT_ADDRESS
        : 'Chaussée de Tirlemont 110, 5030 Gembloux, BELGIQUE\nLondon, UK',
    phone: settingsMap.CONTACT_PHONE !== undefined ? settingsMap.CONTACT_PHONE : '+32456761781',
    emailDisplay: settingsMap.CONTACT_EMAIL_DISPLAY !== undefined ? settingsMap.CONTACT_EMAIL_DISPLAY : 'info@gamingbm.com',
    formRecipient: settingsMap.CONTACT_FORM_RECIPIENT || 'info@gamingbm.com',
    bottomText: settingsMap.CONTACT_BOTTOM_TEXT !== undefined ? settingsMap.CONTACT_BOTTOM_TEXT : '',
    phonePlaceholder: settingsMap.CONTACT_PHONE_PLACEHOLDER !== undefined ? settingsMap.CONTACT_PHONE_PLACEHOLDER : '+32 XXX .....',
  };
};

// Cached single product detail (Allowed to load full fields only on single page, minimal projection on linked products)
export const getCachedProductBySlug = async (slug: string) => {
  return unstable_cache(
    async () => {
      const encodedSlugLower = encodeURIComponent(slug).toLowerCase();
      const encodedSlugUpper = encodeURIComponent(slug);
      let decodedSlug = slug;
      try { decodedSlug = decodeURIComponent(slug); } catch {}

      const product = await prisma.product.findFirst({
        where: {
          OR: [
            { slug: slug },
            { slug: encodedSlugLower },
            { slug: encodedSlugUpper },
            { slug: decodedSlug }
          ]
        },
        include: {
          categories: { select: { id: true, name: true, slug: true } },
          Product_ForceSales_A: {
            select: { id: true, title: true, slug: true, price: true, images: true }
          },
          Product_SaleTogether_A: {
            select: { id: true, title: true, slug: true, price: true, images: true }
          },
          brand: true,
          tags: true,
          reviews: {
            where: { isApproved: true },
            orderBy: { createdAt: 'desc' },
            include: { user: { select: { email: true } } }
          }
        }
      });

      if (!product) return null;

      // RGPD: Never leak raw emails to client RSC payload
      const sanitizedReviews = product.reviews.map((r) => ({
        id: r.id,
        productId: r.productId,
        rating: r.rating,
        comment: r.comment,
        createdAt: r.createdAt,
        reviewerName: r.reviewerName || (r.user?.email ? r.user.email.split('@')[0] : 'Kunde'),
      }));

      return {
        ...product,
        Product_ForceSales_A: trimProductCardImages(product.Product_ForceSales_A),
        Product_SaleTogether_A: trimProductCardImages(product.Product_SaleTogether_A),
        reviews: sanitizedReviews,
      };
    },
    ['product-details', slug],
    { tags: ['products', `product-${slug}`], revalidate: PUBLIC_CACHE_TTL }
  )();
};

export const getCachedRelatedProducts = async (categoryIds: string[], excludeProductId: string) => {
  const sortedIds = [...categoryIds].sort();
  return unstable_cache(
    async () => {
      const items = await prisma.product.findMany({
        where: {
          categories: { some: { id: { in: categoryIds } } },
          id: { not: excludeProductId },
          isDeleted: false,
        },
        select: PRODUCT_CARD_SELECT,
        take: 4,
      });
      return trimProductCardImages(items);
    },
    ['related-products', sortedIds.join(','), excludeProductId],
    { tags: ['products'], revalidate: PUBLIC_CACHE_TTL }
  )();
};

// Caching for Homepage best sellers (Minimal projection)
export const getCachedBestSellers = unstable_cache(
  async () => {
    const items = await prisma.product.findMany({
      where: { isBestSeller: true, isDeleted: false },
      take: 8,
      select: PRODUCT_CARD_SELECT,
      orderBy: { createdAt: 'desc' }
    });
    return trimProductCardImages(items);
  },
  ['home-best-sellers'],
  { tags: ['products'], revalidate: PUBLIC_CACHE_TTL }
);

// Caching for Homepage latest products (Minimal projection)
export const getCachedLatestProducts = unstable_cache(
  async () => {
    const items = await prisma.product.findMany({
      where: { isDeleted: false },
      take: 8,
      orderBy: { createdAt: 'desc' },
      select: PRODUCT_CARD_SELECT,
    });
    return trimProductCardImages(items);
  },
  ['home-latest-products'],
  { tags: ['products'], revalidate: PUBLIC_CACHE_TTL }
);

// Caching categories tree (Minimal projection)
export const getCachedCategoriesTree = unstable_cache(
  async () => withDbRetry(() => prisma.category.findMany({
    where: { parentId: null },
    select: {
      id: true,
      name: true,
      slug: true,
      children: {
        select: {
          id: true,
          name: true,
          slug: true,
        }
      }
    },
    orderBy: { name: 'asc' }
  })),
  ['categories-tree'],
  { tags: ['categories'], revalidate: PUBLIC_CACHE_TTL }
);

// Caching single category metadata lookup (used in /shop and /product-category/[slug])
export const getCachedCategoryBySlug = async (rawSlug: string) => {
  let decodedSlug = rawSlug;
  try { decodedSlug = decodeURIComponent(rawSlug); } catch {}
  const normalized = decodedSlug.trim();

  return unstable_cache(
    async () => {
      const orConditions: any[] = [
        { slug: normalized },
        { slug: rawSlug },
      ];
      if (isUuid(rawSlug)) {
        orConditions.push({ id: rawSlug });
      }
      if (isUuid(normalized) && normalized !== rawSlug) {
        orConditions.push({ id: normalized });
      }
      return prisma.category.findFirst({
        where: { OR: orConditions },
        select: {
          id: true,
          name: true,
          slug: true,
          metaTitle: true,
          metaDescription: true,
          metaKeywords: true,
        }
      });
    },
    ['category-by-slug', normalized],
    { tags: ['categories'], revalidate: PUBLIC_CACHE_TTL }
  )();
};

// Caching global product counts for layout badges
export const getCachedProductCounts = unstable_cache(
  async () => withDbRetry(async () => {
    const [newCount, hotCount, saleCount] = await Promise.all([
      prisma.product.count({ where: { isDeleted: false } }),
      prisma.product.count({ where: { isDeleted: false, orderItems: { some: {} } } }),
      prisma.product.count({ where: { isDeleted: false, compareAtPrice: { not: null } } })
    ]);
    return { newCount, hotCount, saleCount };
  }),
  ['layout-product-counts'],
  { tags: ['products'], revalidate: PUBLIC_CACHE_TTL }
);

// Anti-CPU: Caching shop filter metadata (categories, brands, price range)
export const getCachedShopFilterMetadata = unstable_cache(
  async () => withDbRetry(async () => {
    const [allCategories, allBrands, priceAgg] = await Promise.all([
      prisma.category.findMany({
        select: {
          id: true,
          name: true,
          slug: true,
          metaDescription: true,
          _count: {
            select: { products: { where: { isDeleted: false } } }
          }
        },
        orderBy: { name: 'asc' }
      }),
      prisma.brand.findMany({
        select: {
          id: true,
          name: true,
          slug: true,
          _count: {
            select: { products: { where: { isDeleted: false } } }
          }
        },
        orderBy: { name: 'asc' }
      }),
      prisma.product.aggregate({
        where: { isDeleted: false },
        _min: { price: true },
        _max: { price: true }
      })
    ]);

    return {
      allCategories,
      allBrands,
      globalMinPrice: Math.floor(priceAgg._min?.price || 0),
      globalMaxPrice: Math.ceil(priceAgg._max?.price || 1000)
    };
  }),
  ['shop-filter-metadata'],
  { tags: ['categories', 'brands', 'products'], revalidate: PUBLIC_CACHE_TTL }
);

// Cached /shop product listing with normalized keys, bounded page (max 200), bounded rating query (max 250)
export interface ShopQueryInput {
  categories: string[];
  brands: string[];
  minPrice?: number;
  maxPrice?: number;
  ratings: number[];
  sort?: string;
  page?: number;
  limit?: number;
}

export const getCachedShopProducts = async (input: ShopQueryInput) => {
  const categories = Array.from(new Set(input.categories.map((c) => c.trim()).filter(Boolean))).sort();
  const brands = Array.from(new Set(input.brands.map((b) => b.trim()).filter(Boolean))).sort();
  const ratings = Array.from(
    new Set(
      input.ratings
        .map((r) => Math.floor(Number(r)))
        .filter((r) => Number.isFinite(r) && r >= 0 && r <= 5)
    )
  ).sort((a, b) => a - b);
  const minPrice = input.minPrice !== undefined && Number.isFinite(input.minPrice) ? input.minPrice : null;
  const maxPrice = input.maxPrice !== undefined && Number.isFinite(input.maxPrice) ? input.maxPrice : null;
  const sort = input.sort === 'price_asc' || input.sort === 'price_desc' ? input.sort : 'newest';
  const page = Math.min(Math.max(1, Math.floor(Number(input.page) || 1)), 200);
  const limit = Math.min(Math.max(1, Math.floor(Number(input.limit) || 12)), 48);

  const cacheKey = JSON.stringify({ categories, brands, minPrice, maxPrice, ratings, sort, page, limit });

  return unstable_cache(
    async () => {
      const where: any = { isDeleted: false };

      if (categories.length > 0) {
        const catUuids = categories.filter(isUuid);
        const catSlugs = categories.filter((s) => !isUuid(s));
        const catConditions: any[] = [];
        if (catSlugs.length > 0) catConditions.push({ slug: { in: catSlugs } });
        if (catUuids.length > 0) catConditions.push({ id: { in: catUuids } });

        if (catConditions.length > 0) {
          where.categories = { some: { OR: catConditions } };
        }
      }

      if (brands.length > 0) {
        const brandUuids = brands.filter(isUuid);
        const brandSlugs = brands.filter((s) => !isUuid(s));
        const brandConditions: any[] = [];
        if (brandSlugs.length > 0) {
          brandConditions.push({ slug: { in: brandSlugs } });
          brandConditions.push({ name: { in: brandSlugs } });
        }
        if (brandUuids.length > 0) {
          brandConditions.push({ id: { in: brandUuids } });
        }

        if (brandConditions.length > 0) {
          where.brand = { OR: brandConditions };
        }
      }

      if (minPrice !== null || maxPrice !== null) {
        where.price = {};
        if (minPrice !== null) where.price.gte = minPrice;
        if (maxPrice !== null) where.price.lte = maxPrice;
      }

      let orderBy: any = { createdAt: 'desc' };
      if (sort === 'price_asc') orderBy = { price: 'asc' };
      if (sort === 'price_desc') orderBy = { price: 'desc' };

      if (ratings.length === 0) {
        const [totalResults, items] = await Promise.all([
          prisma.product.count({ where }),
          prisma.product.findMany({
            where,
            select: PRODUCT_CARD_SELECT,
            orderBy,
            take: limit,
            skip: (page - 1) * limit,
          }),
        ]);
        return {
          totalResults,
          paginatedProducts: trimProductCardImages(items),
          page,
        };
      }

      // Bounded in-memory rating filter (NEVER unbounded findMany)
      const items = await prisma.product.findMany({
        where,
        select: PRODUCT_CARD_SELECT,
        orderBy,
        take: 250,
      });

      const filtered = items.filter((p) => {
        const avg =
          p.reviews && p.reviews.length > 0
            ? p.reviews.reduce((acc, curr) => acc + curr.rating, 0) / p.reviews.length
            : 0;
        const roundedAvg = Math.round(avg);
        return ratings.includes(roundedAvg) || (ratings.includes(0) && (!p.reviews || p.reviews.length === 0));
      });

      const sliced = filtered.slice((page - 1) * limit, page * limit);
      return {
        totalResults: filtered.length,
        paginatedProducts: trimProductCardImages(sliced),
        page,
      };
    },
    ['shop-products', cacheKey],
    { tags: ['products', 'categories', 'brands'], revalidate: PUBLIC_CACHE_TTL }
  )();
};

// Caching special listing pages: Sale
export const getCachedSaleProducts = unstable_cache(
  async (limit: number = 30) => {
    const safeLimit = Math.min(Math.max(1, Number(limit) || 30), 60);
    const items = await withDbRetry(() =>
      prisma.product.findMany({
        where: {
          isDeleted: false,
          compareAtPrice: { not: null }
        },
        select: PRODUCT_CARD_SELECT,
        orderBy: { updatedAt: 'desc' },
        take: safeLimit
      })
    );
    return trimProductCardImages(items);
  },
  ['cached-sale-products'],
  { tags: ['products'], revalidate: PUBLIC_CACHE_TTL }
);

// Caching special listing pages: New Arrivals
export const getCachedNewArrivals = unstable_cache(
  async (limit: number = 24) => {
    const safeLimit = Math.min(Math.max(1, Number(limit) || 24), 60);
    const items = await withDbRetry(() =>
      prisma.product.findMany({
        where: { isDeleted: false },
        select: PRODUCT_CARD_SELECT,
        orderBy: { createdAt: 'desc' },
        take: safeLimit
      })
    );
    return trimProductCardImages(items);
  },
  ['cached-new-arrivals'],
  { tags: ['products'], revalidate: PUBLIC_CACHE_TTL }
);

// Caching special listing pages: Hot Products
export const getCachedHotProducts = unstable_cache(
  async (limit: number = 30) => {
    const safeLimit = Math.min(Math.max(1, Number(limit) || 30), 60);
    const items = await withDbRetry(() =>
      prisma.product.findMany({
        where: { isDeleted: false },
        select: PRODUCT_CARD_SELECT,
        orderBy: {
          orderItems: {
            _count: 'desc'
          }
        },
        take: safeLimit
      })
    );
    return trimProductCardImages(items);
  },
  ['cached-hot-products'],
  { tags: ['products'], revalidate: PUBLIC_CACHE_TTL }
);

// Caching blog articles listing
export const getCachedBlogArticles = unstable_cache(
  async () => withDbRetry(() => prisma.article.findMany({
    where: { isPublished: true },
    select: ARTICLE_CARD_SELECT,
    orderBy: { createdAt: 'desc' }
  })),
  ['cached-blog-articles'],
  { tags: ['articles'], revalidate: PUBLIC_CACHE_TTL }
);

// Caching single published article detail (no cookies/auth calls)
export const getCachedArticleBySlug = async (slug: string) => {
  return unstable_cache(
    async () => prisma.article.findFirst({
      where: { slug, isPublished: true },
      include: {
        comments: {
          where: { isApproved: true },
          orderBy: { createdAt: 'desc' }
        }
      }
    }),
    ['article-details', slug],
    { tags: ['articles'], revalidate: PUBLIC_CACHE_TTL }
  )();
};

// Caching blog sidebar (recent articles + recent approved comments)
export const getCachedBlogSidebarData = async (excludeArticleId?: string) => {
  const key = excludeArticleId || 'all';
  return unstable_cache(
    async () => {
      const [recentArticles, recentComments] = await Promise.all([
        prisma.article.findMany({
          where: {
            isPublished: true,
            ...(excludeArticleId ? { id: { not: excludeArticleId } } : {}),
          },
          orderBy: { createdAt: 'desc' },
          take: 5,
          select: { id: true, title: true, slug: true },
        }),
        prisma.articleComment.findMany({
          where: { isApproved: true },
          take: 5,
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            author: true,
            createdAt: true,
            article: { select: { slug: true, title: true } },
          },
        }),
      ]);
      return { recentArticles, recentComments };
    },
    ['blog-sidebar', key],
    { tags: ['articles'], revalidate: PUBLIC_CACHE_TTL }
  )();
};

// Caching related and next article for blog detail page (strict projection, no HTML content)
export const getCachedArticleExtras = async (articleId: string, createdAtIso: string) => {
  return unstable_cache(
    async () => {
      const [relatedPosts, nextPost] = await Promise.all([
        prisma.article.findMany({
          where: { isPublished: true, id: { not: articleId } },
          orderBy: { createdAt: 'desc' },
          take: 2,
          select: ARTICLE_CARD_SELECT,
        }),
        prisma.article.findFirst({
          where: { isPublished: true, createdAt: { gt: new Date(createdAtIso) } },
          orderBy: { createdAt: 'asc' },
          select: { id: true, title: true, slug: true },
        }),
      ]);
      return { relatedPosts, nextPost };
    },
    ['article-extras', articleId, createdAtIso],
    { tags: ['articles'], revalidate: PUBLIC_CACHE_TTL }
  )();
};

// Caching homepage blog section
export const getCachedHomepageBlogs = async (displayMode: string, manualIds: string = '') => {
  const mode = displayMode || 'DATE_DESC';
  const normalizedIds = manualIds
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean)
    .slice(0, 12);
  const key = mode === 'MANUAL' ? `MANUAL:${normalizedIds.join(',')}` : mode;

  return unstable_cache(
    async () => {
      if (mode === 'MANUAL' && normalizedIds.length > 0) {
        const fetched = await prisma.article.findMany({
          where: { id: { in: normalizedIds }, isPublished: true },
          select: ARTICLE_CARD_SELECT,
        });
        return normalizedIds
          .map((id) => fetched.find((a) => a.id === id))
          .filter((a): a is NonNullable<typeof a> => Boolean(a));
      }
      return prisma.article.findMany({
        where: { isPublished: true },
        orderBy: { createdAt: mode === 'DATE_ASC' ? 'asc' : 'desc' },
        take: 4,
        select: ARTICLE_CARD_SELECT,
      });
    },
    ['homepage-blogs', key],
    { tags: ['articles'], revalidate: PUBLIC_CACHE_TTL }
  )();
};

// Caching RSS feed articles (24h)
export const getCachedRssArticles = unstable_cache(
  async () => prisma.article.findMany({
    where: { isPublished: true },
    orderBy: { createdAt: 'desc' },
    take: 20,
    select: {
      title: true,
      slug: true,
      content: true,
      excerpt: true,
      image: true,
      authorName: true,
      createdAt: true,
    },
  }),
  ['rss-articles'],
  { tags: ['articles'], revalidate: PUBLIC_CACHE_TTL }
);

// Caching sitemap data (24h)
export const getCachedSitemapData = unstable_cache(
  async () => withDbRetry(async () => {
    const [products, articles, categories, pages] = await Promise.all([
      prisma.product.findMany({
        where: { isDeleted: false, price: { gt: 0 } },
        select: { slug: true, updatedAt: true, images: true },
      }),
      prisma.article.findMany({
        where: { isPublished: true },
        select: { slug: true, updatedAt: true, image: true },
      }),
      prisma.category.findMany({
        select: { slug: true },
      }),
      prisma.page.findMany({
        where: { isPublished: true },
        select: { slug: true, updatedAt: true },
      }),
    ]);

    return {
      products: products.map((p) => ({
        slug: p.slug,
        updatedAt: p.updatedAt,
        images: Array.isArray(p.images) ? p.images.slice(0, 1) : [],
      })),
      articles,
      categories,
      pages,
    };
  }),
  ['sitemap-data'],
  { tags: ['products', 'articles', 'categories', 'pages'], revalidate: PUBLIC_CACHE_TTL }
);

// Caching CMS pages by slug (24h)
export const getCachedPageBySlug = async (slug: string) => {
  return unstable_cache(
    async () => {
      if (!slug || typeof slug !== 'string') return null;
      const page = await prisma.page.findUnique({ where: { slug } });
      if (!page || !page.isPublished) return null;
      return page;
    },
    ['cms-page-by-slug', slug],
    { tags: ['pages', `page-${slug}`], revalidate: PUBLIC_CACHE_TTL }
  )();
};

// Caching lowest DE shipping rate for product JSON-LD (24h)
export const getCachedDeLowestShippingRate = unstable_cache(
  async () => {
    const deZone = await prisma.shippingZone.findFirst({
      where: { name: 'DE', isActive: true },
      select: {
        methods: {
          where: { isActive: true },
          orderBy: { rate: 'asc' },
          take: 1,
          select: { rate: true },
        },
      },
    });
    return deZone?.methods?.[0]?.rate ?? 0;
  },
  ['shipping-de-lowest-rate'],
  { tags: ['shipping'], revalidate: PUBLIC_CACHE_TTL }
);
