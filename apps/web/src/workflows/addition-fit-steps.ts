/**
 * ADD-8 / ADD-9: the steps of a site addition's fit (workflows/addition-fit.ts).
 * Each is a "use step" function, retried on an ordinary error and safe to run
 * twice: the logic and its idempotency live in lib/addition-fit-run.ts.
 */
import type { AdditionFitResult } from '@campaignsites/ai-pipeline';
import { prepareFit, runFit, settleFit, type Prepared, type SettleOutcome } from '@/lib/addition-fit-run';
import { refitStale, type RefreshOutcome } from '@/lib/addition-refresh';
import { publishesSettled } from '@/lib/live-tracked';

export async function prepareAdditionFit(requestId: string, byStaff = false): Promise<Prepared> {
  'use step';
  return settled(prepareFit(requestId, { byStaff }));
}

export async function runAdditionFit(requestId: string, jobId: string): Promise<AdditionFitResult> {
  'use step';
  return settled(runFit(requestId, jobId));
}

export async function settleAdditionFit(requestId: string, jobId: string, fit: AdditionFitResult): Promise<SettleOutcome> {
  'use step';
  return settled(settleFit(requestId, jobId, fit));
}

export async function refreshAdditionStep(requestId: string): Promise<RefreshOutcome> {
  'use step';
  return settled(refitStale(requestId));
}

/** A step's notifications (staff, the requester) reach their bells before it returns. */
async function settled<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } finally {
    await publishesSettled();
  }
}
