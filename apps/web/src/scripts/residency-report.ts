/**
 * PW-310 one-off (D4): lists every intake that asked for data residency
 * outside the US, so someone can tell those campaigns that their data is
 * stored and served in the United States. Read-only: it changes nothing and
 * contacts no one.
 *
 *   pnpm --filter @campaignsites/web residency:report
 *
 * Needs DATABASE_URL. Prints one tab-separated line per intake: date, chosen
 * region, organization, owner email, campaign name.
 */

import { prisma } from '../lib/database';
import { DATA_RESIDENCY } from '../lib/intake-policy';

async function main() {
  const rows = await prisma.getStartedIntake.findMany({
    where: { dataResidency: { not: null }, NOT: { dataResidency: { in: [DATA_RESIDENCY, ''] } } },
    select: {
      createdAt: true,
      dataResidency: true,
      campaignName: true,
      organization: { select: { name: true } },
      user: { select: { email: true } },
    },
    orderBy: { createdAt: 'asc' },
  });
  if (rows.length === 0) {
    console.log('No intake chose a region outside the US.');
    return;
  }
  console.log(['date', 'region', 'organization', 'owner', 'campaign'].join('\t'));
  for (const r of rows) {
    console.log([r.createdAt.toISOString().slice(0, 10), r.dataResidency, r.organization?.name ?? '', r.user?.email ?? '', r.campaignName].join('\t'));
  }
  console.log(`\n${rows.length} intake(s) chose a region outside the US.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
