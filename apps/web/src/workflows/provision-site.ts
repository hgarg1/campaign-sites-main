/**
 * PW-203: the provisioning run (ADR 0002). Admission (lib/build-admission)
 * reserves the site's run slot, creates one BuildJob per stage and starts
 * this workflow; it orchestrates only, and all I/O happens in steps.
 *
 * The stages:
 *   BUILDER             - reads the brief into campaign facts (PW-205), plans
 *                         the design inside the composition rules (PW-214),
 *                         and writes each planned section (PW-206), a few at
 *                         a time, one step per section
 *   AUDITOR_1           - skipped (PW-207 audits)
 *   CICD_BUILDER        - writes the generated draft to the site and builds
 *                         the release (PW-208)
 *   AUDITOR_2           - verifies the release: renders, disclaimer,
 *                         accessibility, budgets (PW-208)
 *   DEPLOYMENT          - goes live through the go-live policy, or holds
 */
import { getWorkflowMetadata } from 'workflow';
import type { ArtPlan, WriteResult } from '@campaignsites/ai-pipeline';

/** Sections written at once: enough to keep a build quick, few enough to stop near the budget. */
const WRITE_CONCURRENCY = 4;
import {
  artDirectionStage,
  assembleGenerationStep,
  buildRelease,
  verifyReleaseStep,
  sectionsToWrite,
  writeSectionStep,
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
    let generation: Record<string, unknown> | null = null;
    const plan = artDirection.plan as ArtPlan | undefined;
    if (plan) {
      const keys = sectionsToWrite(plan);
      const written: Record<string, WriteResult> = {};
      for (let i = 0; i < keys.length; i += WRITE_CONCURRENCY) {
        const batch = keys.slice(i, i + WRITE_CONCURRENCY);
        const results = await Promise.all(batch.map((key) => writeSectionStep(input, runId, key)));
        batch.forEach((key, n) => (written[key] = results[n]));
      }
      generation = await assembleGenerationStep(input, runId, written);
    }
    await completeStage(jobs.BUILDER, {
      output: { ingest, artDirection, ...(generation ? { generation } : {}) },
    });

    await startStage(jobs.AUDITOR_1);
    await completeStage(jobs.AUDITOR_1, { output: { skipped: 'Audits land with PW-207' } });

    await startStage(jobs.CICD_BUILDER);
    const release = await buildRelease(input, runId);
    await completeStage(jobs.CICD_BUILDER, {
      releaseId: release.releaseId,
      output: { created: release.created, ...(release.applied ? { applied: release.applied } : {}) },
    });

    await startStage(jobs.AUDITOR_2);
    const verified = await verifyReleaseStep(input, runId, release.releaseId);
    await completeStage(jobs.AUDITOR_2, { releaseId: release.releaseId, output: { verified } });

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
