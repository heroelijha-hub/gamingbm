'use server';

import crypto from 'crypto';
import prisma from '@/lib/prisma';
import { revalidatePath } from 'next/cache';
import { checkRateLimit, getClientIp } from '@/lib/rateLimit';
import { hashPassword, isLegacyBcryptHash, verifyPassword } from '@/lib/password';
import { clearSessionCookie, getSession, setSessionCookie } from '@/lib/session';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function loginUser(formData: FormData) {
  const ip = await getClientIp();
  const rl = await checkRateLimit(`login_${ip}`, 5, 300); // 5 attempts per 5 mins
  if (!rl.success) {
    return { error: 'Trop de tentatives de connexion. Veuillez patienter 5 minutes.' };
  }

  const email = String(formData.get('email') || '').trim().toLowerCase();
  const password = String(formData.get('password') || '');

  if (!email || !password) {
    return { error: "L'email et le mot de passe sont requis." };
  }

  const user = await prisma.user.findUnique({
    where: { email },
  });

  if (!user || !user.passwordHash || !verifyPassword(password, user.passwordHash)) {
    return { error: 'Identifiants incorrects.' };
  }

  if (isLegacyBcryptHash(user.passwordHash)) {
    try {
      await prisma.user.update({
        where: { id: user.id },
        data: { passwordHash: hashPassword(password) },
      });
    } catch (upgradeErr) {
      console.error('Failed to upgrade legacy password hash', upgradeErr);
    }
  }

  await setSessionCookie(user.id, user.email, user.role);
  revalidatePath('/account', 'layout');
  return { success: true };
}

export async function registerUser(formData: FormData) {
  const ip = await getClientIp();
  const rl = await checkRateLimit(`register_${ip}`, 5, 1800); // 5 registrations per 30 mins
  if (!rl.success) {
    return { error: 'Trop de tentatives d’inscription. Veuillez patienter plus tard.' };
  }

  const username = String(formData.get('username') || '').trim().slice(0, 100);
  const email = String(formData.get('email') || '').trim().toLowerCase();
  const password = String(formData.get('password') || '');

  if (!email || !password || !username) {
    return { error: 'Tous les champs sont requis.' };
  }

  if (!EMAIL_REGEX.test(email) || email.length > 254) {
    return { error: 'Adresse e-mail invalide.' };
  }

  if (password.length < 8) {
    return { error: 'Le mot de passe doit comporter au moins 8 caractères.' };
  }

  const existingUser = await prisma.user.findUnique({
    where: { email },
  });

  if (existingUser && (existingUser.passwordHash || existingUser.role === 'ADMIN')) {
    return { error: 'Un compte existe déjà avec cette adresse e-mail ou les données sont invalides.' };
  }

  const passwordHash = hashPassword(password);
  const user = existingUser
    ? await prisma.user.update({
        where: { id: existingUser.id },
        data: {
          passwordHash,
          displayName: username,
        },
      })
    : await prisma.user.create({
        data: {
          email,
          passwordHash,
          displayName: username,
          role: 'CUSTOMER',
        },
      });

  await setSessionCookie(user.id, user.email, 'CUSTOMER');
  revalidatePath('/account', 'layout');
  return { success: true, message: undefined as string | undefined };
}

export async function logoutUser() {
  await clearSessionCookie();
  revalidatePath('/account', 'layout');
  return { success: true };
}

export async function setupAdmin(formData: FormData) {
  const ip = await getClientIp();
  const rl = await checkRateLimit(`setup_admin_${ip}`, 3, 3600); // 3 attempts per hour
  if (!rl.success) {
    return { error: 'Trop de tentatives de configuration. Accès restreint.' };
  }

  const email = String(formData.get('email') || '').trim().toLowerCase();
  const password = String(formData.get('password') || '');

  if (!email || !password) {
    return { error: 'Tous les champs sont requis.' };
  }

  if (!EMAIL_REGEX.test(email) || email.length > 254) {
    return { error: 'Adresse e-mail invalide.' };
  }

  if (password.length < 12) {
    return { error: 'Le mot de passe administrateur doit comporter au moins 12 caractères.' };
  }

  const expectedSetupToken = process.env.SETUP_TOKEN;
  if (expectedSetupToken) {
    const providedToken = String(formData.get('setupToken') || '');
    const expectedHash = crypto.createHash('sha256').update(expectedSetupToken).digest();
    const providedHash = crypto.createHash('sha256').update(providedToken).digest();
    if (!providedToken || !crypto.timingSafeEqual(expectedHash, providedHash)) {
      return { error: "Token d'initialisation invalide ou manquant." };
    }
  }

  const adminCount = await prisma.user.count({ where: { role: 'ADMIN' } });
  if (adminCount > 0) {
    return { error: "Un administrateur existe déjà. L'initialisation est verrouillée." };
  }

  const passwordHash = hashPassword(password);
  let adminUser;
  try {
    adminUser = await prisma.$transaction(
      async (tx) => {
        const recheckCount = await tx.user.count({ where: { role: 'ADMIN' } });
        if (recheckCount > 0) {
          throw new Error('ADMIN_ALREADY_EXISTS');
        }
        return tx.user.upsert({
          where: { email },
          update: {
            role: 'ADMIN',
            passwordHash,
            displayName: 'Admin',
          },
          create: {
            email,
            role: 'ADMIN',
            passwordHash,
            displayName: 'Admin',
          },
        });
      },
      { isolationLevel: 'Serializable' }
    );
  } catch (txErr: any) {
    if (txErr?.message === 'ADMIN_ALREADY_EXISTS') {
      return { error: 'Un administrateur a déjà été configuré.' };
    }
    throw txErr;
  }

  await setSessionCookie(adminUser.id, adminUser.email, 'ADMIN');
  revalidatePath('/admin', 'layout');
  return { success: true };
}

export async function loginAdmin(formData: FormData) {
  const ip = await getClientIp();
  const rl = await checkRateLimit(`login_admin_${ip}`, 5, 900); // 5 attempts per 15 mins
  if (!rl.success) {
    return { error: 'Trop de tentatives de connexion administrateur. Accès temporairement suspendu.' };
  }

  const email = String(formData.get('email') || '').trim().toLowerCase();
  const password = String(formData.get('password') || '');

  if (!email || !password) {
    return { error: "L'email et le mot de passe sont requis." };
  }

  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || !user.passwordHash || !verifyPassword(password, user.passwordHash)) {
    return { error: 'Identifiants incorrects.' };
  }

  if (user.role !== 'ADMIN') {
    await clearSessionCookie();
    return { error: 'Accès refusé. Vous n’êtes pas administrateur.' };
  }

  if (isLegacyBcryptHash(user.passwordHash)) {
    try {
      await prisma.user.update({
        where: { id: user.id },
        data: { passwordHash: hashPassword(password) },
      });
    } catch (upgradeErr) {
      console.error('Failed to upgrade legacy admin password hash', upgradeErr);
    }
  }

  await setSessionCookie(user.id, user.email, 'ADMIN');
  revalidatePath('/admin', 'layout');
  return { success: true };
}

export async function getUserRole() {
  try {
    const session = await getSession();
    return session?.role ?? null;
  } catch (e) {
    console.error('Error reading user role from session cookie', e);
    return null;
  }
}
