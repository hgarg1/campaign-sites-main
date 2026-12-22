import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { MAX_PREVIEW_JUSTIFICATION as MAX_JUSTIFICATION, PREVIEW_CLAIM, issueAdminPreviewLink } from '@/lib/admin-site-links';

export const dynamic = 'force-dynamic';

/**
 * POST /api/admin/websites/:id/preview { justification } — a fresh preview link
 * to the site's newest unpublished release (PW-109 token, two hours).
 *
 * Gated twice: the admin's claim `system_admin_portal:websites:preview`, and the
 * org's policies on `websites:preview`. Every outcome is audited with the
 * justification; the token itself is never logged.
 *
 * Tokens are signed, not stored, so a new link does not revoke earlier ones:
 * they stop working when they expire.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  // live: exempt — mints a signed preview link (audited); nothing a screen shows changes
  const auth = await requireAdmin(PREVIEW_CLAIM);
  if (!auth.ok) return auth.error;

  const body = (await req.json().catch(() => null)) as { justification?: unknown } | null;
  const justification = typeof body?.justification === 'string' ? body.justification.trim() : '';
  if (!justification) return NextResponse.json({ error: 'justification is required' }, { status: 400 });
  if (justification.length > MAX_JUSTIFICATION) {
    return NextResponse.json({ error: `justification is limited to ${MAX_JUSTIFICATION} characters` }, { status: 400 });
  }

  const issued = await issueAdminPreviewLink({ websiteId: params.id, actorId: auth.userId, justification });
  if (!issued.ok) return NextResponse.json({ error: issued.error }, { status: issued.status });
  return NextResponse.json(
    { url: issued.url, expiresAt: issued.expiresAt, releaseId: issued.releaseId },
    { headers: { 'cache-control': 'no-store' } },
  );
}
