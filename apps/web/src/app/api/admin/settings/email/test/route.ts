import { NextRequest, NextResponse } from 'next/server';
import { hasSystemAdminPermission } from '@/lib/rbac';
import { emailService } from '@/lib/email-service';
import { getRequestUserId } from '@/lib/request-session';

export const dynamic = 'force-dynamic';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// POST /api/admin/settings/email/test - Send a test email through Resend
export async function POST(request: NextRequest) {
  // live: exempt — a test email through emailService.deliver, which writes no send log row and changes no setting
  const userId = await getRequestUserId(request);
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (!(await hasSystemAdminPermission(userId, 'system_admin_portal:settings:write'))) {
    return NextResponse.json({ error: 'Forbidden: insufficient permissions' }, { status: 403 });
  }

  const body = (await request.json().catch(() => ({}))) as { recipientEmail?: unknown };
  const to = typeof body.recipientEmail === 'string' ? body.recipientEmail.trim() : '';
  if (!EMAIL_REGEX.test(to)) {
    return NextResponse.json({ error: 'A valid recipientEmail is required' }, { status: 400 });
  }

  const sentAt = new Date().toISOString();
  try {
    const { messageId } = await emailService.deliver({
      to,
      subject: 'Email delivery test - CampaignSites',
      html: `
          <h2>Email delivery test</h2>
          <p>This is a test email to confirm that CampaignSites can send email through Resend.</p>
          <p><strong>Sent from:</strong> CampaignSites Admin Portal</p>
          <p><strong>Timestamp:</strong> ${sentAt}</p>
        `,
      text: `Email delivery test\n\nThis is a test email to confirm that CampaignSites can send email through Resend.\n\nSent from: CampaignSites Admin Portal\nTimestamp: ${sentAt}`,
    });

    return NextResponse.json({ success: true, message: `Test email sent to ${to}`, messageId });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.error('Test email failed:', message);
    return NextResponse.json({ error: 'Failed to send test email', details: message }, { status: 502 });
  }
}
