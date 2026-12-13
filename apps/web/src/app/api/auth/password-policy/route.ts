import { NextResponse } from 'next/server';
import { currentPasswordPolicy } from '../../../../lib/security-config';
import { configuredIntakeStep4Policy } from '../../../../lib/intake-policy';
import { billingConfig, LEGACY_PLAN } from '@/lib/billing/entitlements';

export const dynamic = 'force-dynamic';

/**
 * Whether a new organization must choose a plan before its first build (BILL-7):
 * payment is enforced and new organizations do not start on Legacy. The intake
 * says so only then. Fails closed to false: the note is a courtesy, not a gate.
 */
async function buildNeedsPlan(): Promise<boolean> {
  try {
    const cfg = await billingConfig();
    return cfg.enforce && cfg.defaultPlan !== LEGACY_PLAN;
  } catch {
    return false;
  }
}

export async function GET() {
  return NextResponse.json({
    policy: await currentPasswordPolicy(),
    intakeStep4Policy: configuredIntakeStep4Policy(),
    buildNeedsPlan: await buildNeedsPlan(),
  });
}
