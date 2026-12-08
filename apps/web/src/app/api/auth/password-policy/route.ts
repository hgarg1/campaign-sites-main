import { NextResponse } from 'next/server';
import { configuredPasswordPolicy } from '../../../../lib/password-policy';
import { parseIntakeStep4Policy } from '../../../../lib/intake-policy';

export const dynamic = 'force-dynamic';

function getConfiguredIntakeStep4Policy() {
  return parseIntakeStep4Policy(
    process.env.INTAKE_STEP4_POLICY_JSON ?? process.env.NEXT_PUBLIC_INTAKE_STEP4_POLICY_JSON ?? null
  );
}

export async function GET() {
  return NextResponse.json({
    policy: configuredPasswordPolicy(),
    intakeStep4Policy: getConfiguredIntakeStep4Policy(),
  });
}
