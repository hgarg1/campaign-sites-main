import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { isDatabaseEnabled } from '@/lib/runtime-config';
import { getAuthUserId, verifyOrgAdmin, verifyOrgMember, writeAuditLog } from '@/app/api/tenant/auth-utils';
import { MemberRole } from '@prisma/client';
import { createOrgInvite, publicInvite } from '@/lib/org-invites';

export const dynamic = 'force-dynamic';

export async function GET(
  _req: NextRequest,
  { params }: { params: { orgId: string } }
) {
  if (!isDatabaseEnabled()) {
    return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  }

  const userId = await getAuthUserId();
  if (!userId) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const access = await verifyOrgAdmin(userId, params.orgId);
  if (!access) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  try {
    const invites = await prisma.organizationInvite.findMany({
      where: { organizationId: params.orgId },
      orderBy: { createdAt: 'desc' },
    });
    return NextResponse.json({ data: invites.map(publicInvite) });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: { orgId: string } }
) {
  if (!isDatabaseEnabled()) {
    return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  }

  const userId = await getAuthUserId();
  if (!userId) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const caller = await verifyOrgMember(userId, params.orgId, ['OWNER', 'ADMIN']);
  if (!caller) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  try {
    const body = await req.json() as { email?: string; role?: string };
    const { email, role: roleStr = 'MEMBER' } = body;
    const role = roleStr as MemberRole;

    if (!email) return NextResponse.json({ error: 'Email required' }, { status: 400 });

    // Only OWNER can invite another OWNER
    if (role === 'OWNER' && caller.role !== 'OWNER') {
      return NextResponse.json({ error: 'Only an OWNER can invite another OWNER.' }, { status: 403 });
    }

    const { invite, added, emailed, link } = await createOrgInvite({ organizationId: params.orgId, email, role, invitedByUserId: userId });

    await writeAuditLog({
      orgId: params.orgId,
      actorUserId: userId,
      action: 'invite.create',
      targetEmail: email,
      toRole: role,
    });

    return NextResponse.json({ ...publicInvite(invite), added, emailed, link }, { status: 201 });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

