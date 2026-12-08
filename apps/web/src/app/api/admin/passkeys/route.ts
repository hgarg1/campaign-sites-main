/**
 * Admin passkey management API.
 *
 * GET  /api/admin/passkeys               — list all admin users with their passkey summary
 * GET  /api/admin/passkeys/[userId]      — list credentials for one user (forwards here)
 *
 * The writes live in the dynamic routes, backed by lib/admin-passkeys:
 * PATCH /api/admin/passkeys/[userId]           — set User.requirePasskey
 * DELETE /api/admin/passkeys/[userId]/[credId] — revoke a credential
 */

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { getRequestSession } from '@/lib/request-session';
import { hasSystemAdminPermission } from '@/lib/rbac';
import { logger } from '@/lib/logger';

// Per-request: it reads the session. Left to Next, a build-time render attempt was caught below and logged as a failure.
export const dynamic = 'force-dynamic';

async function getAdminSession(request: NextRequest) {
  return getRequestSession(request);
}

// `context` is optional: Next gives this route, which has no dynamic segment, no params at all,
// and reading params.slug threw, so the Security page always said "Failed to load admin users".
export async function GET(request: NextRequest, context?: { params?: { slug?: string[] } }) {
  try {
    const session = await getAdminSession(request);
    if (!session) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

    const hasPermission = await hasSystemAdminPermission(
      session.userId,
      'system_admin_portal:security:read'
    );
    if (!hasPermission) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

    const slug = context?.params?.slug ?? [];
    const [userId] = slug;

    if (userId) {
      const credentials = await prisma.passkeyCredential.findMany({
        where: { userId },
        select: {
          id: true,
          deviceName: true,
          transports: true,
          createdAt: true,
          lastUsedAt: true,
          revokedAt: true,
          revokedByUserId: true,
        },
        orderBy: { createdAt: 'desc' },
      });
      return NextResponse.json({ data: credentials });
    }

    const users = await prisma.user.findMany({
      where: {
        role: { in: ['ADMIN', 'GLOBAL_ADMIN'] },
        deletedAt: null,
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        requirePasskey: true,
        passkeyCredentials: {
          where: { revokedAt: null },
          select: { id: true, deviceName: true, lastUsedAt: true },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    return NextResponse.json({
      data: users.map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role,
        requirePasskey: u.requirePasskey,
        passkeyCount: u.passkeyCredentials.length,
        lastUsedAt: u.passkeyCredentials[0]?.lastUsedAt ?? null,
      })),
    });
  } catch (error) {
    logger.error('Listing admin passkeys failed', 'admin-passkeys', error);
    return NextResponse.json({ error: 'Failed to load admin users' }, { status: 500 });
  }
}
