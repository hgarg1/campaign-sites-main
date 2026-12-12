import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { writeViewAudit } from '@/app/api/tenant/auth-utils';
import { isFormKind } from '@/lib/form-submissions';

export const dynamic = 'force-dynamic';

type Params = { params: { orgId: string; websiteId: string } };

const SELECT = { id: true, kind: true, fields: true, emailConsentText: true, smsConsentText: true, smsConsentAt: true, pagePath: true, createdAt: true } as const;

/** PW-116: a page of form submissions for staff. Personal data: permission-gated and audited. */
export async function GET(req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'submissions', action: 'read' } });
  if (!access.ok) return access.response;

  const sp = req.nextUrl.searchParams;
  const kind = sp.get('kind');
  const page = Math.max(parseInt(sp.get('page') ?? '1', 10) || 1, 1);
  const pageSize = 50;
  const where = { websiteId: access.website!.id, ...(kind && isFormKind(kind) ? { kind } : {}) };
  try {
    const [rows, total] = await Promise.all([
      prisma.formSubmission.findMany({ where, select: SELECT, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      prisma.formSubmission.count({ where }),
    ]);
    await writeViewAudit({ orgId: params.orgId, actorUserId: access.userId, action: 'website.submissions.view', extra: { websiteId: access.website!.id, kind: where.kind ?? 'all', page } });
    return NextResponse.json({ data: rows, pagination: { page, pageSize, total } }, { headers: { 'cache-control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
