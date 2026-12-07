/**
 * PW-403: donate link checks over real rows, with the processors faked. An
 * incident opens at once on a dead page and only on the second transient
 * error; the org and platform admins hear once per incident and once on
 * recovery; links that leave the live release stop being checked.
 */
import { prisma } from '@/lib/database';
import { scenario, type Ctx } from './harness';
import { buildWorld } from './world';

const G = 'Donate links';
const eq = (ctx: Ctx, label: string, actual: unknown, expected: unknown) => ctx.eq(label, JSON.stringify(actual), JSON.stringify(expected));
const JORDAN = 'https://secure.actblue.com/donate/jordan';
const GONE = 'https://secure.winred.com/gone';

scenario(G, 'A dead donate link alerts once, a flaky one only when it stays down, and recovery is announced', async (ctx) => {
  const { checkDonateLinks } = await import('@/lib/donate-link-health');
  const w = await buildWorld(prisma, {
    orgs: [{ key: 'campaign' }],
    users: [{ key: 'owner', memberships: ['campaign:OWNER'] }, { key: 'admin', global: true }],
  });
  const site = await prisma.website.create({ data: { name: 'Jordan for Senate', slug: `jordan-${Date.now()}`, organizationId: w.org.campaign, userId: w.user.owner }, select: { id: true } });
  const spec = (links: string[]) => ({ site: { name: 'J' }, integrations: { donateUrl: `${links[0]}?refcode=web` }, pages: [{ sections: links.slice(1).map((l) => ({ cta: { href: l } })).concat([{ cta: { href: 'https://example.com/about' } }]) }] });
  let n = 0;
  const publish = async (links: string[]) => {
    const r = await prisma.siteRelease.create({ data: { websiteId: site.id, spec: spec(links), theme: {}, integrations: {}, specHash: `dl${++n}-${site.id}`, createdBy: w.user.owner, status: 'LIVE', publishedAt: new Date() }, select: { id: true } });
    await prisma.website.update({ where: { id: site.id }, data: { liveReleaseId: r.id } });
  };
  await publish([JORDAN, GONE]);

  const answers: Record<string, number> = { [JORDAN]: 200, [GONE]: 404 };
  const fetchFn = (async (url: string) => new Response('', { status: answers[url] ?? 200 })) as unknown as typeof fetch;
  let clock = Date.now();
  const run = () => checkDonateLinks({ now: new Date((clock += 60 * 60_000)), limit: 1000, fetchFn, sleep: async () => undefined });
  const notices = (type: 'DONATE_LINK_BROKEN' | 'DONATE_LINK_RECOVERED', recipientId: string) =>
    prisma.notification.count({ where: { type, recipientId, data: { path: ['websiteId'], equals: site.id } } });
  const row = (url: string) => prisma.donateLinkHealth.findUniqueOrThrow({ where: { websiteId_url: { websiteId: site.id, url } } });

  await run();
  eq(ctx, 'both links are tracked, without their query string, and nothing else', (await prisma.donateLinkHealth.findMany({ where: { websiteId: site.id }, select: { url: true }, orderBy: { url: 'asc' } })).map((r) => r.url), [JORDAN, GONE]);
  ctx.eq('the dead page opened an incident at once', (await row(GONE)).status, 'failing');
  ctx.eq('the owner heard', await notices('DONATE_LINK_BROKEN', w.user.owner), 1);
  ctx.eq('the platform admin heard', await notices('DONATE_LINK_BROKEN', w.user.admin), 1);

  await run();
  ctx.eq('still down: no second alert to the owner', await notices('DONATE_LINK_BROKEN', w.user.owner), 1);
  ctx.eq('nor to the admin', await notices('DONATE_LINK_BROKEN', w.user.admin), 1);

  answers[JORDAN] = 503;
  await run();
  ctx.eq('one 503 is not an incident', (await row(JORDAN)).status, 'ok');
  await run();
  ctx.eq('two in a row are', (await row(JORDAN)).status, 'failing');
  ctx.eq('so the owner now has two alerts, one per incident', await notices('DONATE_LINK_BROKEN', w.user.owner), 2);

  answers[GONE] = 200;
  await run();
  ctx.eq('the fixed link recovered', (await row(GONE)).status, 'ok');
  ctx.eq('and the owner was told once', await notices('DONATE_LINK_RECOVERED', w.user.owner), 1);
  await run();
  ctx.eq('only once', await notices('DONATE_LINK_RECOVERED', w.user.owner), 1);

  await publish([GONE]);
  await run();
  eq(ctx, 'a link no longer on the live site is dropped', (await prisma.donateLinkHealth.findMany({ where: { websiteId: site.id }, select: { url: true } })).map((r) => r.url), [GONE]);
});
