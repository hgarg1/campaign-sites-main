import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { parseAndVerifySessionToken } from '@/lib/session-auth';
import { hasSystemAdminPermission } from '@/lib/rbac';

export const dynamic = 'force-dynamic';

interface StatsResponse {
  totalTemplates: number;
  activeTemplates: number;
  /** Template emails delivered in the last 7 days (EmailSendLog status 'sent'), tests and real sends alike. */
  sentLast7Days: number;
  /** Template emails that failed after every retry in the last 7 days. */
  failedLast7Days: number;
}

// GET /api/admin/email/stats - Get email statistics
export async function GET(request: NextRequest) {
  try {
    const sessionToken = request.cookies.get('campaignsites_session')?.value;
    if (!sessionToken) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const parsedToken = await parseAndVerifySessionToken(sessionToken);
    const userId = parsedToken?.userId;

    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Check permission
    const hasPermission = await hasSystemAdminPermission(
      userId,
      'system_admin_portal:templates:read'
    );
    if (!hasPermission) {
      return NextResponse.json(
        { error: 'Forbidden: insufficient permissions' },
        { status: 403 }
      );
    }

    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const [totalTemplates, activeTemplates, sentLast7Days, failedLast7Days] = await Promise.all([
      prisma.emailTemplate.count({ where: { isArchived: false } }),
      prisma.emailTemplate.count({ where: { isArchived: false, isActive: true } }),
      prisma.emailSendLog.count({ where: { status: 'sent', createdAt: { gte: sevenDaysAgo } } }),
      prisma.emailSendLog.count({ where: { status: 'failed', createdAt: { gte: sevenDaysAgo } } }),
    ]);

    const stats: StatsResponse = { totalTemplates, activeTemplates, sentLast7Days, failedLast7Days };

    return NextResponse.json(stats, { status: 200 });
  } catch (error) {
    console.error('Failed to fetch email stats:', error);
    return NextResponse.json(
      { error: 'Failed to fetch email statistics' },
      { status: 500 }
    );
  }
}
