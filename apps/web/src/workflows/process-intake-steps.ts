import { processIntake } from '@/lib/intake-processing';

/** Safe to run twice: processIntake claims the intake and every part of it is idempotent. */
export async function processIntakeStep(intakeId: string): Promise<Record<string, unknown>> {
  'use step';
  return (await processIntake(intakeId)) as unknown as Record<string, unknown>;
}
