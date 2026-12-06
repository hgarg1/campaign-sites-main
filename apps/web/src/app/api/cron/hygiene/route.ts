/**
 * PW-309: the hourly hygiene sweep (lib/hygiene.ts), run by the `hygiene`
 * Vercel Schedule in vercel.json. A public path, so it checks CRON_SECRET.
 */

import { NextRequest, NextResponse } from 'next/server';
import { isCronAuthorized } from '@/lib/cron-auth';
import { runHygiene } from '@/lib/hygiene';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET(request: NextRequest) {
  if (!isCronAuthorized(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return NextResponse.json(await runHygiene());
}
