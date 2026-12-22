import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { ADDITION_CLAIMS } from '@/lib/addition-staff';
import { ACTION_CLAIM, staffAct, type StaffAction } from '@/lib/addition-staff-actions';
import { staffAbilities } from '@/lib/addition-queue';
import { logger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

const ACTIONS = Object.keys(ACTION_CLAIM) as StaffAction[];

/**
 * ADD-11 / ADD-12: POST { action, note?, componentKey?, scope? }. Each action
 * needs its own claim (ACTION_CLAIM); linking a component to the catalogue
 * needs additions:catalog too.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  let body: { action?: unknown; note?: unknown; componentKey?: unknown; scope?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    body = {};
  }
  const action = ACTIONS.includes(body.action as StaffAction) ? (body.action as StaffAction) : null;
  // The read claim first, so a caller without access learns nothing about the actions.
  const auth = await requireAdmin(action ? ACTION_CLAIM[action] : ADDITION_CLAIMS.read);
  if (!auth.ok) return auth.error;
  if (!action) return NextResponse.json({ error: `action must be one of ${ACTIONS.join(', ')}` }, { status: 400 });
  if (body.note !== undefined && typeof body.note !== 'string') return NextResponse.json({ error: 'note must be text' }, { status: 400 });
  if (body.componentKey !== undefined && typeof body.componentKey !== 'string') return NextResponse.json({ error: 'componentKey must be text' }, { status: 400 });
  if (action === 'link') {
    if (typeof body.componentKey !== 'string' || (body.scope !== 'tenant' && body.scope !== 'catalog')) {
      return NextResponse.json({ error: 'Linking needs componentKey and scope ("tenant" or "catalog")' }, { status: 400 });
    }
    if (body.scope === 'catalog') {
      const catalog = await requireAdmin(ADDITION_CLAIMS.catalog);
      if (!catalog.ok) return catalog.error;
    }
  }
  try {
    // live: published by staffAct
    const result = await staffAct({
      id: params.id,
      action,
      staffId: auth.userId,
      note: body.note as string | undefined,
      componentKey: body.componentKey as string | undefined,
      scope: body.scope as 'tenant' | 'catalog' | undefined,
      canCatalog: (await staffAbilities(auth.userId)).catalog,
    });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ status: result.status });
  } catch (error) {
    logger.error('Addition staff action failed', 'admin', error, { id: params.id, action });
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
