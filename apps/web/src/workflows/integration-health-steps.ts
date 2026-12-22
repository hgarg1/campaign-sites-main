import { recordHealth } from '@/lib/integration-health';
import { publishesSettled } from '@/lib/live-tracked';

/** Safe to run twice: it only overwrites the row's health fields. */
export async function integrationHealthStep(input: { kind: 'website' | 'organization'; id: string }): Promise<Record<string, unknown>> {
  'use step';
  const outcome = await recordHealth(input);
  // PUSH-7: the integrations page heard the result before the step returns.
  await publishesSettled();
  return outcome as unknown as Record<string, unknown>;
}
