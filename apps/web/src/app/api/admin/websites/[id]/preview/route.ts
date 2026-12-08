import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { logSystemAdminAction } from '@/lib/audit-log';
import { issuePreviewToken, previewUrl } from '@/lib/preview-token';
import { PREVIEW_CLAIM, loadSiteForLinks, previewPolicyDecision, previewTarget } from '@/lib/admin-site-links';

export const dynamic = 'force-dynamic';

const MAX_JUSTIFICATION = 500;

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
  const auth = await requireAdmin(PREVIEW_CLAIM);
  if (!auth.ok) return auth.error;

  const body = (await req.json().catch(() => null)) as { justification?: unknown } | null;
  const justification = typeof body?.justification === 'string' ? body.justification.trim() : '';
  if (!justification) return NextResponse.json({ error: 'justification is required' }, { status: 400 });
  if (justification.length > MAX_JUSTIFICATION) {
    return NextResponse.json({ error: `justification is limited to ${MAX_JUSTIFICATION} characters` }, { status: 400 });
  }

  const site = await loadSiteForLinks(params.id);
  if (!site) return NextResponse.json({ error: 'Website not found' }, { status: 404 });

  const audit = (status: 'success' | 'failure', extra: { errorMessage?: string; releaseId?: string; expiresAt?: string }) =>
    logSystemAdminAction({
      action: status === 'success' ? 'WEBSITE_PREVIEW_LINK_ISSUED' : 'WEBSITE_PREVIEW_LINK_DENIED',
      resourceType: 'Website',
      resourceId: site.id,
      resourceName: site.name,
      performedBy: auth.userId,
      justification,
      status,
      errorMessage: extra.errorMessage,
      changes: extra.releaseId ? { releaseId: extra.releaseId, expiresAt: extra.expiresAt } : undefined,
    });

  const policy = await previewPolicyDecision(site.organizationId);
  if (!policy.allowed) {
    await audit('failure', { errorMessage: policy.reason });
    return NextResponse.json({ error: policy.reason }, { status: 403 });
  }

  const target = await previewTarget(site);
  if (!target) {
    return NextResponse.json({ error: 'There is no unpublished release to preview' }, { status: 409 });
  }

  let issued: { token: string; expiresAt: Date };
  try {
    issued = issuePreviewToken(target.id);
  } catch {
    await audit('failure', { errorMessage: 'Preview signing is not configured', releaseId: target.id });
    return NextResponse.json({ error: 'Previews are not available right now' }, { status: 503 });
  }

  const expiresAt = issued.expiresAt.toISOString();
  await audit('success', { releaseId: target.id, expiresAt });
  return NextResponse.json(
    { url: previewUrl(target.id, issued.token), expiresAt, releaseId: target.id },
    { headers: { 'cache-control': 'no-store' } },
  );
}
