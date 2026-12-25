'use server';

import { revalidatePath } from 'next/cache';
import prisma from '@/lib/prisma';
import { requireAuth } from '@/lib/auth';
import { hashPassword } from '@/lib/password';
import { setSessionCookie } from '@/lib/session';
import { checkRateLimit, getClientIp } from '@/lib/rateLimit';

export async function updateAccountDetails(formData: FormData) {
  const ip = await getClientIp();
  const rl = await checkRateLimit(`account_update_${ip}`, 10, 600); // 10 updates per 10 min
  if (!rl.success) {
    return { error: 'Trop de requêtes. Veuillez patienter un instant.' };
  }

  let user;
  try {
    user = await requireAuth();
  } catch {
    return { error: 'You must be logged in.' };
  }

  const firstName = String(formData.get('firstName') || '').trim().slice(0, 100);
  const lastName = String(formData.get('lastName') || '').trim().slice(0, 100);
  const displayName = String(formData.get('displayName') || '').trim().slice(0, 100);
  const email = String(formData.get('email') || '').trim().toLowerCase();
  const newPassword = String(formData.get('newPassword') || '');
  const confirmPassword = String(formData.get('confirmPassword') || '');

  const data: {
    firstName: string;
    lastName: string;
    displayName: string;
    email?: string;
    passwordHash?: string;
  } = {
    firstName,
    lastName,
    displayName,
  };

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const emailChanged = Boolean(email && email !== user.email);
  if (emailChanged) {
    if (!emailRegex.test(email) || email.length > 254) {
      return { error: 'Adresse e-mail invalide.' };
    }
    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing && existing.id !== user.id) {
      return { error: 'Cette adresse e-mail est déjà utilisée.' };
    }
    data.email = email;
  }

  if (newPassword || confirmPassword) {
    if (newPassword !== confirmPassword) {
      return { error: 'Les nouveaux mots de passe ne correspondent pas.' };
    }
    if (!newPassword || newPassword.length < 8) {
      return { error: 'Password must be at least 8 characters long.' };
    }
    data.passwordHash = hashPassword(newPassword);
  }

  const updated = await prisma.user.update({
    where: { id: user.id },
    data,
  });

  if (emailChanged) {
    await setSessionCookie(updated.id, updated.email, updated.role);
  }

  revalidatePath('/account/details');
  revalidatePath('/account');
  return { success: true, message: 'Account details updated successfully.' };
}
