// Server-only authorization helpers (internal, not client-callable server actions)

import prisma from '@/lib/prisma';
import { getSession } from '@/lib/session';

/**
 * Returns the currently authenticated user from PostgreSQL (minimal projection), or null.
 */
export async function getCurrentUser() {
  const session = await getSession();
  if (!session) return null;

  return prisma.user.findUnique({
    where: { id: session.userId },
    select: {
      id: true,
      email: true,
      role: true,
      firstName: true,
      lastName: true,
      displayName: true,
    },
  });
}

/**
 * Vérifie que l'utilisateur courant est authentifié et a le rôle ADMIN.
 * Lance une erreur si non autorisé — à utiliser dans toutes les server actions admin.
 */
export async function requireAdmin() {
  const session = await getSession();
  if (!session) {
    throw new Error('Unauthorized: You must be logged in.');
  }
  if (session.role !== 'ADMIN') {
    throw new Error('Forbidden: Admin access required.');
  }

  const user = await prisma.user.findUnique({
    where: { id: session.userId },
  });

  if (!user || user.role !== 'ADMIN') {
    throw new Error('Forbidden: Admin access required.');
  }

  return user;
}

/**
 * Vérifie que l'utilisateur courant est authentifié (n'importe quel rôle).
 */
export async function requireAuth() {
  const session = await getSession();
  if (!session) {
    throw new Error('Unauthorized: You must be logged in.');
  }

  const user = await prisma.user.findUnique({
    where: { id: session.userId },
  });

  if (!user) {
    throw new Error('Unauthorized: User not found.');
  }

  return user;
}
