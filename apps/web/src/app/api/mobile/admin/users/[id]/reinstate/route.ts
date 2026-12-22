/**
 * POST /api/mobile/admin/users/[id]/reinstate { justification } (MOB-31):
 * lift a suspension, with the web's claim and a reason. It gives access back
 * rather than taking it away, so no step-up (plan §15.1). Audited as on the
 * web, with the channel and the device.
 */

import { NextRequest, NextResponse } from 'next/server';
import { CAPABILITY_CLAIMS, requireMobileAdmin } from '@/lib/mobile-admin';
import { MIN_JUSTIFICATION, auditLifecycleError, changeUserFromApp, readReason, userDenial } from '@/lib/mobile-admin-users';
import { logger } from '@/lib/logger';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireMobileAdmin(request, CAPABILITY_CLAIMS.reinstateUsers, userDenial('unsuspend', params.id));
  if (!auth.ok) return auth.error;
  const justification = readReason(await request.json().catch(() => null));
  if (!justification) return NextResponse.json({ error: `Give a reason of at least ${MIN_JUSTIFICATION} characters.` }, { status: 400 });
  try {
    const result = await changeUserFromApp(auth, 'unsuspend', params.id, justification);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    // As the web's: the user's page, the list, and their own profile.
    publishSoon(topics.admin.users, topics.admin.user(params.id), topics.user(params.id).profile);
    return NextResponse.json({ status: 'active' });
  } catch (error) {
    logger.error('Mobile admin reinstate failed', 'admin', error);
    await auditLifecycleError(auth, 'unsuspend', params.id, justification, error);
    return NextResponse.json({ error: 'Couldn’t unsuspend this user. Try again.' }, { status: 500 });
  }
}
