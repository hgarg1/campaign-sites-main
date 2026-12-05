/**
 * PW-107 one-off: sites that were PUBLISHED before releases existed get a
 * release built from their draft and pages, and that release becomes live, so
 * the renderer keeps serving them. Sites whose content does not validate are
 * listed with their issues and left alone.
 *
 *   pnpm --filter @campaignsites/web releases:backfill           # dry run
 *   pnpm --filter @campaignsites/web releases:backfill --apply   # write
 *
 * Needs DATABASE_URL. Safe to re-run: sites that already have a live release
 * are skipped, and identical specs reuse the existing release.
 */

import { prisma } from '../lib/database';
import { buildSpec, createRelease } from '@campaignsites/provisioning-core';

const SYSTEM_USER = 'system:backfill-releases';

async function main() {
  const apply = process.argv.includes('--apply');
  const sites = await prisma.website.findMany({
    where: { status: 'PUBLISHED', liveReleaseId: null },
    select: {
      id: true,
      slug: true,
      name: true,
      electionDate: true,
      siteDraft: true,
      organization: { select: { partyAffiliation: true } },
      pages: { select: { path: true, title: true, content: true, seo: true } },
    },
  });

  let made = 0;
  let invalid = 0;
  for (const site of sites) {
    const built = buildSpec({ website: site, org: site.organization, pages: site.pages });
    if (!built.ok) {
      invalid++;
      console.log(`✗ ${site.slug}: ${built.issues.length} issue(s)`);
      for (const i of built.issues.slice(0, 5)) console.log(`    ${i.path}: ${i.message}`);
      continue;
    }
    if (!apply) {
      console.log(`✓ ${site.slug}: would create release ${built.hash.slice(0, 12)} and make it live`);
      made++;
      continue;
    }
    const result = await createRelease(site.id, SYSTEM_USER);
    if (!result.ok) continue;
    // Only point at it if nothing became live in the meantime.
    const moved = await prisma.website.updateMany({
      where: { id: site.id, liveReleaseId: null },
      data: { liveReleaseId: result.release.id },
    });
    if (moved.count === 1) {
      await prisma.siteRelease.update({
        where: { id: result.release.id },
        data: { status: 'LIVE', publishedAt: result.release.publishedAt ?? new Date() },
      });
      made++;
      console.log(`✓ ${site.slug}: release ${result.release.id} is live`);
    }
  }

  console.log(
    `${apply ? 'Applied' : 'Dry run'}: ${sites.length} published site(s) without a release; ` +
      `${made} ${apply ? 'made live' : 'ready'}, ${invalid} need content fixes first.`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
