/**
 * PW-203: the provisioning run (ADR 0002). Admission (lib/build-admission)
 * reserves the site's run slot, creates one BuildJob per stage and starts
 * this workflow; it orchestrates only, and all I/O happens in steps.
 *
 * Until generation lands, the run builds from the current draft:
 *   BUILDER             - reads the brief into campaign facts (PW-205), then
 *                         plans the design inside the composition rules
 *                         (PW-214); the spec is generated from both with PW-206
 *   AUDITOR_1           - skipped (PW-207 audits)
 *   CICD_BUILDER        - builds the release (createRelease)
 *   AUDITOR_2           - skipped (PW-208 verifies)
 *   DEPLOYMENT          - goes live through the go-live policy, or holds
 */
import { getWorkflowMetadata } from 'workflow';
import {
  artDirectionStage,
  buildRelease,
  claimRun,
  completeStage,
  deployRelease,
  finishRun,
  ingestStage,
  notifyOutcome,
  startStage,
  type ProvisionInput,
  type RunOutcome,
} from './provision-site-steps';

export async function provisionSite(input: ProvisionInput): Promise<RunOutcome> {
  'use workflow';
  const { workflowRunId: runId } = getWorkflowMetadata();
  const jobs = input.jobIds;
  let outcome: RunOutcome = { ok: false, error: 'The run stopped before it finished' };

  try {
    await claimRun(input, runId);

    await startStage(jobs.BUILDER);
    const ingest = await ingestStage(input, runId);
    const artDirection = await artDirectionStage(input, runId, ingest);
    await completeStage(jobs.BUILDER, {
      output: { ingest, artDirection, generation: 'The release is built from the current draft until generation lands (PW-206)' },
    });

    await startStage(jobs.AUDITOR_1);
    await completeStage(jobs.AUDITOR_1, { output: { skipped: 'Audits land with PW-207' } });

    await startStage(jobs.CICD_BUILDER);
    const release = await buildRelease(input, runId);
    await completeStage(jobs.CICD_BUILDER, { releaseId: release.releaseId, output: { created: release.created } });

    await startStage(jobs.AUDITOR_2);
    await completeStage(jobs.AUDITOR_2, { output: { skipped: 'Release verification lands with PW-208' } });

    await startStage(jobs.DEPLOYMENT);
    const deploy = await deployRelease(input, release.releaseId, runId);
    await completeStage(jobs.DEPLOYMENT, {
      releaseId: release.releaseId,
      output: deploy.live ? { live: true } : { live: false, held: deploy.held },
    });

    outcome = { ok: true, releaseId: release.releaseId, live: deploy.live, ...(deploy.held ? { held: deploy.held } : {}) };
  } catch (error) {
    outcome = { ok: false, error: error instanceof Error ? error.message : String(error) };
  } finally {
    const owned = await finishRun(input, runId, outcome);
    // A cancelled run has lost the site: the user cancelled it, so no notice.
    if (owned) {
      try {
        await notifyOutcome(input, runId, outcome);
      } catch {
        // The build has finished either way; a notice that cannot be sent does not change its outcome.
      }
    }
  }

  if (!outcome.ok) throw new Error(outcome.error);
  return outcome;
}
