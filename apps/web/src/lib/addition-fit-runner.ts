/**
 * Starts the fit of a submitted site addition (ADD-8) as a workflow
 * (workflows/addition-fit.ts). Never throws into the route that submitted:
 * when the workflow cannot be started, the request is marked as failed with
 * a reason staff can see, rather than left waiting for a fit that never runs.
 */
import { start } from 'workflow/api';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { fitAdditionWorkflow } from '@/workflows/addition-fit';
import { tellStaff } from '@/lib/addition-staff';
import { additionChanged } from '@/lib/live-publish';

/** `byStaff`: a platform admin started it, so the org's paid standing is not checked (BILL-7). */
export async function startAdditionFit(requestId: string, opts: { byStaff?: boolean } = {}): Promise<void> {
  try {
    await start(fitAdditionWorkflow, [{ requestId, ...(opts.byStaff ? { byStaff: true } : {}) }]);
  } catch (error) {
    logger.error('Could not start a site addition fit', 'provisioning', error, { requestId });
    await prisma.additionRequest
      .updateMany({
        where: { id: requestId, status: 'FITTING' },
        data: {
          status: 'FIT_FAILED',
          fitAttempts: { increment: 1 },
          fit: { kind: 'failed', error: `The fit could not start: ${error instanceof Error ? error.message : String(error)}`.slice(0, 2000), summary: 'The preview could not be prepared automatically. Platform staff have been told and will follow up.' },
        },
      })
      .then(async (moved) => {
        if (moved.count === 1) await additionChanged(requestId);
      })
      .catch(() => undefined);
    await tellStaff(requestId, 'fit_failed');
  }
}
