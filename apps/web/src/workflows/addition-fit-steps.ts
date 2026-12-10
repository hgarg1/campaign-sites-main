/**
 * ADD-8 / ADD-9: the steps of a site addition's fit (workflows/addition-fit.ts).
 * Each is a "use step" function, retried on an ordinary error and safe to run
 * twice: the logic and its idempotency live in lib/addition-fit-run.ts.
 */
import type { AdditionFitResult } from '@campaignsites/ai-pipeline';
import { prepareFit, runFit, settleFit, type Prepared, type SettleOutcome } from '@/lib/addition-fit-run';
import { refitStale, type RefreshOutcome } from '@/lib/addition-refresh';

export async function prepareAdditionFit(requestId: string, byStaff = false): Promise<Prepared> {
  'use step';
  return prepareFit(requestId, { byStaff });
}

export async function runAdditionFit(requestId: string, jobId: string): Promise<AdditionFitResult> {
  'use step';
  return runFit(requestId, jobId);
}

export async function settleAdditionFit(requestId: string, jobId: string, fit: AdditionFitResult): Promise<SettleOutcome> {
  'use step';
  return settleFit(requestId, jobId, fit);
}

export async function refreshAdditionStep(requestId: string): Promise<RefreshOutcome> {
  'use step';
  return refitStale(requestId);
}
