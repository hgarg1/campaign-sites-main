import { NextRequest, NextResponse } from 'next/server';
import { parseAndVerifySessionToken } from '@/lib/session-auth';
import { hasSystemAdminPermission } from '@/lib/rbac';
import { readJustification, revokePasskey } from '@/lib/admin-passkeys';
import { logger } from '@/lib/logger';

/**
 * Revoke one of an admin's passkeys: sets PasskeyCredential.revokedAt, which
 * the passkey sign-in route refuses. Needs security:write and a justification
 * in the JSON body; guard and audit row in lib/admin-passkeys.
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: { userId: string; credId: string } }
) {
  try {
    const sessionToken = request.cookies.get('campaignsites_session')?.value;
    const session = sessionToken ? await parseAndVerifySessionToken(sessionToken) : null;
    if (!session?.userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    if (!(await hasSystemAdminPermission(session.userId, 'system_admin_portal:security:write'))) {
      return NextResponse.json({ error: 'Insufficient permissions' }, { status: 403 });
    }

    const justification = readJustification(await request.json().catch(() => null));
    if (!justification) return NextResponse.json({ error: 'A justification is required' }, { status: 400 });

    const result = await revokePasskey({
      actorId: session.userId,
      userId: params.userId,
      credentialId: params.credId,
      justification,
    });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json(result.data);
  } catch (error) {
    logger.error('Failed to revoke passkey', 'admin-passkeys', error, { credentialId: params.credId });
    return NextResponse.json({ error: 'Failed to revoke passkey' }, { status: 500 });
  }
}
