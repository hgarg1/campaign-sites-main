import { Prisma } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import { AUTHORIZATIONS, checkCompliance, compliance, COMPLIANCE_RULES, disclaimerText } from '@campaignsites/site-spec';
import { prisma } from '@/lib/database';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { writeAuditLog } from '@/app/api/tenant/auth-utils';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

type Params = { params: { orgId: string; websiteId: string } };
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * PW-110: the committee details behind the "Paid for by" line. Saving them
 * also writes the composed line into the draft footer, so previews show it;
 * the release builder composes it again, so it can never drift.
 */

function summary(draft: Obj) {
  const parsed = compliance.safeParse(draft.compliance);
  const value = parsed.success ? parsed.data : undefined;
  const line = value ? disclaimerText(value) : null;
  const issues = checkCompliance({ compliance: value, chrome: { footer: { paidForBy: line ?? '' } } as never });
  return {
    compliance: value ?? null,
    disclaimer: line,
    issues,
    rulesVersion: COMPLIANCE_RULES.version,
    authorizations: AUTHORIZATIONS,
  };
}

export async function GET(_req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'read' } });
  if (!access.ok) return access.response;
  const draft = isObj(access.website!.siteDraft) ? access.website!.siteDraft : {};
  return NextResponse.json(summary(draft));
}

export async function PUT(req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'update' } });
  if (!access.ok) return access.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  // Blank inputs mean "not set".
  const cleaned = isObj(body) ? Object.fromEntries(Object.entries(body).filter(([, v]) => !(typeof v === 'string' && !v.trim()))) : body;
  const parsed = compliance.safeParse(cleaned);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Check the highlighted fields', issues: parsed.error.issues.map((i) => ({ severity: 'error', path: `compliance.${i.path.join('.')}`, message: i.message })) },
      { status: 400 }
    );
  }

  const website = access.website!;
  const draft = isObj(website.siteDraft) ? website.siteDraft : {};
  const line = disclaimerText(parsed.data);
  const chrome = isObj(draft.chrome) && isObj(draft.chrome.footer) && line ? { ...draft.chrome, footer: { ...draft.chrome.footer, paidForBy: line } } : draft.chrome;
  const next: Obj = { ...draft, compliance: parsed.data, ...(chrome !== undefined ? { chrome } : {}) };

  try {
    await prisma.website.update({ where: { id: website.id }, data: { siteDraft: next as Prisma.InputJsonValue } });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
  await writeAuditLog({
    orgId: params.orgId,
    actorUserId: access.userId,
    action: 'website.compliance.update',
    extra: { websiteId: website.id, jurisdiction: parsed.data.jurisdiction, authorization: parsed.data.authorization },
  });
  publishSoon(topics.site(website.id).compliance);
  return NextResponse.json(summary(next));
}
