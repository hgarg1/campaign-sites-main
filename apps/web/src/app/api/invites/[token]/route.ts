import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { isDatabaseEnabled } from '@/lib/runtime-config';
import { getAuthUserId } from '@/app/api/tenant/auth-utils';
import { findInviteByToken } from '@/lib/org-invites';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' };

/**
 * PW-316: what the invite page needs to show. Holding the link is what proves
 * the invitee receives mail at the invited address, so it may see that
 * address and whether it already has an account.
 */
export async function GET(_req: NextRequest, { params }: { params: { token: string } }) {
  if (!isDatabaseEnabled()) return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  const found = await findInviteByToken(params.token);
  if (!found.ok) {
    return NextResponse.json({ status: found.reason }, { status: found.reason === 'not_found' ? 404 : 410, headers: NO_STORE });
  }
  const { invite } = found;
  const [account, userId] = await Promise.all([
    prisma.user.findUnique({ where: { email: invite.email.toLowerCase() }, select: { id: true } }),
    getAuthUserId(),
  ]);
  const signedIn = userId ? await prisma.user.findUnique({ where: { id: userId }, select: { email: true } }) : null;
  return NextResponse.json(
    {
      status: 'ok',
      organizationName: invite.organization.name,
      email: invite.email,
      role: invite.role,
      expiresAt: invite.expiresAt,
      hasAccount: Boolean(account),
      signedInAs: signedIn?.email ?? null,
    },
    { headers: NO_STORE },
  );
}
