import { processIntake } from '@/lib/intake-processing';
import { publishesSettled } from '@/lib/live-tracked';

/** Safe to run twice: processIntake claims the intake and every part of it is idempotent. */
export async function processIntakeStep(intakeId: string): Promise<Record<string, unknown>> {
  'use step';
  try {
    return (await processIntake(intakeId)) as unknown as Record<string, unknown>;
  } finally {
    // PUSH-7: what it published (the new site, the invited team) is heard before the step returns.
    await publishesSettled();
  }
}
