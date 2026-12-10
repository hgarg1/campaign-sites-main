/**
 * ADD-9: a stale site addition's preview, rebuilt on the new live spec with
 * no model calls (lib/addition-stale.ts), in one step.
 */
import type { RefreshOutcome } from '@/lib/addition-refresh';
import { refreshAdditionStep } from './addition-fit-steps';

export async function refreshAdditionWorkflow(input: { requestId: string }): Promise<{ outcome: RefreshOutcome }> {
  'use workflow';
  return { outcome: await refreshAdditionStep(input.requestId) };
}
