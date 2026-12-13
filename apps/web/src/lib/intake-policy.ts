export type IntakeStep4Policy = {
  donationPlatforms: string[];
  crmPlatforms: string[];
  emailPlatforms: string[];
};

/**
 * PW-310 (D4, decided 2026-12-06): everything is stored and served in the
 * United States, so that is the only residency the intake records. The form
 * no longer offers a choice, and INTAKE_STEP4_POLICY_JSON cannot add one.
 */
export const DATA_RESIDENCY = 'US';

export const DEFAULT_INTAKE_STEP4_POLICY: IntakeStep4Policy = {
  donationPlatforms: ['ActBlue', 'Anedot', 'WinRed', 'Stripe', 'Other'],
  crmPlatforms: ['NGP VAN', 'Salesforce', 'HubSpot', 'NationBuilder', 'Other'],
  emailPlatforms: ['Mailchimp', 'Constant Contact', 'HubSpot', 'Campaign Monitor', 'Other'],
};

function sanitizeOptions(values: unknown, fallback: string[]): string[] {
  if (!Array.isArray(values)) {
    return fallback;
  }

  const normalized = values
    .map((value) => (typeof value === 'string' ? value.trim() : ''))
    .filter((value) => value.length > 0);

  return normalized.length > 0 ? normalized : fallback;
}

export function mergeIntakeStep4Policy(candidate?: Partial<IntakeStep4Policy>): IntakeStep4Policy {
  if (!candidate) {
    return DEFAULT_INTAKE_STEP4_POLICY;
  }

  return {
    donationPlatforms: sanitizeOptions(candidate.donationPlatforms, DEFAULT_INTAKE_STEP4_POLICY.donationPlatforms),
    crmPlatforms: sanitizeOptions(candidate.crmPlatforms, DEFAULT_INTAKE_STEP4_POLICY.crmPlatforms),
    emailPlatforms: sanitizeOptions(candidate.emailPlatforms, DEFAULT_INTAKE_STEP4_POLICY.emailPlatforms),
  };
}

/** The platform lists in force, read from the environment the same way everywhere. */
export function configuredIntakeStep4Policy(): IntakeStep4Policy {
  return parseIntakeStep4Policy(
    process.env.INTAKE_STEP4_POLICY_JSON ?? process.env.NEXT_PUBLIC_INTAKE_STEP4_POLICY_JSON ?? null
  );
}

export function parseIntakeStep4Policy(input?: string | null): IntakeStep4Policy {
  if (!input) {
    return DEFAULT_INTAKE_STEP4_POLICY;
  }

  try {
    const parsed = JSON.parse(input) as Partial<IntakeStep4Policy>;
    return mergeIntakeStep4Policy(parsed);
  } catch {
    return DEFAULT_INTAKE_STEP4_POLICY;
  }
}
