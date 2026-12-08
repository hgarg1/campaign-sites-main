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
import { parseAndVerifySessionToken } from '@/lib/session-auth';
import { hasSystemAdminPermission } from '@/lib/rbac';

async function getAdminSession(request: NextRequest) {
  const sessionToken = request.cookies.get('campaignsites_session')?.value;
  if (!sessionToken) return null;

  const session = await parseAndVerifySessionToken(sessionToken);
  if (!session?.userId) return null;

  return session;
}

export async function GET(request: NextRequest, { params }: { params: { slug?: string[] } }) {
  try {
    const session = await getAdminSession(request);
    if (!session) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

    const hasPermission = await hasSystemAdminPermission(
      session.userId,
      'system_admin_portal:security:read'
    );
    if (!hasPermission) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

    const slug = params.slug ?? [];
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
  } catch {
    return NextResponse.json({ error: 'Failed to load admin users' }, { status: 500 });
  }
}
