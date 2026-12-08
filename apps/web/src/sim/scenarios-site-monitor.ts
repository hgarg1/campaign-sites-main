/**
 * PW-407: live-site checks over real rows, with the site faked. An outage
 * opens one incident and one notice per person, a mismatched release is
 * flagged, recovery is announced once, and a site that is no longer live
 * stops being monitored.
 */
import { prisma } from '@/lib/database';
import { scenario } from './harness';
import { buildWorld } from './world';

const G = 'Site monitor';

scenario(G, 'An outage alerts once, a wrong release is flagged, recovery is announced once, and history is kept', async (ctx) => {
  const { runSiteMonitor } = await import('@/lib/site-monitor');
  const w = await buildWorld(prisma, {
    orgs: [{ key: 'campaign' }],
    users: [{ key: 'owner', memberships: ['campaign:OWNER'] }, { key: 'admin', global: true }],
  });
  const slug = `monitor-${Date.now()}`;
  const site = await prisma.website.create({ data: { name: 'Jordan for Senate', slug, organizationId: w.org.campaign, userId: w.user.owner }, select: { id: true } });
  const footer = 'Paid for by Jordan for Senate';
  const release = await prisma.siteRelease.create({
    data: { websiteId: site.id, spec: { site: { name: 'J' }, chrome: { footer: { paidForBy: footer } }, pages: [] }, theme: {}, integrations: {}, specHash: `mon-${site.id}`, createdBy: w.user.owner, status: 'LIVE', publishedAt: new Date() },
    select: { id: true },
  });
  await prisma.website.update({ where: { id: site.id }, data: { liveReleaseId: release.id } });

  let status = 200;
  let served = release.id;
  const fetchFn = (async (url: string) => {
    const { host, pathname } = new URL(url);
    // SEO-46: what search engines see: robots.txt, the sitemap and the canonical link.
    if (pathname === '/robots.txt') return new Response('User-agent: *\nAllow: /\n', { status: 200 });
    if (pathname === '/sitemap.xml') return new Response('<urlset/>', { status: 200 });
    const canonical = `<link rel="canonical" href="https://${host}/">`;
    if (!url.includes(slug)) return new Response(`<meta name="cs-release" content="other">${canonical}${footer}`, { status: 200 });
    return new Response(`<html><head><meta name="cs-release" content="${served}">${canonical}</head><body>${footer}</body></html>`, { status });
  }) as unknown as typeof fetch;
  let clock = Date.now();
  const run = () => {
    clock += 15 * 60_000;
    return runSiteMonitor({ now: new Date(clock), limit: 1000, fetchFn, tlsExpiry: async () => new Date(clock + 60 * 86_400_000), sleep: async () => undefined, clock: () => clock });
  };
  const notices = (type: 'SITE_PROBLEM' | 'SITE_RECOVERED', recipientId: string) => prisma.notification.count({ where: { type, recipientId, data: { path: ['websiteId'], equals: site.id } } });
  const monitor = () => prisma.siteMonitor.findUniqueOrThrow({ where: { websiteId: site.id } });

  await run();
  ctx.eq('a healthy site is up', (await monitor()).status, 'up');
  ctx.eq('and the release it serves is recorded', (await monitor()).servedReleaseId, release.id);
  await run();
  ctx.eq('a site checked 15 minutes ago is due again', await prisma.siteCheck.count({ where: { websiteId: site.id } }), 2);

  status = 503;
  await run();
  ctx.eq('a 503 opens an incident', (await monitor()).status, 'down');
  ctx.eq('the owner heard', await notices('SITE_PROBLEM', w.user.owner), 1);
  ctx.eq('the platform admin heard', await notices('SITE_PROBLEM', w.user.admin), 1);
  await run();
  ctx.eq('still down: no second alert', await notices('SITE_PROBLEM', w.user.owner), 1);

  status = 200;
  await run();
  ctx.eq('back up', (await monitor()).status, 'up');
  ctx.eq('recovery announced', await notices('SITE_RECOVERED', w.user.owner), 1);
  await run();
  ctx.eq('once', await notices('SITE_RECOVERED', w.user.owner), 1);

  served = 'rel_someone_else';
  await run();
  const m = await monitor();
  ctx.eq('serving another release is a problem', m.status, 'down');
  ctx.eq('and it says which', (m.problems as string[]).some((p) => p.includes('rel_someone_else')), true);
  ctx.eq('a second incident, a second alert', await notices('SITE_PROBLEM', w.user.owner), 2);

  await prisma.website.update({ where: { id: site.id }, data: { liveReleaseId: null } });
  await run();
  ctx.eq('a site taken offline stops being monitored', await prisma.siteMonitor.count({ where: { websiteId: site.id } }), 0);
  ctx.eq('its check history stays for the 30 days', (await prisma.siteCheck.count({ where: { websiteId: site.id } })) >= 7, true);
});
