/**
 * PW-309: the hygiene sweeps, against PostgreSQL. What an in-memory database
 * cannot show: the raw orphaned-file delete (string concatenation in a NOT
 * EXISTS), the to-one relation filters that protect live and approved
 * releases, and that each sweep is bounded and a second run changes nothing.
 */
import { prisma } from '@/lib/database';
import { scenario, type Ctx } from './harness';
import { buildWorld } from './world';

const G = 'Hygiene';
const hygiene = () => import('@/lib/hygiene');
const DAY = 86_400_000;
/** ctx.eq compares with Object.is; these values are arrays and objects. */
const eq = (ctx: Ctx, label: string, actual: unknown, expected: unknown) => ctx.eq(label, JSON.stringify(actual), JSON.stringify(expected));
const NOW = new Date('2026-12-07T12:00:00Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);

async function siteFor(prefix: string) {
  const w = await buildWorld(prisma, { orgs: [{ key: 'campaign' }], users: [{ key: 'owner', memberships: ['campaign:OWNER'] }] });
  const n = Math.random().toString(36).slice(2, 8);
  const site = await prisma.website.create({
    data: { name: `${prefix} ${n}`, slug: `${prefix}-${n}`, organizationId: w.org.campaign, userId: w.user.owner },
    select: { id: true },
  });
  return { orgId: w.org.campaign, userId: w.user.owner, websiteId: site.id };
}

scenario(G, 'Orphaned files: only unreferenced files older than a day are deleted, in bounded batches', async (ctx) => {
  const { orgId, userId } = await siteFor('files');
  const file = (createdAt: Date) =>
    prisma.storedFile.create({
      data: { purpose: 'intake.brief', fileName: 'b.pdf', mimeType: 'application/pdf', sizeBytes: 5, sha256: 'x', data: Buffer.from('%PDF-'), createdAt },
      select: { id: true },
    });
  const brief = await file(ago(10 * DAY));
  const logo = await file(ago(10 * DAY));
  const orphans = [await file(ago(3 * DAY)), await file(ago(2 * DAY)), await file(ago(2 * DAY))];
  const young = await file(ago(60_000));
  await prisma.getStartedIntake.create({
    data: {
      userId, organizationId: orgId, campaignName: 'x', officeSought: 'x', timeline: 'x', teamSize: 'x', budgetRange: 'x',
      goals: [], teamInvites: [],
      campaignBriefFileName: 'b.pdf', campaignBriefFilePath: `stored-file:${brief.id}`, campaignBriefMimeType: 'application/pdf',
      brandLogoFileName: 'l.png', brandLogoFilePath: `stored-file:${logo.id}`, brandLogoMimeType: 'image/png',
    },
  });

  const { deleteOrphanedFiles } = await hygiene();
  eq(ctx, 'the first run takes two (the limit)', (await deleteOrphanedFiles({ now: NOW, limit: 2 })).deleted, 2);
  eq(ctx, 'the next takes the last orphan', (await deleteOrphanedFiles({ now: NOW, limit: 2 })).deleted, 1);
  eq(ctx, 'then nothing', (await deleteOrphanedFiles({ now: NOW })).deleted, 0);
  const left = new Set((await prisma.storedFile.findMany({ where: { id: { in: [brief.id, logo.id, young.id, ...orphans.map((o) => o.id)] } }, select: { id: true } })).map((f) => f.id));
  eq(ctx, 'referenced files and the young one stay', [...left].sort(), [brief.id, logo.id, young.id].sort());
});

scenario(G, 'Stale previews: only old, never-published, unapproved releases beyond the newest three go', async (ctx) => {
  const { orgId, userId, websiteId } = await siteFor('previews');
  let i = 0;
  const release = (createdAt: Date, extra: Record<string, unknown> = {}) =>
    prisma.siteRelease.create({
      data: { websiteId, spec: {}, theme: {}, integrations: {}, specHash: `h${++i}`, createdBy: userId, createdAt, ...extra },
      select: { id: true },
    });
  const everPublished = await release(ago(200 * DAY), { status: 'SUPERSEDED', publishedAt: ago(199 * DAY) });
  const live = await release(ago(150 * DAY), { status: 'LIVE', publishedAt: ago(150 * DAY) });
  await prisma.website.update({ where: { id: websiteId }, data: { liveReleaseId: live.id } });
  const approved = await release(ago(120 * DAY), { status: 'REJECTED' });
  await prisma.releaseApproval.create({
    data: { releaseId: approved.id, websiteId, organizationId: orgId, runId: 'r1', token: `t-${approved.id}`, requestedBy: userId, expiresAt: ago(100 * DAY), status: 'REJECTED' },
  });
  const stale = [await release(ago(100 * DAY)), await release(ago(90 * DAY), { status: 'REJECTED' }), await release(ago(80 * DAY))];
  const newestThree = [await release(ago(70 * DAY)), await release(ago(60 * DAY)), await release(ago(5 * DAY))];

  const { deleteStalePreviews } = await hygiene();
  eq(ctx, 'three stale drafts deleted', (await deleteStalePreviews({ now: NOW, days: 30 })).deleted, 3);
  eq(ctx, 'a second run deletes nothing', (await deleteStalePreviews({ now: NOW, days: 30 })).deleted, 0);
  const left = (await prisma.siteRelease.findMany({ where: { websiteId }, select: { id: true } })).map((r) => r.id).sort();
  eq(ctx, 'kept: ever published, live, approval record, newest three', left, [everPublished.id, live.id, approved.id, ...newestThree.map((r) => r.id)].sort());
  ctx.check('the stale ones are gone', stale.every((s) => !left.includes(s.id)));
});

scenario(G, 'LLM logs: prompts are blanked after retention, the numbers stay, in bounded batches', async (ctx) => {
  const { websiteId } = await siteFor('llm');
  const job = await prisma.buildJob.create({ data: { websiteId, stage: 'BUILDER', status: 'COMPLETED' }, select: { id: true } });
  const log = (createdAt: Date) =>
    prisma.lLMLog.create({
      data: { buildJobId: job.id, provider: 'anthropic', model: 'm', prompt: 'brief with a phone number', response: 'r', inputTokens: 10, outputTokens: 5, costUsd: 0.01, createdAt },
      select: { id: true },
    });
  const old = [await log(ago(40 * DAY)), await log(ago(35 * DAY)), await log(ago(31 * DAY))];
  const recent = await log(ago(29 * DAY));

  const { redactLlmLogs } = await hygiene();
  eq(ctx, 'the limit holds', (await redactLlmLogs({ now: NOW, days: 30, limit: 2 })).redacted, 2);
  eq(ctx, 'the rest next time', (await redactLlmLogs({ now: NOW, days: 30, limit: 2 })).redacted, 1);
  eq(ctx, 'then nothing', (await redactLlmLogs({ now: NOW, days: 30 })).redacted, 0);
  const rows = await prisma.lLMLog.findMany({ where: { buildJobId: job.id }, select: { id: true, prompt: true, response: true, redactedAt: true, inputTokens: true, costUsd: true } });
  const byId = new Map(rows.map((r) => [r.id, r]));
  ctx.check('old prompts and responses are blank', old.every((o) => byId.get(o.id)!.prompt === '' && byId.get(o.id)!.response === '' && byId.get(o.id)!.redactedAt !== null));
  ctx.check('their tokens and cost stay', old.every((o) => byId.get(o.id)!.inputTokens === 10 && Number(byId.get(o.id)!.costUsd) === 0.01));
  eq(ctx, 'the recent one is untouched', byId.get(recent.id)!.prompt, 'brief with a phone number');
});

scenario(G, 'Stuck runs: an ended run is reaped and its slot freed; a live run and a fresh reservation are left alone', async (ctx) => {
  const ended = await siteFor('ended');
  const alive = await siteFor('alive');
  const reserved = await siteFor('reserved');
  const fresh = await siteFor('fresh');
  await prisma.website.update({ where: { id: ended.websiteId }, data: { activeRunId: 'run-ended', status: 'BUILDING' } });
  await prisma.website.update({ where: { id: alive.websiteId }, data: { activeRunId: 'run-alive', status: 'BUILDING' } });
  await prisma.website.update({ where: { id: reserved.websiteId }, data: { activeRunId: `pending:${NOW.getTime() - 3_600_000}:x`, status: 'BUILDING' } });
  await prisma.website.update({ where: { id: fresh.websiteId }, data: { activeRunId: `pending:${NOW.getTime() - 60_000}:y`, status: 'BUILDING' } });
  const stage = (websiteId: string, runId: string, stage: 'BUILDER' | 'AUDITOR_1', status: 'IN_PROGRESS' | 'PENDING' | 'COMPLETED') =>
    prisma.buildJob.create({ data: { websiteId, runId, stage, status, createdAt: ago(5 * 3_600_000), startedAt: status === 'PENDING' ? null : ago(5 * 3_600_000) } });
  await stage(ended.websiteId, 'run-ended', 'BUILDER', 'COMPLETED');
  await stage(ended.websiteId, 'run-ended', 'AUDITOR_1', 'IN_PROGRESS');
  await stage(ended.websiteId, 'run-ended', 'AUDITOR_1', 'PENDING');
  await stage(alive.websiteId, 'run-alive', 'BUILDER', 'IN_PROGRESS');

  const { reapStuckRuns } = await hygiene();
  const hasEnded = async (runId: string) => runId === 'run-ended';
  const first = await reapStuckRuns({ now: NOW, hasEnded });
  eq(ctx, 'one run, two stages, one slot, one reservation', [first.runs, first.stages, first.slotsFreed, first.reservations], [1, 2, 1, 1]);
  const again = await reapStuckRuns({ now: NOW, hasEnded });
  eq(ctx, 'a second run changes nothing', [again.runs, again.stages, again.slotsFreed, again.reservations], [0, 0, 0, 0]);

  const site = (id: string) => prisma.website.findUniqueOrThrow({ where: { id }, select: { activeRunId: true, status: true } });
  eq(ctx, 'the ended run’s site is free and back to draft', await site(ended.websiteId), { activeRunId: null, status: 'DRAFT' });
  eq(ctx, 'the live run keeps its slot', (await site(alive.websiteId)).activeRunId, 'run-alive');
  eq(ctx, 'the old reservation is freed', (await site(reserved.websiteId)).activeRunId, null);
  ctx.check('the fresh reservation stays', ((await site(fresh.websiteId)).activeRunId ?? '').startsWith('pending:'));
  const statuses = (await prisma.buildJob.findMany({ where: { websiteId: ended.websiteId }, select: { status: true }, orderBy: { stage: 'asc' } })).map((j) => j.status).sort();
  eq(ctx, 'the finished stage keeps its status', statuses, ['COMPLETED', 'FAILED', 'FAILED']);
});

scenario(G, 'The sweep runs every part, survives one failing, and reports counts to ServerLog', async (ctx) => {
  const { runHygiene } = await hygiene();
  const zero = async () => ({ n: 0 });
  const report = await runHygiene({
    now: NOW,
    sweeps: {
      intakes: zero, domainEvents: zero, domainRechecks: zero, domainRemovals: zero, domainCleanups: zero,
      stuckRuns: async () => { throw new Error('boom'); },
      llmLogs: async () => ({ redacted: 7 }), orphanedFiles: zero, stalePreviews: zero,
    },
  });
  eq(ctx, 'the failing sweep is reported', report.stuckRuns, { error: 'boom' });
  eq(ctx, 'the others still ran', report.llmLogs, { redacted: 7 });
  const row = await prisma.serverLog.findFirst({ where: { source: 'hygiene' }, orderBy: { createdAt: 'desc' }, select: { level: true, message: true, metadata: true } });
  eq(ctx, 'logged as a warning', row?.level, 'WARN');
  ctx.check('naming the failed sweep', Boolean(row?.message.includes('stuckRuns')));
  eq(ctx, 'with the counts', (row?.metadata as { llmLogs?: unknown } | null)?.llmLogs, { redacted: 7 });
});
