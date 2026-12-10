/**
 * PW-203: the provisioning limits, from SystemConfig `provisioning.limits`.
 * Its own module so the workflow steps can read them without importing
 * admission (which imports the workflow).
 */
import { prisma } from '@/lib/database';

export const LIMITS_CONFIG_KEY = 'provisioning.limits';

export interface ProvisioningLimits {
  /**
   * BILL-5: no longer read by admission; each org's monthly builds and model budget
   * are its plan's (lib/billing/entitlements). The billing migration copied these two
   * into the `legacy` plan, which existing orgs are on.
   */
  buildsPerMonth: number;
  /** What one run is assumed to spend on models, before it has spent anything. */
  estimatedBuildUsd: number;
  /** BILL-5: as buildsPerMonth, now the plan's. */
  llmBudgetUsdPerMonth: number;
  /** PW-206: the most one run may spend on models; generation stops there. */
  buildBudgetUsd: number;
  /** PW-215: what one editor AI action is assumed to spend, checked against the monthly budget before it runs. */
  estimatedSectionActionUsd: number;
}

/** Defaults until plans exist (D5); AI_PIPELINE.md sets the $5 build and $500 monthly figures. */
export const DEFAULT_LIMITS: ProvisioningLimits = {
  buildsPerMonth: 50,
  estimatedBuildUsd: 5,
  llmBudgetUsdPerMonth: 500,
  buildBudgetUsd: 10,
  estimatedSectionActionUsd: 0.25,
};

function num(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;
}

export async function getProvisioningLimits(): Promise<ProvisioningLimits> {
  const row = await prisma.systemConfig.findUnique({ where: { key: LIMITS_CONFIG_KEY } });
  const v = (row?.value ?? {}) as Record<string, unknown>;
  return {
    buildsPerMonth: num(v.buildsPerMonth, DEFAULT_LIMITS.buildsPerMonth),
    estimatedBuildUsd: num(v.estimatedBuildUsd, DEFAULT_LIMITS.estimatedBuildUsd),
    llmBudgetUsdPerMonth: num(v.llmBudgetUsdPerMonth, DEFAULT_LIMITS.llmBudgetUsdPerMonth),
    buildBudgetUsd: num(v.buildBudgetUsd, DEFAULT_LIMITS.buildBudgetUsd),
    estimatedSectionActionUsd: num(v.estimatedSectionActionUsd, DEFAULT_LIMITS.estimatedSectionActionUsd),
  };
}

