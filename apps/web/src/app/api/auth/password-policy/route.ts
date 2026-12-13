import { NextResponse } from 'next/server';
import { currentPasswordPolicy } from '../../../../lib/security-config';
import { configuredIntakeStep4Policy } from '../../../../lib/intake-policy';

export const dynamic = 'force-dynamic';

/**
 * Whether a new organization must choose a plan before its first build (BILL-7, B14): always,
 * since every new organization starts on Free (drafts only). The form shows it to new accounts
 * only; an existing organization is told its own plan by the submit's `onFree`.
 */
const BUILD_NEEDS_PLAN = true;

export async function GET() {
  return NextResponse.json({
    policy: await currentPasswordPolicy(),
    intakeStep4Policy: configuredIntakeStep4Policy(),
    buildNeedsPlan: BUILD_NEEDS_PLAN,
  });
}
