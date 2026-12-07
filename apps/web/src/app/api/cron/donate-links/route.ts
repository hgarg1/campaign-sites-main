/**
 * PW-403: the hourly donate link check (lib/donate-link-health.ts), run by the
 * `donate-links` Vercel Schedule in vercel.json. A public path, so it checks
 * CRON_SECRET. One ServerLog row per run.
 */

import { NextRequest, NextResponse } from 'next/server';
import { isCronAuthorized } from '@/lib/cron-auth';
import { checkDonateLinks } from '@/lib/donate-link-health';
import { prisma } from '@/lib/database';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET(request: NextRequest) {
  if (!isCronAuthorized(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const started = Date.now();
  try {
    const report = await checkDonateLinks({ limit: 120 });
    await prisma.serverLog
      .create({ data: { level: report.opened ? 'WARN' : 'INFO', source: 'donate-links', message: `[donate-links] ${report.checked} checked, ${report.opened} opened, ${report.recovered} recovered`, metadata: { ...report, ms: Date.now() - started } } })
      .catch(() => undefined);
    return NextResponse.json(report);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await prisma.serverLog.create({ data: { level: 'ERROR', source: 'donate-links', message: `[donate-links] failed: ${message}` } }).catch(() => undefined);
    return NextResponse.json({ error: 'Donate link check failed' }, { status: 500 });
  }
}
