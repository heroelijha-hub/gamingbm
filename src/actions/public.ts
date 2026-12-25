'use server';

import prisma from '@/lib/prisma';
import { unstable_cache } from 'next/cache';
import { PRODUCT_CARD_SELECT, PUBLIC_CACHE_TTL, trimProductCardImages } from '@/lib/cache';

export const getBestDeals = unstable_cache(
  async () => {
    const items = await prisma.product.findMany({
      where: { isDeleted: false, isDealOfTheDay: true },
      select: PRODUCT_CARD_SELECT,
      take: 4,
      orderBy: { createdAt: 'desc' }
    });
    return trimProductCardImages(items);
  },
  ['public-best-deals'],
  { tags: ['products'], revalidate: PUBLIC_CACHE_TTL }
);

export const getBestSellers = unstable_cache(
  async () => {
    const items = await prisma.product.findMany({
      where: { isDeleted: false, isBestSeller: true },
      select: PRODUCT_CARD_SELECT,
      take: 10,
      orderBy: { createdAt: 'desc' }
    });
    return trimProductCardImages(items);
  },
  ['public-best-sellers'],
  { tags: ['products'], revalidate: PUBLIC_CACHE_TTL }
);

export const getFilteredProducts = async (filterType: string, categoryId?: string, limit: number = 8, productIds?: string[]) => {
  const safeLimit = Math.min(Math.max(1, Number(limit) || 8), 48);
  const normalizedIds = (productIds || []).filter(Boolean);
  return unstable_cache(
    async () => {
      if (filterType === 'MANUAL' && normalizedIds.length > 0) {
        const products = await prisma.product.findMany({
          where: { isDeleted: false, id: { in: normalizedIds } },
          select: PRODUCT_CARD_SELECT,
          take: safeLimit,
        });
        const sorted = products.sort((a, b) => normalizedIds.indexOf(a.id) - normalizedIds.indexOf(b.id));
        return trimProductCardImages(sorted);
      }

      let where: any = { isDeleted: false };
      let orderBy: any = { createdAt: 'desc' };

      if (filterType === 'ON_SALE') {
        where.isDealOfTheDay = true;
      } else if (filterType === 'POPULAR') {
        where.isBestSeller = true;
      }

      // Always apply category filter when categoryId is provided
      if (categoryId) {
        where.categories = { some: { id: categoryId } };
      }

      const items = await prisma.product.findMany({
        where,
        select: PRODUCT_CARD_SELECT,
        take: safeLimit,
        orderBy
      });
      return trimProductCardImages(items);
    },
    ['filtered-products', filterType, categoryId || 'all', safeLimit.toString(), normalizedIds.join(',')],
    { tags: ['products'], revalidate: PUBLIC_CACHE_TTL }
  )();
};

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function searchProducts(query: string, categoryId?: string, limit: number = 5) {
  const safeQuery = String(query || '').trim().slice(0, 100);
  if (!safeQuery) return [];

  const safeLimit = Math.min(Math.max(1, Number(limit) || 5), 20);

  let where: any = {
    isDeleted: false,
    OR: [
      { title: { contains: safeQuery, mode: 'insensitive' } },
      { description: { contains: safeQuery, mode: 'insensitive' } },
    ]
  };

  if (categoryId && categoryId !== 'all' && UUID_REGEX.test(categoryId)) {
    where.categories = { some: { id: categoryId } };
  }

  const items = await prisma.product.findMany({
    where,
    select: {
      id: true,
      title: true,
      price: true,
      compareAtPrice: true,
      images: true,
      slug: true,
    },
    take: safeLimit,
  });
  return trimProductCardImages(items);
}

export async function getProductsByIds(ids: string[]) {
  if (!Array.isArray(ids) || ids.length === 0) return [];
  const safeIds = ids.slice(0, 50).filter(id => typeof id === 'string' && UUID_REGEX.test(id));
  if (safeIds.length === 0) return [];
  
  const items = await prisma.product.findMany({
    where: {
      id: { in: safeIds },
      isDeleted: false,
    },
    select: PRODUCT_CARD_SELECT,
  });
  return trimProductCardImages(items);
}
