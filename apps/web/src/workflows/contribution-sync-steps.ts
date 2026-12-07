import { syncDue } from '@/lib/contribution-sync';

/** Safe to run twice: each event is claimed before it is sent, and CRM writes look up before they create. */
export async function contributionSyncStep(input: { organizationId: string }): Promise<Record<string, unknown>> {
  'use step';
  return syncDue({ organizationId: input.organizationId, limit: 50 });
}
