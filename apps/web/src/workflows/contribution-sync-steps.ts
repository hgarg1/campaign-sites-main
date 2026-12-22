import { syncDue } from '@/lib/contribution-sync';
import { publishesSettled } from '@/lib/live-tracked';

/** Safe to run twice: each event is claimed before it is sent, and CRM writes look up before they create. */
export async function contributionSyncStep(input: { organizationId: string }): Promise<Record<string, unknown>> {
  'use step';
  const report = await syncDue({ organizationId: input.organizationId, limit: 50 });
  // PUSH-7: the contributions page heard each event settle before the step returns.
  await publishesSettled();
  return report;
}
