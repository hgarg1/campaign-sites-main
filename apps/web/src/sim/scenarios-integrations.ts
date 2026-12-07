/**
 * PW-401: org-level integrations over real rows. A site with no fundraising
 * integration of its own gets its org's donate link into the release input;
 * a site with its own keeps its own; a child org's site never gets its
 * parent's.
 */
import { randomBytes } from 'node:crypto';
import { prisma } from '@/lib/database';
import { scenario } from './harness';
import { buildWorld } from './world';

const G = 'Org integrations';

scenario(G, "Sites use their org's integration unless they bring their own; child orgs never inherit", async (ctx) => {
  process.env.INTEGRATION_CONFIG_KEY ??= randomBytes(32).toString('base64');
  const { encryptConfig, aadFor, orgAadFor, effectiveIntegrations, loadPublicIntegrationData } = await import('@campaignsites/provisioning-core');
  const w = await buildWorld(prisma, {
    orgs: [{ key: 'party' }, { key: 'campaign', parent: 'party' }],
    users: [{ key: 'owner', memberships: ['party:OWNER'] }],
  });
  const site = (org: string, slug: string) =>
    prisma.website.create({ data: { name: slug, slug: `${slug}-${randomBytes(3).toString('hex')}`, organizationId: org, userId: w.user.owner }, select: { id: true } });
  const plain = await site(w.org.party, 'plain');
  const own = await site(w.org.party, 'own');
  const child = await site(w.org.campaign, 'child');

  await prisma.organizationIntegration.create({
    data: { organizationId: w.org.party, type: 'FUNDRAISING', provider: 'actblue', config: encryptConfig({ apiKey: 'k', donateUrl: 'https://secure.actblue.com/donate/party' }, orgAadFor(w.org.party, 'actblue')) as object },
  });
  await prisma.integration.create({
    data: { websiteId: own.id, type: 'FUNDRAISING', provider: 'winred', config: encryptConfig({ donateUrl: 'https://secure.winred.com/own' }, aadFor(own.id, 'winred')) as object },
  });

  ctx.eq('a plain site gets the org donate link', (await loadPublicIntegrationData(plain.id)).donateUrl, 'https://secure.actblue.com/donate/party');
  ctx.eq('a site with its own keeps its own', (await loadPublicIntegrationData(own.id)).donateUrl, 'https://secure.winred.com/own');
  ctx.eq("only the site's own row counts there", (await effectiveIntegrations(own.id)).map((r) => r.source).join(), 'website');
  ctx.eq("a child org's site gets nothing from the parent", (await effectiveIntegrations(child.id)).length, 0);
});

scenario(G, 'PW-402: the sweep checks saved credentials nobody checked, and records the verdict once', async (ctx) => {
  process.env.INTEGRATION_CONFIG_KEY ??= randomBytes(32).toString('base64');
  const { encryptConfig, orgAadFor } = await import('@campaignsites/provisioning-core');
  const { checkUnchecked } = await import('@/lib/integration-health');
  const w = await buildWorld(prisma, { orgs: [{ key: 'org' }], users: [] });
  const make = (provider: string, type: 'FUNDRAISING' | 'ANALYTICS', config: Record<string, string>) =>
    prisma.organizationIntegration.create({ data: { organizationId: w.org.org, type, provider, config: encryptConfig(config, orgAadFor(w.org.org, provider)) as object }, select: { id: true } });
  const good = await make('google_analytics', 'ANALYTICS', { measurementId: 'G-ABC1234' });
  const bad = await make('actblue', 'FUNDRAISING', { apiKey: 'k-123456', donateUrl: 'https://example.com/give' });

  const later = new Date(Date.now() + 6 * 60_000);
  const r = await checkUnchecked({ now: later, limit: 500 });
  ctx.check('it checked both', r.checked >= 2, JSON.stringify(r));
  const read = (id: string) => prisma.organizationIntegration.findUniqueOrThrow({ where: { id }, select: { healthStatus: true, healthMessage: true, lastHealthAt: true } });
  const g = await read(good.id);
  const b = await read(bad.id);
  ctx.eq('a valid measurement ID is ok', g.healthStatus, 'ok');
  ctx.eq('a donate page off ActBlue is failing', b.healthStatus, 'failing');
  ctx.check('with the reason', (b.healthMessage ?? '').includes('secure.actblue.com'), b.healthMessage ?? '');
  ctx.check('and no credential in it', !(b.healthMessage ?? '').includes('k-123456'));
  ctx.eq('stamped with the sweep time', g.lastHealthAt?.toISOString(), later.toISOString());
  ctx.eq('the next sweep has nothing of these left', (await prisma.organizationIntegration.count({ where: { id: { in: [good.id, bad.id] }, healthStatus: 'unchecked' } })), 0);
});
