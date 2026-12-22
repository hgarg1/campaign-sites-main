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
 *   AUDITOR_1           - audits the site: rules first, then a review of the
 *                         generated prose; critical findings in generated
 *                         sections are rewritten, at most twice (PW-207)
 *   CICD_BUILDER        - writes the generated draft to the site and builds
 *                         the release (PW-208)
 *   AUDITOR_2           - verifies the release: renders, disclaimer,
 *                         accessibility, budgets (PW-208)
 *   DEPLOYMENT          - goes live through the go-live policy, or holds; when
 *                         the policy wants a person to decide and the org has
 *                         approvers, waits for one (reminder at 48h, expiry
 *                         at 7 days) (PW-209)
 *
 * PUSH-7: every stage start and finish, and the run's end, publish the site's
 * build topics (lib/live-tracked buildTopics), so the build panel needs no fast poll.
 */
import { createHook, getWorkflowMetadata, sleep } from 'workflow';
import type { ArtPlan, WriteResult } from '@campaignsites/ai-pipeline';

/** Sections written at once: enough to keep a build quick, few enough to stop near the budget. */
const WRITE_CONCURRENCY = 4;
import {
  artDirectionStage,
  assembleGenerationStep,
  auditStep,
  buildRelease,
  remindApproversStep,
  settleApprovalStep,
  verifyReleaseStep,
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
import { APPROVAL_REMIND_AFTER_MS, auditFailure, MAX_AUDIT_REWRITES, sectionsToWrite, type ApprovalDecision } from './provision-site-shared';

export async function provisionSite(input: ProvisionInput): Promise<RunOutcome> {
  'use workflow';
  const { workflowRunId: runId } = getWorkflowMetadata();
  const jobs = input.jobIds;
  let outcome: RunOutcome = { ok: false, error: 'The run stopped before it finished' };

  try {
    await claimRun(input, runId);

    await startStage(jobs.BUILDER, input);
    const ingest = await ingestStage(input, runId);
    const artDirection = await artDirectionStage(input, runId, ingest);
    let generation: Record<string, unknown> | null = null;
    const plan = artDirection.plan as ArtPlan | undefined;
    const written: Record<string, WriteResult> = {};
    const writeAll = async (keys: string[], feedback: Record<string, string[]> = {}) => {
      for (let i = 0; i < keys.length; i += WRITE_CONCURRENCY) {
        const batch = keys.slice(i, i + WRITE_CONCURRENCY);
        const results = await Promise.all(batch.map((key) => writeSectionStep(input, runId, key, feedback[key] ?? [])));
        batch.forEach((key, n) => (written[key] = results[n]));
      }
    };
    if (plan) {
      await writeAll(sectionsToWrite(plan));
      generation = await assembleGenerationStep(input, runId, written);
    }
    await completeStage(jobs.BUILDER, { output: { ingest, artDirection, ...(generation ? { generation } : {}) } }, input);

    // PW-207: critical findings in generated sections go back to the writer, at most twice.
    await startStage(jobs.AUDITOR_1, input);
    let audit = await auditStep(input, runId, 0);
    let rewrites = 0;
    while (!audit.ok && !audit.blocking.length && generation && rewrites < MAX_AUDIT_REWRITES) {
      const keys = Object.keys(audit.rewrite).filter((k) => k in written);
      if (!keys.length) break;
      rewrites++;
      await writeAll(keys, audit.rewrite);
      generation = await assembleGenerationStep(input, runId, written);
      audit = await auditStep(input, runId, rewrites);
    }
    if (!audit.ok) throw new Error(auditFailure(audit, rewrites));
    await completeStage(jobs.AUDITOR_1, {}, input);

    await startStage(jobs.CICD_BUILDER, input);
    const release = await buildRelease(input, runId);
    await completeStage(
      jobs.CICD_BUILDER,
      { releaseId: release.releaseId, output: { created: release.created, ...(release.applied ? { applied: release.applied } : {}) } },
      input,
    );

    await startStage(jobs.AUDITOR_2, input);
    const verified = await verifyReleaseStep(input, runId, release.releaseId);
    await completeStage(jobs.AUDITOR_2, { releaseId: release.releaseId, output: { verified } }, input);

    await startStage(jobs.DEPLOYMENT, input);
    let deploy: { live: boolean; held?: string; decision?: string } = await deployRelease(input, release.releaseId, runId);
    const approval = (deploy as { approval?: { token: string; expiresAt: string } }).approval;
    if (approval) {
      // PW-209: wait for an approver, remind them once, and give up when the request expires.
      const hook = createHook<ApprovalDecision>({ token: approval.token });
      let received: ApprovalDecision | 'remind' | 'expired' = await Promise.race([hook, sleep(APPROVAL_REMIND_AFTER_MS).then(() => 'remind' as const)]);
      if (received === 'remind') {
        await remindApproversStep(input, runId, release.releaseId);
        received = await Promise.race([hook, sleep(new Date(approval.expiresAt)).then(() => 'expired' as const)]);
      }
      hook.dispose();
      deploy = await settleApprovalStep(input, runId, release.releaseId, received === 'expired' ? null : received);
    }
    await completeStage(
      jobs.DEPLOYMENT,
      {
        releaseId: release.releaseId,
        output: {
          ...(deploy.live ? { live: true } : { live: false, held: deploy.held }),
          ...(deploy.decision ? { approval: deploy.decision } : {}),
        },
      },
      input,
    );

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
