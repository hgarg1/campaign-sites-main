/**
 * PW-405: sends an org's due contribution events to its CRM, started when a
 * webhook stores new ones (lib/contribution-sync.ts). The 15-minute
 * `contribution-sync` schedule covers retries and any start that failed.
 */
import { contributionSyncStep } from './contribution-sync-steps';

export interface ContributionSyncInput {
  organizationId: string;
}

export async function contributionSyncRun(input: ContributionSyncInput): Promise<Record<string, unknown>> {
  'use workflow';
  return contributionSyncStep(input);
}
