/**
 * PW-306: processes one get-started intake (lib/intake-processing.ts) as a
 * workflow, so a failure is retried as a step rather than lost with the
 * request. The hourly hygiene sweep picks up any intake this never reached.
 */
import { processIntakeStep } from './process-intake-steps';

export interface ProcessIntakeInput {
  intakeId: string;
}

export async function processIntakeRun(input: ProcessIntakeInput): Promise<Record<string, unknown>> {
  'use workflow';
  return processIntakeStep(input.intakeId);
}
