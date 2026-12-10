import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';

export const dynamic = 'force-dynamic';

/**
 * GET /api/admin/mobile/status: which pieces of the Expo release pipeline are
 * configured on this deployment (docs/MOBILE_APP_PLAN.md §7). Answers yes or no
 * per setting and never returns a value: the webhook secret is a credential,
 * and even the project ID is not needed by the page. Releases are started by
 * hand with the EAS CLI, so the server holds no Expo token.
 */
export async function GET() {
  const auth = await requireAdmin('system_admin_portal:mobile:read');
  if (!auth.ok) return auth.error;

  const set = (name: string) => Boolean(process.env[name]?.trim());
  return NextResponse.json({
    configured: {
      projectId: set('EXPO_PROJECT_ID'),
      webhookSecret: set('EXPO_WEBHOOK_SECRET'),
    },
  });
}
