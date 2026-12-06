/**
 * PW-306: intake processing against PostgreSQL. What a mock cannot show: the
 * JSON-path lookup that finds the site already made for an intake, the claim
 * that lets only one of two racing processors work, and the invite flow's
 * real rows.
 */
import { prisma } from '@/lib/database';
import { scenario, type Ctx } from './harness';
import { buildWorld } from './world';

const G = 'Intake processing';
const eq = (ctx: Ctx, label: string, actual: unknown, expected: unknown) => ctx.eq(label, JSON.stringify(actual), JSON.stringify(expected));
const intakeLib = () => import('@/lib/intake-processing');

async function intakeFor(teamInvites: string[]) {
  const w = await buildWorld(prisma, {
    orgs: [{ key: 'campaign' }],
    users: [{ key: 'owner', memberships: ['campaign:OWNER'] }, { key: 'teammate' }, { key: 'admin', global: true }],
  });
  const emailOf = async (id: string) => (await prisma.user.findUniqueOrThrow({ where: { id }, select: { email: true } })).email;
  const teammate = await emailOf(w.user.teammate);
  const owner = await emailOf(w.user.owner);
  const intake = await prisma.getStartedIntake.create({
    data: {
      userId: w.user.owner, organizationId: w.org.campaign, campaignName: 'Jordan Rivera for Senate', officeSought: 'US Senate',
      electionDate: '2028-11-07', timeline: '3 months', teamSize: '2-5', budgetRange: '$10k', goals: ['fundraising'],
      teamInvites: teamInvites.map((t) => t.replace('{teammate}', teammate).replace('{owner}', owner)),
      notes: 'Running on water rights.', campaignBriefFileName: 'b.pdf', campaignBriefFilePath: 'stored-file:none', campaignBriefMimeType: 'application/pdf',
    },
    select: { id: true },
  });
  return { ...w, intakeId: intake.id, teammate };
}

scenario(G, 'An intake becomes a draft site, invites and notices, once however often it runs', async (ctx) => {
  const w = await intakeFor(['{teammate}', 'new.volunteer@example.org, not-an-email', '{owner}', 'NEW.volunteer@example.org']);
  const { processIntake } = await intakeLib();

  const first = await processIntake(w.intakeId);
  ctx.eq('processed', first.status, 'processed');
  if (first.status !== 'processed') return;
  eq(ctx, 'the existing user is added, the new address invited, the bad one reported', [first.added, first.invited, first.invalid], [[w.teammate], ['new.volunteer@example.org'], ['not-an-email']]);

  const site = await prisma.website.findUniqueOrThrow({ where: { id: first.websiteId }, select: { status: true, name: true, organizationId: true, electionDate: true, campaignInfo: true, _count: { select: { pages: true } } } });
  ctx.eq('a draft', site.status, 'DRAFT');
  ctx.eq('in the intake’s org', site.organizationId, w.org.campaign);
  ctx.eq('with the election date', site.electionDate?.toISOString().slice(0, 10), '2028-11-07');
  const info = site.campaignInfo as Record<string, unknown>;
  eq(ctx, 'the brief linked and the details kept', [info.briefIntakeId, info.office, info.description], [w.intakeId, 'US Senate', 'Running on water rights.']);
  ctx.check('with the template’s pages', site._count.pages > 0);
  ctx.check('the teammate is a member', Boolean(await prisma.organizationMember.findFirst({ where: { organizationId: w.org.campaign, userId: w.user.teammate, role: 'MEMBER' } })));
  ctx.eq('one pending invite', await prisma.organizationInvite.count({ where: { organizationId: w.org.campaign, status: 'PENDING' } }), 1);

  const onboarding = await prisma.notification.findMany({ where: { orgId: w.org.campaign, type: 'ORG_ONBOARDING' }, select: { recipientId: true, body: true } });
  eq(ctx, 'the owner got the onboarding notice', onboarding.map((n) => n.recipientId), [w.user.owner]);
  ctx.check('which names the address that could not be invited', onboarding[0]?.body.includes('not-an-email') ?? false, onboarding[0]?.body);
  const toAdmins = await prisma.notification.findMany({ where: { type: 'INTAKE_SUBMITTED', data: { path: ['intakeId'], equals: w.intakeId } }, select: { recipientId: true } });
  ctx.check('the platform admin heard about it', toAdmins.some((n) => n.recipientId === w.user.admin));
  ctx.check('the campaign owner did not get the admin note', !toAdmins.some((n) => n.recipientId === w.user.owner));
  ctx.eq('the intake is processed', (await prisma.getStartedIntake.findUniqueOrThrow({ where: { id: w.intakeId }, select: { status: true } })).status, 'processed');

  eq(ctx, 'running again does nothing', await processIntake(w.intakeId), { status: 'skipped', reason: 'already processed' });
  // Even forced back to "failed" (as after a crash late in the run), nothing is made twice.
  await prisma.getStartedIntake.update({ where: { id: w.intakeId }, data: { status: 'failed' } });
  const redo = await processIntake(w.intakeId);
  eq(ctx, 'a re-run finds the same site', redo.status === 'processed' ? [redo.websiteId, redo.created] : redo, [first.websiteId, false]);
  ctx.eq('one site', await prisma.website.count({ where: { organizationId: w.org.campaign } }), 1);
  ctx.eq('still one pending invite', await prisma.organizationInvite.count({ where: { organizationId: w.org.campaign, status: 'PENDING' } }), 1);
  ctx.eq('still one onboarding notice', await prisma.notification.count({ where: { orgId: w.org.campaign, type: 'ORG_ONBOARDING' } }), 1);
  ctx.eq('still one admin note each', await prisma.notification.count({ where: { type: 'INTAKE_SUBMITTED', recipientId: w.user.admin, data: { path: ['intakeId'], equals: w.intakeId } } }), 1);
});

scenario(G, 'Two processors racing on one intake make one site', async (ctx) => {
  const w = await intakeFor([]);
  const { processIntake } = await intakeLib();
  const results = await Promise.all([processIntake(w.intakeId), processIntake(w.intakeId), processIntake(w.intakeId)]);
  ctx.eq('one did the work', results.filter((r) => r.status === 'processed').length, 1);
  ctx.eq('one site', await prisma.website.count({ where: { organizationId: w.org.campaign } }), 1);
});

scenario(G, 'The sweep picks up an intake whose processing never started', async (ctx) => {
  const w = await intakeFor([]);
  const { retryIntakes } = await intakeLib();
  const later = new Date(Date.now() + 11 * 60_000);
  const r = await retryIntakes({ now: later, limit: 50 });
  ctx.check('it processed at least this one', r.processed >= 1, JSON.stringify(r));
  ctx.eq('this one is processed', (await prisma.getStartedIntake.findUniqueOrThrow({ where: { id: w.intakeId }, select: { status: true } })).status, 'processed');
  ctx.eq('nothing is left for the next run', (await retryIntakes({ now: later, limit: 50 })).processed, 0);
});
