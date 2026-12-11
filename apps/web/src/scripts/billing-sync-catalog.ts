/**
 * BILL-10: `pnpm --filter @campaignsites/web billing:sync-catalog`. Makes the Stripe account
 * of STRIPE_SANDBOX_CAMPAIGN_SITES_STRIPE_SECRET_KEY (or STRIPE_SECRET_KEY) sell what
 * billing_plans says. For a local or sandbox account; a deployed one is synced from the admin
 * billing page (🔄 Sync plans to Stripe), with that deployment's own key. A live key is refused
 * here unless VERCEL_ENV=production, as everywhere.
 */
import { prisma } from '@/lib/database';
import { toPlanInfo } from '@/lib/billing/entitlements';
import { keyMode, stripeClient, stripeSecretKey } from '@/lib/billing/stripe';
import { syncCatalog } from '@/lib/billing/stripe-catalog';

async function main() {
  const stripe = stripeClient();
  const key = stripeSecretKey();
  if (!stripe || !key) throw new Error('No Stripe key: set STRIPE_SANDBOX_CAMPAIGN_SITES_STRIPE_SECRET_KEY (or STRIPE_SECRET_KEY) in .env.local');
  const rows = await prisma.billingPlan.findMany({ orderBy: { sortOrder: 'asc' } });
  const report = await syncCatalog(stripe, rows.map(toPlanInfo));
  console.log(`Stripe (${keyMode(key)}):`);
  for (const p of report.plans) console.log(`  ${p.planKey}: product ${p.productId}, price ${p.priceId}${p.created.length ? ` (new ${p.created.join(', ')})` : ''}`);
  console.log(`  portal: ${report.portal.id}${report.portal.created ? ' (new)' : ''}`);
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
