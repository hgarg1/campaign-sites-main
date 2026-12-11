/**
 * What a suspend, deactivate or reactivate would actually touch.
 *
 * Status cascades reach every descendant, and were confirmed blind — an
 * operator saw "Are you sure?" with no indication that it would take 40 other
 * organizations down with it. (lib/admin-org-status, shared with the app.)
 */

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { requireAdmin } from '@/lib/require-admin';
import { cascadePreview, type OrgStatusChange } from '@/lib/admin-org-status';

export const dynamic = 'force-dynamic';

type Action = 'SUSPEND' | 'DEACTIVATE' | 'REACTIVATE';
const CHANGE: Record<Action, OrgStatusChange> = { SUSPEND: 'suspend', DEACTIVATE: 'deactivate', REACTIVATE: 'reactivate' };

export async function GET(req: NextRequest, { params }: { params: { orgId: string } }) {
  const auth = await requireAdmin('system_admin_portal:organizations:read');
  if (!auth.ok) return auth.error;

  const asked = req.nextUrl.searchParams.get('action') ?? 'SUSPEND';
  const action: Action = Object.prototype.hasOwnProperty.call(CHANGE, asked) ? (asked as Action) : 'SUSPEND';

  const org = await prisma.organization.findUnique({
    where: { id: params.orgId },
    select: { id: true, name: true, ownStatus: true },
  });
  if (!org) return NextResponse.json({ error: 'Organization not found' }, { status: 404 });

  // Named explicitly in `untouched`, because "why did that one not change?" is
  // the next question an operator asks.
  return NextResponse.json({ organization: org, action, ...(await cascadePreview(params.orgId, CHANGE[action])) });
}
