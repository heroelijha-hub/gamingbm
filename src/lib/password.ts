import crypto from 'crypto';
import bcrypt from 'bcryptjs';

const KEY_LENGTH = 64;
const PREFIX = 'scrypt';

export function isLegacyBcryptHash(storedHash: string | null | undefined): boolean {
  return typeof storedHash === 'string' && /^\$2[aby]\$\d{2}\$/.test(storedHash);
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = crypto.scryptSync(password, salt, KEY_LENGTH).toString('hex');
  return `${PREFIX}$${salt}$${derivedKey}`;
}

export function verifyPassword(password: string, storedHash: string | null | undefined): boolean {
  if (!password || !storedHash || typeof storedHash !== 'string') return false;

  if (isLegacyBcryptHash(storedHash)) {
    try {
      return bcrypt.compareSync(password, storedHash);
    } catch {
      return false;
    }
  }

  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== PREFIX) return false;

  const [, salt, hashHex] = parts;
  if (!salt || !hashHex) return false;

  try {
    const derivedBuf = crypto.scryptSync(password, salt, KEY_LENGTH);
    const storedBuf = Buffer.from(hashHex, 'hex');
    if (derivedBuf.length !== storedBuf.length || derivedBuf.length === 0) return false;
    return crypto.timingSafeEqual(derivedBuf, storedBuf);
  } catch {
    return false;
  }
}
