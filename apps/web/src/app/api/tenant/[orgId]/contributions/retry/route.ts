/**
 * PW-405: puts the org's dead-lettered contribution events (all, or the ids
 * given) back in the CRM sync queue with fresh attempts, and starts a sync.
 */
import { NextRequest, NextResponse } from 'next/server';
import { isDatabaseEnabled } from '@/lib/runtime-config';
import { orgAccess } from '@/lib/org-integrations';
import { retryDead } from '@/lib/contribution-sync';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, { params }: { params: { orgId: string } }) {
  if (!isDatabaseEnabled()) return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  const access = await orgAccess(params.orgId, ['OWNER', 'ADMIN']);
  if (!access.ok) return access.response;

  const body = (await req.json().catch(() => ({}))) as { ids?: unknown };
  const ids = Array.isArray(body.ids) ? body.ids.filter((x): x is string => typeof x === 'string').slice(0, 500) : undefined;
  if (Array.isArray(body.ids) && !ids?.length) return NextResponse.json({ error: 'No events given' }, { status: 400 });
  const retried = await retryDead(params.orgId, ids);
  if (retried) publishSoon(topics.org(params.orgId).contributions);
  return NextResponse.json({ retried });
}
