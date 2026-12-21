/**
 * A website build run in the admin workspace's words (MOB-33, MOB-36): what
 * each stage does, and how a run went from its stage rows.
 */
import type { JobStatus } from '@prisma/client';

/**
 * Each stage of a run: its name, as the web's run panel says it (lib/build-runs
 * STAGE_LABELS), and what it is doing, for a sentence ("failed while reading
 * the brief"). Kept here rather than imported, so the app's routes don't load
 * the workflow runtime build-runs needs.
 */
export const STAGE_NAMES: Record<string, string> = {
  BUILDER: 'Read the brief',
  AUDITOR_1: 'Audit the content',
  CICD_BUILDER: 'Build the release',
  AUDITOR_2: 'Verify the preview',
  DEPLOYMENT: 'Publish',
};

export const STAGE_WORDS: Record<string, string> = {
  BUILDER: 'reading the brief',
  AUDITOR_1: 'auditing the content',
  CICD_BUILDER: 'building the release',
  AUDITOR_2: 'verifying the preview',
  DEPLOYMENT: 'publishing',
};

/**
 * A run's outcome from its stage rows: failed if one failed; cancelled if one
 * was (a cancel, or a dead run reclaimed, cancels the stages not yet done);
 * running while one is to do; else built.
 */
export function runOutcome(statuses: JobStatus[]): 'running' | 'failed' | 'built' | 'cancelled' {
  if (statuses.includes('FAILED')) return 'failed';
  if (statuses.includes('CANCELLED')) return 'cancelled';
  if (statuses.some((s) => s === 'PENDING' || s === 'IN_PROGRESS')) return 'running';
  return 'built';
}
