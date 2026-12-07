/**
 * PW-404: contribution webhooks over real rows. An issued webhook accepts the
 * processor's request; a redelivery or a replay is stored once; replacing the
 * credentials stops the old URL; the same contribution sent to two orgs is
 * each org's own.
 */
import { randomBytes } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/database';
import { scenario } from './harness';
import { buildWorld } from './world';

const G = 'Contribution webhooks';

scenario(G, 'An ActBlue donation is stored once however often it arrives, and only with the current credentials', async (ctx) => {
  const { issueWebhook, receiveWebhook } = await import('@/lib/contribution-webhooks');
  const w = await buildWorld(prisma, {
    orgs: [{ key: 'campaign' }, { key: 'party' }],
    users: [{ key: 'owner', memberships: ['campaign:OWNER', 'party:OWNER'] }],
  });
  const site = await prisma.website.create({ data: { name: 'Jordan for Senate', slug: `contrib-${Date.now()}`, organizationId: w.org.campaign, userId: w.user.owner }, select: { id: true } });
  const siteHook = await prisma.integration.create({ data: { websiteId: site.id, type: 'FUNDRAISING', provider: 'actblue', config: {} } });
  const partyHook = await prisma.organizationIntegration.create({ data: { organizationId: w.org.party, type: 'FUNDRAISING', provider: 'actblue', config: {} } });

  const lineitem = `li-${Date.now()}`;
  const body = JSON.stringify({ donor: { firstname: 'Ana', lastname: 'Diaz', email: 'ana@sim.local' }, contribution: { createdAt: new Date().toISOString() }, lineitems: [{ lineitemId: lineitem, amount: '27.00' }] });
  const send = (issued: { url: string; username?: string; password?: string }, search = '') =>
    receiveWebhook({
      provider: 'actblue',
      key: new URL(issued.url).pathname.split('/').pop()!,
      rawBody: body,
      headers: new Headers({ authorization: `Basic ${Buffer.from(`${issued.username}:${issued.password}`).toString('base64')}` }),
      search: new URLSearchParams(search),
    });
  const rows = (organizationId: string) => prisma.contributionEvent.findMany({ where: { organizationId, externalId: lineitem }, orderBy: { kind: 'asc' } });

  const first = await issueWebhook({ kind: 'website', id: siteHook.id }, 'actblue');
  ctx.eq('the first delivery is stored', (await send(first)).status, 200);
  ctx.eq('a redelivery is accepted', (await send(first)).status, 200);
  const once = await rows(w.org.campaign);
  ctx.eq('and stored once', once.length, 1);
  ctx.eq('in cents', once[0]?.amountCents, 2700);
  ctx.eq('for the site', once[0]?.websiteId, site.id);
  ctx.eq('the integration records when it last heard', Boolean((await prisma.integration.findUniqueOrThrow({ where: { id: siteHook.id } })).webhookLastEventAt), true);

  ctx.eq('a refund of it is a separate event', (await send(first, 'event=refund')).status, 200);
  ctx.eq('so there are two rows', (await rows(w.org.campaign)).map((r) => r.kind).join(','), 'donation,refund');

  const second = await issueWebhook({ kind: 'website', id: siteHook.id }, 'actblue');
  ctx.eq('after replacing the credentials the old URL is refused', (await send(first)).status, 401);
  ctx.eq('the new one works', (await send(second)).status, 200);
  ctx.eq('the refusal was logged', (await prisma.serverLog.count({ where: { source: 'webhooks', message: { contains: 'unknown webhook key' } } })) > 0, true);

  const party = await issueWebhook({ kind: 'organization', id: partyHook.id }, 'actblue');
  ctx.eq('the same contribution sent to another org', (await send(party)).status, 200);
  ctx.eq('is that org’s own row', (await rows(w.org.party)).length, 1);
  ctx.eq('with no site, as it came through the org’s integration', (await rows(w.org.party))[0]?.websiteId, null);
  ctx.eq('the first org still has its two', (await rows(w.org.campaign)).length, 2);
});

scenario(G, 'A WinRed charge and its refunds are each stored once, by URL key alone (PW-406)', async (ctx) => {
  const { issueWebhook, receiveWebhook } = await import('@/lib/contribution-webhooks');
  const w = await buildWorld(prisma, { orgs: [{ key: 'campaign' }], users: [{ key: 'owner', memberships: ['campaign:OWNER'] }] });
  const hook = await prisma.organizationIntegration.create({ data: { organizationId: w.org.campaign, type: 'FUNDRAISING', provider: 'winred', config: {} } });
  const issued = await issueWebhook({ kind: 'organization', id: hook.id }, 'winred');
  const uid = `rv_ch_${Date.now()}`;
  const send = (extra: Record<string, unknown> = {}, key = new URL(issued.url).pathname.split('/').pop()!) =>
    receiveWebhook({ provider: 'winred', key, rawBody: JSON.stringify({ revv_uid: uid, amount: '40.00', email: 'cy@sim.local', created_at: new Date().toISOString(), ...extra }), headers: new Headers(), search: new URLSearchParams() });

  ctx.eq('the charge is accepted with no other credential', (await send()).status, 200);
  ctx.eq('a redelivery too', (await send()).status, 200);
  await send({ amount_refunded: '15.00' });
  await send({ amount_refunded: '15.00' });
  await send({ amount_refunded: '40.00' });
  const rows = await prisma.contributionEvent.findMany({ where: { organizationId: w.org.campaign, externalId: uid }, orderBy: [{ kind: 'asc' }, { amountCents: 'asc' }] });
  ctx.eq('one donation and two refunds', rows.map((r) => `${r.kind}:${r.amountCents}`).join(','), 'donation:4000,refund:1500,refund:4000');
  ctx.eq('a made-up key is refused', (await send({}, 'x'.repeat(43))).status, 401);
});

scenario(G, 'Contributions reach the CRM once, back off when it is down, dead-letter, and go again on retry (PW-405)', async (ctx) => {
  const { syncDue, syncContribution, retryDead, clearSettledPayloads, MAX_ATTEMPTS, BACKOFF_MS } = await import('@/lib/contribution-sync');
  const { encryptConfig, orgAadFor } = await import('@campaignsites/provisioning-core');
  process.env.INTEGRATION_CONFIG_KEY ??= randomBytes(32).toString('base64');
  const w = await buildWorld(prisma, { orgs: [{ key: 'campaign' }], users: [{ key: 'owner', memberships: ['campaign:OWNER'] }] });
  const org = w.org.campaign;
  await prisma.organizationIntegration.create({ data: { organizationId: org, type: 'CRM', provider: 'hubspot', config: encryptConfig({ accessToken: 'pat-sim' }, orgAadFor(org, 'hubspot')) as object } });
  const site = await prisma.website.create({ data: { name: 'Jordan', slug: `sync-${Date.now()}`, organizationId: org, userId: w.user.owner }, select: { id: true } });
  const make = (key: string, extra: Record<string, unknown> = {}) =>
    prisma.contributionEvent.create({ data: { organizationId: org, websiteId: site.id, provider: 'actblue', eventKey: key, kind: 'donation', externalId: key, amountCents: 2500, donorEmail: `${key}@sim.local`, payload: { raw: true }, ...extra } });

  // A fake HubSpot that remembers deals by name, like the real search would.
  let up = true;
  const deals = new Map<string, string>();
  let creates = 0;
  const fetchFn = (async (url: string, init: RequestInit) => {
    if (!up) return new Response('{}', { status: 503 });
    const body = JSON.parse(String(init.body ?? '{}'));
    if (url.endsWith('/contacts/batch/upsert')) return Response.json({ results: [{ id: `c-${body.inputs[0].id}` }] });
    if (url.endsWith('/deals/search')) {
      const id = deals.get(body.filterGroups[0].filters[0].value);
      return Response.json({ results: id ? [{ id }] : [] });
    }
    creates += 1;
    const id = `d${creates}`;
    deals.set(body.properties.dealname, id);
    return Response.json({ id }, { status: 201 });
  }) as unknown as typeof fetch;

  const a = await make('sim-a');
  let now = new Date();
  const both = await Promise.all([syncContribution(a.id, { now, fetchFn }), syncContribution(a.id, { now, fetchFn })]);
  ctx.eq('two runs at once: one sends, the other finds it taken', both.sort().join(','), 'busy,synced');
  const sent = await prisma.contributionEvent.findUniqueOrThrow({ where: { id: a.id } });
  ctx.eq('recorded as in the CRM', `${sent.syncStatus} ${sent.crmProvider} ${sent.crmRecordId}`, 'synced hubspot d1');
  await syncDue({ organizationId: org, now, fetchFn });
  ctx.eq('a later run sends nothing again', creates, 1);

  // Interrupted between the CRM and our database: the next run finds the deal instead of making another.
  await prisma.contributionEvent.update({ where: { id: a.id }, data: { syncStatus: 'pending', crmRecordId: null } });
  await syncDue({ organizationId: org, now, fetchFn });
  ctx.eq('a re-run creates no duplicate', `${creates} ${(await prisma.contributionEvent.findUniqueOrThrow({ where: { id: a.id } })).crmRecordId}`, '1 d1');

  up = false;
  const b = await make('sim-b');
  await syncDue({ organizationId: org, now, fetchFn });
  let row = await prisma.contributionEvent.findUniqueOrThrow({ where: { id: b.id } });
  ctx.eq('CRM down: retrying', row.syncStatus, 'failed');
  ctx.eq('after the first backoff', row.nextAttemptAt?.getTime(), now.getTime() + BACKOFF_MS[0]);
  await syncDue({ organizationId: org, now, fetchFn });
  ctx.eq('not tried again before then', (await prisma.contributionEvent.findUniqueOrThrow({ where: { id: b.id } })).syncAttempts, 1);
  for (let i = 1; i < MAX_ATTEMPTS; i++) {
    now = new Date(now.getTime() + 13 * 3_600_000);
    await syncDue({ organizationId: org, now, fetchFn });
  }
  row = await prisma.contributionEvent.findUniqueOrThrow({ where: { id: b.id } });
  ctx.eq(`after ${MAX_ATTEMPTS} attempts it is dead-lettered`, `${row.syncStatus} ${row.syncAttempts}`, `dead ${MAX_ATTEMPTS}`);
  ctx.eq('with the reason', /HTTP 503/.test(row.syncError ?? ''), true);
  ctx.eq('the owner heard', await prisma.notification.count({ where: { type: 'CONTRIBUTION_SYNC_FAILED', recipientId: w.user.owner } }), 1);

  up = true;
  ctx.eq('retry puts it back', await retryDead(org, [b.id]), 1);
  await syncDue({ organizationId: org, now, fetchFn });
  ctx.eq('and it goes through', (await prisma.contributionEvent.findUniqueOrThrow({ where: { id: b.id } })).syncStatus, 'synced');

  const later = new Date(now.getTime() + 31 * 86_400_000);
  await prisma.contributionEvent.updateMany({ where: { organizationId: org }, data: { receivedAt: now } });
  await clearSettledPayloads({ now: later });
  ctx.eq('raw bodies are dropped 30 days after settling', await prisma.contributionEvent.count({ where: { organizationId: org, NOT: [{ payload: { equals: Prisma.DbNull } }] } }), 0);
});

scenario(G, 'A donation goal shows webhook totals, net of refunds, and nothing when the data is stale (PW-414)', async (ctx) => {
  const { loadDonationGoalFeed } = await import('@/lib/donation-goal-feed');
  const w = await buildWorld(prisma, { orgs: [{ key: 'campaign' }], users: [{ key: 'owner', memberships: ['campaign:OWNER'] }] });
  const org = w.org.campaign;
  const site = await prisma.website.create({ data: { name: 'Jordan', slug: `goal-${Date.now()}`, organizationId: org, userId: w.user.owner }, select: { id: true } });
  const goal = (since?: string) => ({ type: 'donationGoal', variant: 'bar', content: { heading: 'Goal', goal: 1000, ctaLabel: 'Give', ...(since ? { since } : {}) } });
  const release = await prisma.siteRelease.create({
    data: { websiteId: site.id, spec: { pages: [{ sections: [goal('2026-12-01'), goal()] }] }, theme: {}, integrations: {}, specHash: `goal-${site.id}`, createdBy: w.user.owner, status: 'LIVE', publishedAt: new Date() },
    select: { id: true },
  });
  await prisma.website.update({ where: { id: site.id }, data: { liveReleaseId: release.id } });
  const now = new Date('2026-12-10T12:00:00Z');
  const hook = await prisma.integration.create({ data: { websiteId: site.id, type: 'FUNDRAISING', provider: 'actblue', config: {}, webhookKeyHash: `h-${site.id}`, webhookLastEventAt: new Date('2026-12-09T00:00:00Z') } });
  const ev = (key: string, kind: string, cents: number, at: string, email: string | null) =>
    prisma.contributionEvent.create({ data: { organizationId: org, websiteId: site.id, integrationId: hook.id, provider: 'actblue', eventKey: key, kind, externalId: key, amountCents: cents, donorEmail: email, occurredAt: new Date(at) } });
  await ev('g1', 'donation', 5000, '2026-12-02T10:00:00Z', 'a@sim.local');
  await ev('g2', 'donation', 2550, '2026-12-03T10:00:00Z', 'A@sim.local');
  await ev('g3', 'donation', 1000, '2026-12-04T10:00:00Z', null);
  await ev('g4', 'refund', 1000, '2026-12-05T10:00:00Z', 'a@sim.local');
  await ev('g0', 'donation', 9900, '2026-11-20T10:00:00Z', 'b@sim.local');

  const feed = await loadDonationGoalFeed(site.id, now);
  ctx.eq('available', feed.status, 'ok');
  ctx.eq('since Dec 1: $75.50 net of the $10 refund, in whole dollars', feed.totals['2026-12-01']?.raised, 75);
  ctx.eq('two donors: one email in two cases, and one without an email', feed.totals['2026-12-01']?.donors, 2);
  ctx.eq('all time includes November', feed.totals.all?.raised, 174);

  await prisma.integration.update({ where: { id: hook.id }, data: { webhookLastEventAt: new Date('2026-11-01T00:00:00Z') } });
  ctx.eq('nothing received for 30 days: unavailable', (await loadDonationGoalFeed(site.id, now)).status, 'unavailable');
  await prisma.integration.update({ where: { id: hook.id }, data: { webhookLastEventAt: new Date('2026-12-09T00:00:00Z'), healthStatus: 'failing' } });
  ctx.eq('failing credentials: unavailable', (await loadDonationGoalFeed(site.id, now)).status, 'unavailable');
  await prisma.integration.update({ where: { id: hook.id }, data: { healthStatus: 'unverified', webhookKeyHash: null } });
  ctx.eq('no webhook: unavailable', (await loadDonationGoalFeed(site.id, now)).status, 'unavailable');
});
