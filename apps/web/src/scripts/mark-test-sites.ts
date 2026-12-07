/**
 * PW-415 ops: marks (or unmarks) as test sites every website in the
 * organizations the given people own, e.g. the accounts of a live test run.
 * The same change as the Test site panel on the admin website page: audited,
 * and a live site's cached pages are purged (that needs RENDERER_SECRET and
 * RENDERER_ORIGIN; without them a live site shows the change within the hour,
 * so mark sites before they are built).
 *
 *   pnpm --filter @campaignsites/web test-sites:mark -- a@example.org b@example.org
 *   pnpm --filter @campaignsites/web test-sites:mark -- --apply a@example.org b@example.org
 *   pnpm --filter @campaignsites/web test-sites:mark -- --apply --off a@example.org
 *
 * Dry run unless --apply. Needs DATABASE_URL. Prints one line per website.
 */

import { prisma } from '../lib/database';
import { setTestSite } from '../lib/test-sites';

async function main() {
  const args = process.argv.slice(2).filter((a) => a !== '--');
  const apply = args.includes('--apply');
  const testSite = !args.includes('--off');
  const emails = args.filter((a) => !a.startsWith('--')).map((e) => e.trim().toLowerCase());
  if (emails.length === 0) {
    console.error('Name the owners: test-sites:mark -- [--apply] [--off] <email>...');
    process.exit(2);
  }

  const owners = await prisma.organizationMember.findMany({
    where: { role: 'OWNER', user: { email: { in: emails } } },
    select: { user: { select: { email: true } }, organization: { select: { id: true, name: true } } },
  });
  const found = new Set(owners.map((o) => o.user.email.toLowerCase()));
  for (const e of emails) if (!found.has(e)) console.log(`${e}\t(no organization owned by this address)`);

  let todo = 0;
  for (const o of owners) {
    const sites = await prisma.website.findMany({
      where: { organizationId: o.organization.id },
      select: { id: true, slug: true, status: true, testSite: true, liveReleaseId: true },
      orderBy: { createdAt: 'asc' },
    });
    if (sites.length === 0) console.log(`${o.user.email}\t${o.organization.name}\t(no websites yet)`);
    for (const s of sites) {
      const live = s.liveReleaseId ? 'live' : 'not live';
      if (s.testSite === testSite) {
        console.log(`${o.user.email}\t${s.slug}\t${s.status}\t${live}\talready ${testSite ? 'a test site' : 'not a test site'}`);
        continue;
      }
      todo++;
      if (!apply) {
        console.log(`${o.user.email}\t${s.slug}\t${s.status}\t${live}\twould ${testSite ? 'mark' : 'unmark'}`);
        continue;
      }
      const r = await setTestSite(s.id, testSite, { userId: 'script:mark-test-sites', justification: 'Live test run' });
      const purge = r?.purged === false ? '; renderer purge FAILED, shows within the hour' : r?.purged ? '; purged' : '';
      console.log(`${o.user.email}\t${s.slug}\t${s.status}\t${live}\t${testSite ? 'marked' : 'unmarked'}${purge}`);
    }
  }
  if (!apply && todo > 0) console.log(`\nDry run: ${todo} to change. Add --apply to change them.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
