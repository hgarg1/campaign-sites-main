/**
 * PW-404: contribution webhooks over real rows. An issued webhook accepts the
 * processor's request; a redelivery or a replay is stored once; replacing the
 * credentials stops the old URL; the same contribution sent to two orgs is
 * each org's own.
 */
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
