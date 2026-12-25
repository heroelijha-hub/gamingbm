import crypto from 'crypto';
import { cookies } from 'next/headers';

export const SESSION_COOKIE_NAME = 'gbm_session';
export const AUTH_HINT_COOKIE_NAME = 'gbm_auth';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

export type UserRole = 'ADMIN' | 'CUSTOMER';

export interface SessionPayload {
  userId: string;
  email: string;
  role: UserRole;
}

function getSessionSecret(): Buffer {
  const raw =
    process.env.AUTH_SECRET ||
    process.env.SESSION_SECRET ||
    process.env.NEXTAUTH_SECRET ||
    process.env.ROLE_COOKIE_SECRET ||
    process.env.DATABASE_URL ||
    'gamingbm-session-fallback';
  return crypto.createHmac('sha256', 'gamingbm-session-v1').update(raw).digest();
}

function signPayload(payloadB64: string): string {
  return crypto.createHmac('sha256', getSessionSecret()).update(payloadB64).digest('hex');
}

export async function setSessionCookie(userId: string, email: string, role: UserRole): Promise<void> {
  const cookieStore = await cookies();
  const exp = Date.now() + SESSION_TTL_SECONDS * 1000;
  const payloadB64 = Buffer.from(
    JSON.stringify({ uid: userId, email, role, exp }),
    'utf8'
  ).toString('base64url');
  const signature = signPayload(payloadB64);
  const token = `${payloadB64}.${signature}`;

  const commonOptions = {
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
  };

  cookieStore.set(SESSION_COOKIE_NAME, token, {
    ...commonOptions,
    httpOnly: true,
  });

  cookieStore.set(AUTH_HINT_COOKIE_NAME, '1', {
    ...commonOptions,
    httpOnly: false,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0,
  });
  cookieStore.set(AUTH_HINT_COOKIE_NAME, '', {
    httpOnly: false,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0,
  });
}

/**
 * Verifies the HMAC-signed session cookie without hitting the database.
 */
export async function getSession(): Promise<SessionPayload | null> {
  const cookieStore = await cookies();
  const raw = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!raw) return null;

  const dotIndex = raw.indexOf('.');
  if (dotIndex <= 0 || dotIndex === raw.length - 1) return null;

  const payloadB64 = raw.slice(0, dotIndex);
  const sigHex = raw.slice(dotIndex + 1);
  if (sigHex.includes('.')) return null;

  const expectedHex = signPayload(payloadB64);
  const providedBuf = Buffer.from(sigHex, 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (providedBuf.length !== expectedBuf.length || providedBuf.length === 0) return null;
  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (
      !parsed ||
      typeof parsed.uid !== 'string' ||
      typeof parsed.email !== 'string' ||
      (parsed.role !== 'ADMIN' && parsed.role !== 'CUSTOMER') ||
      typeof parsed.exp !== 'number' ||
      parsed.exp <= Date.now()
    ) {
      return null;
    }

    return {
      userId: parsed.uid,
      email: parsed.email,
      role: parsed.role,
    };
  } catch {
    return null;
  }
}
