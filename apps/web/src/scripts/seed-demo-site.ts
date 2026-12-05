/**
 * LOCAL QA ONLY. Seeds a demo campaign site (the fictional Jordan Avery from
 * the component fixtures), builds a release through the real PW-107 path and
 * makes it live, so the renderer has something to serve.
 *
 *   DATABASE_URL=postgresql://…@localhost:…/qa pnpm --filter @campaignsites/web demo:seed
 *
 * Refuses any database that is not on localhost: every deployed environment
 * shares the production database.
 */

import { sampleLayouts, sampleSections, sampleSite } from '@campaignsites/site-components/src/fixtures';
import { prisma } from '../lib/database';
import { createRelease } from '@campaignsites/provisioning-core';

function assertLocal() {
  const url = process.env.DATABASE_URL ?? '';
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    /* fall through */
  }
  if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
    throw new Error(`demo:seed only runs against a local database (DATABASE_URL host is "${host || 'unset'}")`);
  }
}

async function main() {
  assertLocal();
  const s = sampleSections('DEMOCRAT');
  const l = sampleLayouts();
  const home = sampleSite('DEMOCRAT', [
    s['hero.splitPortrait'],
    s['stats.counters'],
    s['issues.cardGrid'],
    l.bento,
    s['endorsements.logoWall'],
    s['events.list'],
    s['donate.band'],
  ]) as Record<string, any>;
  const about = sampleSite('DEMOCRAT', [s['bio.longform'], s['bio.timeline']], 'about') as Record<string, any>;
  const vote = sampleSite('DEMOCRAT', [s['votingInfo.checklist'], s['faq.accordion']], 'vote') as Record<string, any>;

  const user = await prisma.user.upsert({
    where: { email: 'demo-owner@example.test' },
    update: {},
    create: { email: 'demo-owner@example.test', passwordHash: 'not-a-real-hash', name: 'Demo Owner' },
  });
  const org = await prisma.organization.upsert({
    where: { slug: 'avery-for-senate-demo' },
    update: {},
    create: { name: 'Avery for Senate (demo)', slug: 'avery-for-senate-demo', partyAffiliation: 'DEMOCRAT' } as never,
  });

  const siteDraft = {
    site: home.site,
    theme: home.theme,
    chrome: home.chrome,
    integrations: home.integrations,
    compliance: { jurisdiction: 'US-FED', authorization: 'candidate-committee', committeeName: 'Avery for Senate' },
  };
  const website = await prisma.website.upsert({
    where: { slug: 'jordan-avery' },
    update: { siteDraft },
    create: { name: 'Avery for Senate', slug: 'jordan-avery', organizationId: org.id, userId: user.id, siteDraft },
  });

  const pages = [
    { path: '/', title: 'Jordan Avery for State Senate', sections: home.pages[0].sections },
    { path: '/about', title: 'Meet Jordan', sections: about.pages[0].sections },
    { path: '/vote', title: 'Make your plan to vote', sections: vote.pages[0].sections },
  ];
  for (const p of pages) {
    await prisma.page.upsert({
      where: { websiteId_path: { websiteId: website.id, path: p.path } },
      update: { title: p.title, content: { sections: p.sections } },
      create: { websiteId: website.id, path: p.path, title: p.title, content: { sections: p.sections } },
    });
  }

  const result = await createRelease(website.id, user.id);
  if (!result.ok) {
    console.error(JSON.stringify(result, null, 2));
    throw new Error('Demo site did not validate');
  }
  await prisma.$transaction([
    prisma.siteRelease.updateMany({ where: { websiteId: website.id, status: 'LIVE' }, data: { status: 'SUPERSEDED' } }),
    prisma.website.update({ where: { id: website.id }, data: { liveReleaseId: result.release.id, mode: 'NORMAL' } }),
    prisma.siteRelease.update({ where: { id: result.release.id }, data: { status: 'LIVE', publishedAt: new Date() } }),
  ]);
  console.log(
    `jordan-avery: release ${result.release.id} (${result.created ? 'new' : 'existing'}, ${result.release.specHash.slice(0, 12)}) is live`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
