import { NextRequest, NextResponse } from 'next/server';
import { isDatabaseEnabled } from '@/lib/runtime-config';
import { getAuthUserId, verifyOrgAdmin, writeAuditLog } from '@/app/api/tenant/auth-utils';
import { revokeOrgInvite } from '@/lib/org-invites';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

export async function DELETE(
  _req: NextRequest,
  { params }: { params: { orgId: string; inviteId: string } }
) {
  if (!isDatabaseEnabled()) {
    return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  }

  const userId = await getAuthUserId();
  if (!userId) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const access = await verifyOrgAdmin(userId, params.orgId);
  if (!access) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  try {
    // Only this org's own pending invites; anything else is the same 404.
    const invite = await revokeOrgInvite(params.orgId, params.inviteId);
    if (!invite) return NextResponse.json({ error: 'Invite not found' }, { status: 404 });

    await writeAuditLog({
      orgId: params.orgId,
      actorUserId: userId,
      action: 'invite.revoke',
      targetEmail: invite.email,
    });

    publishSoon(topics.org(params.orgId).team);
    return new NextResponse(null, { status: 204 });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

