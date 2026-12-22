import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { isDatabaseEnabled } from '@/lib/runtime-config';
import { getAuthUserId, verifyOrgAdmin, verifyOrgMember, enforceSystemPolicy, writeAuditLog } from '@/app/api/tenant/auth-utils';
import { MemberRole } from '@prisma/client';
import { createOrgInvite, publicInvite } from '@/lib/org-invites';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';
import { publishAfter } from '@/lib/live-later';

export const dynamic = 'force-dynamic';

const ROLES = ['OWNER', 'ADMIN', 'MEMBER'] as const;
const isRole = (r: unknown): r is (typeof ROLES)[number] => typeof r === 'string' && (ROLES as readonly string[]).includes(r);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

  // The same policy as adding a member directly: a blocked invite is blocked here too.
  const denied = await enforceSystemPolicy(params.orgId, 'members', 'invite');
  if (denied) return denied;

  try {
    const body = (await req.json().catch(() => ({}))) as { email?: unknown; role?: unknown };
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const roleIn = body.role ?? 'MEMBER';

    if (!email) return NextResponse.json({ error: 'Email required' }, { status: 400 });
    if (email.length > 254 || !EMAIL.test(email)) return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 });
    if (!isRole(roleIn)) return NextResponse.json({ error: 'role must be OWNER, ADMIN or MEMBER' }, { status: 400 });
    const role = roleIn as MemberRole;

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

    // Someone who already has an account joins at once.
    publishSoon(topics.org(params.orgId).team, ...(added ? [topics.admin.organizations, topics.admin.users] : []));
    // Their admin page and own profile too. createOrgInvite doesn't return their id, so it is
    // read by the (normalized) email after the response.
    if (added) {
      publishAfter(async () => {
        const person = await prisma.user.findUnique({ where: { email }, select: { id: true } });
        return person ? [topics.admin.user(person.id), topics.user(person.id).profile] : [];
      });
    }
    return NextResponse.json({ ...publicInvite(invite), added, emailed, link }, { status: 201 });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

