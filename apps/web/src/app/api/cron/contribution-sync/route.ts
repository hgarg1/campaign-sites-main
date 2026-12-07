/**
 * PW-405: sends due contribution events to the CRM (retries, and any the
 * webhook's own start missed), every 15 minutes, run by the
 * `contribution-sync` Vercel Schedule in vercel.json. A public path, so it
 * checks CRON_SECRET. One ServerLog row per run that did anything.
 */
import { NextRequest, NextResponse } from 'next/server';
import { isCronAuthorized } from '@/lib/cron-auth';
import { prisma } from '@/lib/database';
import { syncDue } from '@/lib/contribution-sync';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET(request: NextRequest) {
  if (!isCronAuthorized(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const started = Date.now();
  try {
    const report = await syncDue({ limit: 200 });
    const total = Object.values(report).reduce((a, b) => a + b, 0);
    if (total > 0) {
      await prisma.serverLog
        .create({ data: { level: report.dead || report.failed ? 'WARN' : 'INFO', source: 'contribution-sync', message: `[contribution-sync] ${report.synced} sent, ${report.failed} to retry, ${report.dead} gave up`, metadata: { ...report, ms: Date.now() - started } } })
        .catch(() => undefined);
    }
    return NextResponse.json(report);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await prisma.serverLog.create({ data: { level: 'ERROR', source: 'contribution-sync', message: `[contribution-sync] failed: ${message}` } }).catch(() => undefined);
    return NextResponse.json({ error: 'Contribution sync failed' }, { status: 500 });
  }
}
