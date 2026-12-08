import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { parseAndVerifySessionToken } from '@/lib/session-auth';
import { prisma } from '@/lib/database';
import { hasSystemAdminPermission } from '@/lib/rbac';
import { logSystemAdminAction } from '@/lib/audit-log';
import { issuePasswordReset, type IssueOutcome } from '@/lib/password-reset';

export const dynamic = 'force-dynamic';

interface RouteParams {
  params: {
    id: string;
  };
}

// POST /api/admin/users/[id]/reset-password - Send password reset email
export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const userId = params.id;

    // Get authenticated user
    const cookieStore = await cookies();
    const sessionToken = cookieStore.get('campaignsites_session')?.value;
    if (!sessionToken) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const parsedToken = await parseAndVerifySessionToken(sessionToken);
    const adminId = parsedToken?.userId;
    if (!adminId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Check permission
    const hasPermission = await hasSystemAdminPermission(adminId, 'system_admin_portal:users:password_reset');
    if (!hasPermission) {
      await logSystemAdminAction({
        action: 'RESET_PASSWORD_DENIED',
        resourceType: 'User',
        resourceId: userId,
        resourceName: `User ${userId}`,
        performedBy: adminId,
        status: 'failure',
        errorMessage: 'Insufficient permissions',
      });

      return NextResponse.json(
        { error: 'Insufficient permissions for system_admin_portal:users:password_reset' },
        { status: 403 }
      );
    }

    // The portal's button sends no body; a caller may still give a reason for the audit log.
    const body = (await request.json().catch(() => ({}))) as { justification?: unknown };
    const justification =
      typeof body.justification === 'string' && body.justification.trim()
        ? body.justification.trim()
        : 'Password reset email sent from the admin portal';

    // Verify user exists
    const targetUser = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, name: true },
    });

    if (!targetUser) {
      await logSystemAdminAction({
        action: 'RESET_PASSWORD_FAILED',
        resourceType: 'User',
        resourceId: userId,
        resourceName: `User ${userId}`,
        performedBy: adminId,
        justification,
        status: 'failure',
        errorMessage: 'User not found',
      });

      return NextResponse.json(
        { error: 'User not found' },
        { status: 404 }
      );
    }

    const outcome = await issuePasswordReset({ userId: targetUser.id }, { requestedBy: adminId });
    const failures: Record<Exclude<IssueOutcome, 'sent'>, { status: number; error: string }> = {
      no_account: { status: 409, error: 'This account is suspended or deleted, so it cannot reset its password.' },
      throttled: { status: 429, error: 'Too many reset emails for this account. Wait 15 minutes and try again.' },
      send_failed: { status: 502, error: 'The reset email could not be sent. Check Email Configuration in System Settings.' },
    };
    const failure = outcome === 'sent' ? null : failures[outcome];

    await logSystemAdminAction({
      action: failure ? 'RESET_PASSWORD_FAILED' : 'RESET_PASSWORD',
      resourceType: 'User',
      resourceId: targetUser.id,
      resourceName: `${targetUser.name} (${targetUser.email})`,
      performedBy: adminId,
      justification,
      status: failure ? 'failure' : 'success',
      ...(failure ? { errorMessage: failure.error } : {}),
    });

    if (failure) {
      return NextResponse.json({ error: failure.error }, { status: failure.status });
    }
    return NextResponse.json(
      {
        message: `Password reset email sent to ${targetUser.email}`,
        data: { id: targetUser.id, email: targetUser.email },
      },
      { status: 200 }
    );
  } catch (error) {
    console.error('Failed to process password reset:', error);

    const cookieStore = await cookies();
    const sessionToken = cookieStore.get('campaignsites_session')?.value;
    if (sessionToken) {
      try {
        const parsedToken = await parseAndVerifySessionToken(sessionToken);
        if (parsedToken?.userId) {
          await logSystemAdminAction({
            action: 'RESET_PASSWORD_ERROR',
            resourceType: 'User',
            resourceId: params.id,
            resourceName: `User ${params.id}`,
            performedBy: parsedToken.userId,
            status: 'failure',
            errorMessage: error instanceof Error ? error.message : 'Unknown error',
          });
        }
      } catch (logError) {
        console.error('Failed to log error:', logError);
      }
    }

    return NextResponse.json(
      { error: 'Failed to process password reset' },
      { status: 500 }
    );
  }
}
