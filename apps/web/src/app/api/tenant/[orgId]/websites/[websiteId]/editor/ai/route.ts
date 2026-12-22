import { NextRequest, NextResponse } from 'next/server';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { writeAuditLog } from '@/app/api/tenant/auth-utils';
import { runEditorAiAction } from '@/lib/section-ai';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';
// Up to three writer calls and three reviews on frontier models.
export const maxDuration = 300;

type Params = { params: { orgId: string; websiteId: string } };

/**
 * PW-215: one AI action on one section of the editor's page.
 *   POST { pageId, section, action: 'tighten'|'urgent'|'regenerate'|'translate', locale? }
 *   200 { section, changed, warnings, jobId, costUsd }: the rewritten section, not saved.
 *   400 bad request, 404, 409 another action is running, 422 not allowed or no fit,
 *   429 the month's model budget is spent, 502 the model could not be reached.
 */
export async function POST(req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'update' } });
  if (!access.ok) return access.response;
  let body: { pageId?: unknown; section?: unknown; action?: unknown; locale?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  if (typeof body.pageId !== 'string' || !body.pageId) return NextResponse.json({ error: 'pageId is required' }, { status: 400 });
  try {
    const result = await runEditorAiAction({
      organizationId: params.orgId,
      websiteId: access.website!.id,
      actorUserId: access.userId,
      pageId: body.pageId,
      section: body.section,
      action: body.action,
      locale: body.locale,
    });
    if (result.jobId || result.ok) {
      await writeAuditLog({
        orgId: params.orgId,
        actorUserId: access.userId,
        action: 'website.ai_edit',
        extra: { websiteId: access.website!.id, pageId: body.pageId, action: body.action, jobId: result.jobId, ok: result.ok },
      });
    }
    // The section is not saved, but the action's job, its model calls and their cost are, failed or not.
    if (result.jobId) publishSoon(topics.site(access.website!.id).build, topics.admin.jobs, topics.org(params.orgId).usage);
    if (!result.ok) {
      return NextResponse.json(
        {
          error: result.error,
          reason: result.reason,
          ...(result.jobId ? { jobId: result.jobId } : {}),
          ...(result.upgrade ? { upgrade: result.upgrade } : {}),
          ...(result.billedThrough ? { billedThrough: true } : {}),
        },
        { status: result.status },
      );
    }
    const { ok: _ok, ...rest } = result;
    return NextResponse.json(rest);
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
