import { recordHealth } from '@/lib/integration-health';

/** Safe to run twice: it only overwrites the row's health fields. */
export async function integrationHealthStep(input: { kind: 'website' | 'organization'; id: string }): Promise<Record<string, unknown>> {
  'use step';
  return (await recordHealth(input)) as unknown as Record<string, unknown>;
}
