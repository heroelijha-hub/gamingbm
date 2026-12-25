import { PrismaClient } from '@prisma/client';

/**
 * Normalizes PostgreSQL URLs (especially Neon pooler URLs) for Prisma 5 stability:
 * - Removes `channel_binding` (incompatible with Prisma 5 Rust engine + PgBouncer)
 * - Adds `pgbouncer=true` when using a Neon `-pooler.` endpoint
 * - Adds resilient cold-start timeouts for Neon scale-to-zero wakeups
 */
function buildDatabaseUrl(rawUrl?: string): string | undefined {
  if (!rawUrl) return undefined;

  try {
    const parsed = new URL(rawUrl);

    if (parsed.searchParams.has('channel_binding')) {
      parsed.searchParams.delete('channel_binding');
    }

    if (parsed.hostname.includes('-pooler.') && !parsed.searchParams.has('pgbouncer')) {
      parsed.searchParams.set('pgbouncer', 'true');
    }

    if (!parsed.searchParams.has('connect_timeout')) {
      parsed.searchParams.set('connect_timeout', '30');
    }

    if (!parsed.searchParams.has('pool_timeout')) {
      parsed.searchParams.set('pool_timeout', '30');
    }

    if (!parsed.searchParams.has('connection_limit')) {
      parsed.searchParams.set('connection_limit', '5');
    }

    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

const prismaClientSingleton = () => {
  const url = buildDatabaseUrl(process.env.DATABASE_URL);
  return new PrismaClient(
    url
      ? {
          datasources: {
            db: { url },
          },
        }
      : undefined
  );
};

declare const globalThis: {
  prismaGlobal: ReturnType<typeof prismaClientSingleton>;
} & typeof global;

const prisma = globalThis.prismaGlobal ?? prismaClientSingleton();

export default prisma;

if (process.env.NODE_ENV !== 'production') globalThis.prismaGlobal = prisma;
