/**
 * PW-407: live-site checks (lib/site-monitor.ts), every 15 minutes, run by the
 * `site-monitor` Vercel Schedule in vercel.json. A public path, so it checks
 * CRON_SECRET. One ServerLog row per run. ADD-21: also checks that the
 * renderer still draws every component live sites use (lib/renderer-gap).
 */

import { NextRequest, NextResponse } from 'next/server';
import { isCronAuthorized } from '@/lib/cron-auth';
import { prisma } from '@/lib/database';
import { runSiteMonitor } from '@/lib/site-monitor';
import { checkRendererGap } from '@/lib/renderer-gap';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET(request: NextRequest) {
  if (!isCronAuthorized(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const started = Date.now();
  try {
    // ADD-21: its own failure never stops the site checks.
    const [report, renderer] = await Promise.all([
      runSiteMonitor(),
      checkRendererGap().catch((error) => ({ checked: false as const, error: error instanceof Error ? error.message : String(error) })),
    ]);
    await prisma.serverLog
      .create({ data: { level: report.down ? 'WARN' : 'INFO', source: 'site-monitor', message: `[site-monitor] ${report.checked} checked, ${report.down} with a problem`, metadata: { ...report, renderer, ms: Date.now() - started } } })
      .catch(() => undefined);
    return NextResponse.json({ ...report, renderer });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await prisma.serverLog.create({ data: { level: 'ERROR', source: 'site-monitor', message: `[site-monitor] failed: ${message}` } }).catch(() => undefined);
    return NextResponse.json({ error: 'Site monitor failed' }, { status: 500 });
  }
}
