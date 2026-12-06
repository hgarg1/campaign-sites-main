import { NextRequest, NextResponse } from 'next/server';
import { FORM_FIELDS, SUBMISSION_FORM_KINDS } from '@campaignsites/site-spec';
import { prisma } from '@/lib/database';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { writeAuditLog } from '@/app/api/tenant/auth-utils';
import { isFormKind, toCsv } from '@/lib/form-submissions';

export const dynamic = 'force-dynamic';

type Params = { params: { orgId: string; websiteId: string } };
const MAX_ROWS = 50_000;

/** PW-116: CSV of one form kind's submissions, with the consent each person gave. Audited. */
export async function GET(req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'submissions', action: 'export' } });
  if (!access.ok) return access.response;

  const kind = req.nextUrl.searchParams.get('kind') ?? '';
  if (!isFormKind(kind)) return NextResponse.json({ error: `kind must be one of ${SUBMISSION_FORM_KINDS.join(', ')}` }, { status: 400 });

  const website = access.website!;
  try {
    const rows = await prisma.formSubmission.findMany({
      where: { websiteId: website.id, kind },
      select: { createdAt: true, fields: true, emailConsentText: true, smsConsentText: true, smsConsentAt: true, pagePath: true },
      orderBy: { createdAt: 'asc' },
      take: MAX_ROWS,
    });
    const fieldNames = [...FORM_FIELDS[kind].map((f) => f.name), ...(kind === 'volunteer' ? ['interests'] : [])];
    const header = ['submittedAt', ...fieldNames, 'emailConsent', 'smsConsent', 'smsConsentAt', 'page'];
    const body = rows.map((r) => {
      const f = (r.fields ?? {}) as Record<string, string | string[]>;
      return [
        r.createdAt.toISOString(),
        ...fieldNames.map((n) => (Array.isArray(f[n]) ? (f[n] as string[]).join('; ') : (f[n] as string | undefined))),
        r.emailConsentText,
        r.smsConsentText,
        r.smsConsentAt?.toISOString(),
        r.pagePath,
      ];
    });
    await writeAuditLog({ orgId: params.orgId, actorUserId: access.userId, action: 'website.submissions.export', extra: { websiteId: website.id, kind, rows: rows.length } });
    return new NextResponse(toCsv([header, ...body]), {
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="${website.slug}-${kind}-${new Date().toISOString().slice(0, 10)}.csv"`,
        'cache-control': 'no-store',
      },
    });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
