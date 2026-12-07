/**
 * PW-408: usage metering over real rows. The report matches the sums of the
 * raw rows (LLMLog cost, BuildJob counts, SiteAsset bytes) for each month,
 * a past month is computed once and then read from its rollup, and a
 * recompute picks up what changed.
 */
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/database';
import { scenario } from './harness';
import { buildWorld } from './world';

const G = 'Usage metering';

scenario(G, 'The usage report matches the raw rows, month by month, and past months can be recomputed', async (ctx) => {
  const { addMonths, monthOf, monthRange, nightlyRollups, rollupMonth, usageReport } = await import('@/lib/usage');
  const w = await buildWorld(prisma, {
    orgs: [{ key: 'campaign' }, { key: 'other' }],
    users: [{ key: 'owner', memberships: ['campaign:OWNER', 'other:OWNER'] }],
  });
  const now = new Date();
  const month = monthOf(now);
  const last = addMonths(month, -1);
  const lastMid = new Date(monthRange(last).start.getTime() + 10 * 86_400_000);
  await prisma.organization.update({ where: { id: w.org.campaign }, data: { createdAt: monthRange(addMonths(month, -2)).start } });

  const site = await prisma.website.create({ data: { name: 'Usage', slug: `usage-${Date.now()}`, organizationId: w.org.campaign, userId: w.user.owner }, select: { id: true } });
  const otherSite = await prisma.website.create({ data: { name: 'Other', slug: `usage-o-${Date.now()}`, organizationId: w.org.other, userId: w.user.owner }, select: { id: true } });

  // This month: one run of three stages, two editor actions; last month: one run of two stages.
  const job = (websiteId: string, stage: 'BUILDER' | 'AUDITOR_1' | 'DEPLOYMENT' | 'EDITOR', runId: string | null, createdAt = now) =>
    prisma.buildJob.create({ data: { websiteId, stage, runId, createdAt }, select: { id: true } });
  const b1 = await job(site.id, 'BUILDER', 'run-now');
  await job(site.id, 'AUDITOR_1', 'run-now');
  await job(site.id, 'DEPLOYMENT', 'run-now');
  const e1 = await job(site.id, 'EDITOR', null);
  await job(site.id, 'EDITOR', null);
  const b0 = await job(site.id, 'BUILDER', 'run-last', lastMid);
  await job(site.id, 'DEPLOYMENT', 'run-last', lastMid);
  await job(otherSite.id, 'BUILDER', 'run-other');

  const log = (buildJobId: string, organizationId: string, costUsd: string, createdAt = now) =>
    prisma.lLMLog.create({ data: { buildJobId, organizationId, provider: 'anthropic', model: 'm', prompt: '', response: '', costUsd: new Prisma.Decimal(costUsd), createdAt } });
  await log(b1.id, w.org.campaign, '0.120000');
  await log(b1.id, w.org.campaign, '0.030500');
  await log(e1.id, w.org.campaign, '0.004000');
  await log(b0.id, w.org.campaign, '1.500000', lastMid);

  const asset = (bytes: number, createdAt: Date) =>
    prisma.siteAsset.create({ data: { websiteId: site.id, organizationId: w.org.campaign, kind: 'square', mimeType: 'image/png', width: 1, height: 1, sizeBytes: bytes, sha256: `sha-${bytes}-${Date.now()}`, data: Buffer.from([0]), createdAt } });
  await asset(2000, lastMid);
  await asset(5000, now);

  const report = await usageReport(w.org.campaign, now);
  const rawCost = await prisma.lLMLog.aggregate({ where: { organizationId: w.org.campaign, createdAt: { gte: monthRange(month).start } }, _sum: { costUsd: true } });
  ctx.eq('this month’s AI cost is the sum of LLMLog.costUsd', report.current.llmCostUsd, Number(rawCost._sum.costUsd));
  ctx.eq('to the cent and below', report.current.llmCostUsd, 0.1545);
  ctx.eq('model calls', report.current.llmCalls, 3);
  ctx.eq('one run this month', report.current.runs, 1);
  ctx.eq('of three stages', report.current.buildStages, 3);
  ctx.eq('two editor requests, not counted as builds', report.current.editorActions, 2);
  ctx.eq('media stored is everything uploaded so far', report.current.storageBytes, 7000);
  ctx.eq('bandwidth is not invented', report.current.bandwidthBytes, null);
  ctx.eq('history goes back to the org’s first month', report.history.map((m) => m.month).join(','), [last, addMonths(month, -2)].join(','));
  ctx.eq('last month: one run', report.history[0]?.runs, 1);
  ctx.eq('its AI cost', report.history[0]?.llmCostUsd, 1.5);
  ctx.eq('media stored by the end of last month', report.history[0]?.storageBytes, 2000);
  ctx.eq('the past months were stored as rollups', await prisma.usageRollup.count({ where: { organizationId: w.org.campaign } }), 2);

  // A late row for last month: the stored rollup holds until it is recomputed.
  await log(b0.id, w.org.campaign, '0.250000', lastMid);
  ctx.eq('a past month is read from its rollup', (await usageReport(w.org.campaign, now)).history[0]?.llmCostUsd, 1.5);
  const redo = await rollupMonth(last, { now });
  ctx.eq('a recompute covers every org with usage', redo.orgs >= 1, true);
  ctx.eq('and picks up the late row', (await usageReport(w.org.campaign, now)).history[0]?.llmCostUsd, 1.75);

  const other = await usageReport(w.org.other, now);
  ctx.eq('another org sees only its own builds', other.current.runs, 1);
  ctx.eq('and none of the first org’s cost', other.current.llmCostUsd, 0);
  ctx.eq('an org created this month has no history', other.history.length, 0);

  ctx.eq('a future month cannot be rolled up', await rollupMonth(addMonths(month, 1), { now }).then(() => 'ok', () => 'refused'), 'refused');
  const offHour = new Date(now);
  offHour.setUTCHours(4);
  ctx.eq('the nightly sweep runs at 03:00 UTC only', (await nightlyRollups({ now: offHour })).skipped, 1);
  const atThree = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 15, 3));
  ctx.eq('and then rolls up this month', (await nightlyRollups({ now: atThree })).months, 1);
  const rolled = await prisma.usageRollup.findUnique({ where: { organizationId_month: { organizationId: w.org.campaign, month } } });
  ctx.eq('with the same figures as the live report', rolled?.runs, 1);
});
