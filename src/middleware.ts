import { type NextRequest, NextResponse } from 'next/server';
import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';

// Initialize Redis and Ratelimit if env vars are present
const redisUrl = process.env.UPSTASH_REDIS_REST_URL;
const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN;

let ratelimit: Ratelimit | null = null;
let adminRatelimit: Ratelimit | null = null;
if (redisUrl && redisToken) {
  const redis = new Redis({ url: redisUrl, token: redisToken });
  // Public site: 60 requests / 10 s per IP (Next.js prefetching fires bursts of requests)
  ratelimit = new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(60, '10 s'),
    analytics: true,
    prefix: 'gamingbm_mw_public',
  });
  // Back-office: wider window (sidebar prefetch + notification polling), still hard-capped
  adminRatelimit = new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(300, '10 s'),
    analytics: true,
    prefix: 'gamingbm_mw_admin',
  });
}

function tooManyRequests(request: NextRequest, limit: number, remaining: number, reset: number) {
  const retryAfter = Math.max(1, Math.ceil((reset - Date.now()) / 1000)).toString();
  const headers = {
    'X-RateLimit-Limit': limit.toString(),
    'X-RateLimit-Remaining': remaining.toString(),
    'X-RateLimit-Reset': reset.toString(),
    'Retry-After': retryAfter,
  };

  const isRSC = request.headers.get('rsc') === '1' || request.nextUrl.searchParams.has('_rsc');
  const isAction = request.headers.has('next-action');
  if (isRSC || isAction || request.headers.get('accept')?.includes('application/json')) {
    return NextResponse.json({ error: 'Too Many Requests', retryAfter: Number(retryAfter) }, { status: 429, headers });
  }

  return new NextResponse(
    `<!DOCTYPE html><html><head><title>429 Too Many Requests</title><meta name="viewport" content="width=device-width, initial-scale=1"></head><body style="font-family: system-ui; text-align: center; padding: 2rem; background: #f9fafb;"><h1 style="color: #ef4444;">Access temporarily blocked</h1><p>You have sent too many requests in a short time.</p><p>For security reasons, please wait a few seconds before trying again.</p></body></html>`,
    { status: 429, headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } }
  );
}

export async function middleware(request: NextRequest) {
  const isAdminRoute = request.nextUrl.pathname.startsWith('/admin');
  const limiter = isAdminRoute ? adminRatelimit : ratelimit;

  if (limiter) {
    const forwardedFor = request.headers.get('x-forwarded-for');
    const ip = forwardedFor ? forwardedFor.split(',')[0].trim() : (request as any).ip ?? '127.0.0.1';

    try {
      const { success, limit, reset, remaining } = await limiter.limit(`ip_${ip}`);
      if (!success) {
        return tooManyRequests(request, limit, remaining, reset);
      }
    } catch (err) {
      // Fail open if Redis is unreachable
      console.error('[Middleware] Rate limiter error:', err);
    }
  }

  const url = request.nextUrl.clone();

  // Quick redirect for unauthenticated visitors to /account
  if (url.pathname.startsWith('/account')) {
    const hasSession = request.cookies.has('gbm_session');
    if (!hasSession) {
      url.pathname = '/login';
      return Response.redirect(url);
    }
  }

  const response = NextResponse.next();
  response.headers.set('x-pathname', url.pathname);
  return response;
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
