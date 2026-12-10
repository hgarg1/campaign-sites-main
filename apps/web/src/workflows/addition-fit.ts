/**
 * ADD-8 / ADD-9: a submitted site addition becomes a preview, a brief for
 * platform staff, or a failure, in three bounded steps (the model calls are
 * one of them), so a restart or a retry neither loses the request nor pays
 * for its model calls twice.
 */
import { prepareAdditionFit, runAdditionFit, settleAdditionFit } from './addition-fit-steps';

export interface AdditionFitRun {
  requestId: string;
  /** A platform admin started it (BILL-7: never gated on standing). */
  byStaff?: boolean;
}

export async function fitAdditionWorkflow(input: AdditionFitRun): Promise<Record<string, unknown>> {
  'use workflow';
  const prepared = await prepareAdditionFit(input.requestId, input.byStaff === true);
  if (!prepared.ok) return { skipped: prepared.reason };
  const fit = await runAdditionFit(input.requestId, prepared.jobId);
  const outcome = await settleAdditionFit(input.requestId, prepared.jobId, fit);
  return { outcome, kind: fit.kind };
}
