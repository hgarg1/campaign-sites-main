import { NextRequest, NextResponse } from 'next/server';
import { isDatabaseEnabled } from '@/lib/runtime-config';
import { getAuthUserId } from '@/app/api/tenant/auth-utils';
import { acceptInvite } from '@/lib/org-invites';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

const STATUS = { not_found: 404, expired: 410, used: 410, wrong_account: 403 } as const;
const MESSAGE = {
  not_found: 'This invite link is not valid. Ask for a new one.',
  expired: 'This invite has expired. Ask the person who invited you to resend it.',
  used: 'This invite has already been used.',
  wrong_account: 'You are signed in with a different email from the one invited. Sign out, then open the link again.',
} as const;

/** PW-316: the signed-in invitee joins the org. */
export async function POST(_req: NextRequest, { params }: { params: { token: string } }) {
  if (!isDatabaseEnabled()) return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  const userId = await getAuthUserId();
  if (!userId) return NextResponse.json({ error: 'Sign in to accept the invite.' }, { status: 401 });
  const result = await acceptInvite(params.token, userId);
  if (!result.ok) return NextResponse.json({ error: MESSAGE[result.reason], reason: result.reason }, { status: STATUS[result.reason] });
  // The organization's team (its members and open invites), and the admin's user page and list.
  publishSoon(topics.org(result.organizationId).team, topics.admin.user(userId), topics.admin.users);
  return NextResponse.json({ organizationId: result.organizationId });
}
