/**
 * PW-305: a parent org's rebrand reaches its descendants' live sites, against
 * PostgreSQL and the real release, go-live policy and publish code. No model is
 * called (no LLMLog row appears), a campaign's unpublished draft edits stay
 * unpublished, and each site's go-live policy decides whether it publishes.
 */
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/database';
import { instantiateTemplate, listTemplates } from '@campaignsites/site-components/src/templates';
import { scenario, type Ctx } from './harness';
import { buildWorld } from './world';

const G = 'Inherited changes';
const COMPLIANCE = { jurisdiction: 'US-FED', authorization: 'candidate-committee', committeeName: 'Friends of the Campaign' };
/**
 * Rendering checks (verify-release) need fully sized sample images the
 * template fixtures do not have; they have their own tests. Here verification
 * is recorded as passed, and counted, so the scenario shows each new release
 * goes through it.
 */
const verified: string[] = [];
const deps = async () => ({
  verify: async (releaseId: string) => {
    verified.push(releaseId);
    await prisma.siteRelease.update({ where: { id: releaseId }, data: { verifiedAt: new Date(), verification: { ok: true, checkedAt: new Date().toISOString(), pages: [], failures: [], skipped: ['sim'] } } });
    return { ok: true };
  },
  goLive: (await import('@/lib/go-live-policy')).goLiveAfterJob,
});
const eq = (ctx: Ctx, label: string, actual: unknown, expected: unknown) => ctx.eq(label, JSON.stringify(actual), JSON.stringify(expected));

/** The template with its [bracketed] copy and placeholder art replaced, as a finished site has them. */
function filled<T>(v: T): T {
  if (typeof v === 'string') return (/^\[[^\]]*\]$/.test(v.trim()) ? 'Real campaign copy' : v) as T;
  if (Array.isArray(v)) return v.map(filled) as T;
  if (v && typeof v === 'object') {
    const o = Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, filled(x)]));
    if (typeof o.src === 'string' && o.src.startsWith('placeholder:')) o.src = 'asset:simsample'; // an uploaded image: rendered with its size reserved
    return o as T;
  }
  return v;
}

/** A site made from a template, built and published, the way a first build leaves it. */
async function liveSite(orgId: string, userId: string, name: string) {
  const { createRelease, publishWebsite } = await import('@campaignsites/provisioning-core');
  const template = listTemplates()[0];
  const spec = filled(instantiateTemplate(template, { name }));
  const n = Math.random().toString(36).slice(2, 8);
  const site = await prisma.website.create({
    data: {
      name,
      slug: `inh-${n}`,
      organizationId: orgId,
      userId,
      siteDraft: { site: spec.site, theme: spec.theme, chrome: spec.chrome, integrations: { ...spec.integrations, donateUrl: 'https://secure.actblue.com/donate/sim' }, compliance: COMPLIANCE } as unknown as Prisma.InputJsonValue,
      pages: {
        create: spec.pages.map((p) => ({
          path: `/${p.slug}`,
          title: p.title,
          content: { sections: p.sections } as unknown as Prisma.InputJsonValue,
          seo: {} as Prisma.InputJsonValue,
        })),
      },
    },
    select: { id: true, slug: true, organizationId: true, liveReleaseId: true },
  });
  const built = await createRelease(site.id, userId);
  if (!built.ok) throw new Error(`template site does not build: ${JSON.stringify(built)}`);
  const published = await publishWebsite(site, userId, { releaseId: built.release.id });
  if (!published.ok) throw new Error(`template site does not publish: ${published.error} ${JSON.stringify((published as { issues?: unknown }).issues ?? []).slice(0, 600)}`);
  return site.id;
}

const liveTheme = async (websiteId: string) => {
  const site = await prisma.website.findUniqueOrThrow({ where: { id: websiteId }, select: { liveRelease: { select: { id: true, theme: true, spec: true } } } });
  return { releaseId: site.liveRelease!.id, theme: site.liveRelease!.theme as Record<string, unknown>, spec: site.liveRelease!.spec as { site: { name: string } } };
};

async function lock(orgId: string, brand: string) {
  await prisma.organization.update({ where: { id: orgId }, data: { branding: { siteDesign: { lockChildren: true, brand } } } });
}

scenario(G, 'A state party rebrand reaches every live site below it, with no model calls and no draft edits', async (ctx) => {
  const w = await buildWorld(prisma, {
    orgs: [{ key: 'state' }, { key: 'county', parent: 'state' }, { key: 'campaign', parent: 'county' }, { key: 'other' }],
    users: [{ key: 'chair', memberships: ['state:OWNER', 'county:OWNER', 'campaign:OWNER', 'other:OWNER'] }],
  });
  const u = w.user.chair;
  const sites = {
    state: await liveSite(w.org.state, u, 'State Party'),
    county: await liveSite(w.org.county, u, 'County Party'),
    campaign: await liveSite(w.org.campaign, u, 'Jordan for Senate'),
    other: await liveSite(w.org.other, u, 'Elsewhere'),
  };
  const draftOnly = await prisma.website.create({ data: { name: 'Draft', slug: `inh-draft-${Date.now()}`, organizationId: w.org.campaign, userId: u }, select: { id: true } });

  // The campaign renames itself in the editor but has not published.
  const draft = (await prisma.website.findUniqueOrThrow({ where: { id: sites.campaign }, select: { siteDraft: true } })).siteDraft as Record<string, Record<string, unknown>>;
  await prisma.website.update({ where: { id: sites.campaign }, data: { siteDraft: { ...draft, site: { ...draft.site, name: 'UNPUBLISHED NAME' } } as Prisma.InputJsonValue } });

  const before = await prisma.lLMLog.count();
  await lock(w.org.state, '#123456');
  const { inheritingSiteIds, refreshInheritedBatch } = await import('@/lib/inherited-fanout');
  const ids = await inheritingSiteIds(w.org.state);
  eq(ctx, 'the live sites below the state, not its own and not the draft-only site', [...ids].sort(), [sites.county, sites.campaign].sort());
  ctx.check('the draft-only site is not a candidate', !ids.includes(draftOnly.id));

  verified.length = 0;
  const totals = await refreshInheritedBatch(ids, u, await deps());
  ctx.eq('each new release was verified', verified.length, 2);
  eq(ctx, 'both published', totals, { unchanged: 0, not_live: 0, building: 0, published: 2, held: 0, failed: 0 });
  ctx.eq('no model was called', await prisma.lLMLog.count(), before);
  ctx.eq('the county site wears the new brand', (await liveTheme(sites.county)).theme.brand, '#123456');
  const campaign = await liveTheme(sites.campaign);
  ctx.eq('so does the campaign two levels down', campaign.theme.brand, '#123456');
  ctx.eq('the unpublished rename did not go live', campaign.spec.site.name, 'Jordan for Senate');
  ctx.check('the state’s own site is untouched', (await liveTheme(sites.state)).theme.brand !== '#123456');
  ctx.check('the other party is untouched', (await liveTheme(sites.other)).theme.brand !== '#123456');

  const again = await refreshInheritedBatch(ids, u, await deps());
  eq(ctx, 'running it again changes nothing', again, { unchanged: 2, not_live: 0, building: 0, published: 0, held: 0, failed: 0 });
});

scenario(G, 'Where a parent requires a person to publish, the rebrand is built, held and announced', async (ctx) => {
  const w = await buildWorld(prisma, {
    orgs: [{ key: 'state' }, { key: 'campaign', parent: 'state' }],
    users: [{ key: 'chair', memberships: ['state:OWNER', 'campaign:OWNER'] }],
  });
  const u = w.user.chair;
  const site = await liveSite(w.org.campaign, u, 'Casey for Council');
  const busy = await liveSite(w.org.campaign, u, 'Busy Site');
  await prisma.website.update({ where: { id: busy }, data: { activeRunId: 'run-in-flight' } });
  await prisma.orgInheritedPolicy.create({
    data: { parentOrgId: w.org.state, targetOrgId: w.org.campaign, rules: [{ resource: 'websites', actions: ['auto_publish'], allow: false }], note: 'Review before publishing' },
  });
  const { invalidateDescendantCaches } = await import('@/lib/org-policy');
  await invalidateDescendantCaches(w.org.state);
  const was = (await liveTheme(site)).releaseId;

  await lock(w.org.state, '#abcdef');
  const { refreshInheritedBatch } = await import('@/lib/inherited-fanout');
  const totals = await refreshInheritedBatch([site, busy], u, await deps());
  eq(ctx, 'one held, one skipped because a build is running', [totals.held, totals.building, totals.published], [1, 1, 0]);
  ctx.eq('the live release did not change', (await liveTheme(site)).releaseId, was);
  const ready = await prisma.siteRelease.findFirst({ where: { websiteId: site, status: 'READY' }, orderBy: { createdAt: 'desc' }, select: { theme: true, verifiedAt: true } });
  ctx.eq('a verified release with the new brand waits', (ready?.theme as { brand?: string } | undefined)?.brand, '#abcdef');
  ctx.check('it was verified', Boolean(ready?.verifiedAt));
  const notice = await prisma.notification.findFirst({ where: { orgId: w.org.campaign, type: 'WEBSITE_APPROVAL_REQUESTED' }, select: { title: true } });
  ctx.check('the campaign’s admins were told', Boolean(notice?.title.includes('ready to publish')), notice?.title);
});
