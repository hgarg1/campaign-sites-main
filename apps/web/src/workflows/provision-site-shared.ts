/**
 * What the provisioning workflow (provision-site.ts) and its steps share.
 * Workflow code runs in a sandbox without Node.js, so the workflow imports
 * its plain helpers and constants from here, never from the steps module or
 * anything that reaches the database. Keep this file free of runtime imports.
 */
import type { ArtPlan } from '@campaignsites/ai-pipeline';

/** PW-207: rounds of rewriting the audit may ask for before the build fails. */
export const MAX_AUDIT_REWRITES = 2;

/** PW-209: approvers are reminded after 48 hours; the request expires after 7 days. */
export const APPROVAL_REMIND_AFTER_MS = 48 * 60 * 60 * 1000;
export const APPROVAL_EXPIRES_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

/** PW-209: what an approver's decision resumes the run with. */
export interface ApprovalDecision {
  decision: 'approve' | 'reject';
  userId: string;
  note?: string | null;
}

export interface AuditOutcome {
  ok: boolean;
  /** Per generated section, the critical findings for the writer to fix. */
  rewrite: Record<string, string[]>;
  /** Critical findings only a person can fix: the build ends at once. */
  blocking: string[];
  /** Every critical finding, one line each, for the failure message. */
  critical: string[];
}

/** The key a written section is stored under (ai-pipeline sectionKey). */
const keyOf = (slug: string, index: number) => `${slug || 'home'}#${index}`;

/** The keys of the plan's sections that the pipeline writes, in page order. */
export function sectionsToWrite(plan: ArtPlan): string[] {
  return plan.pages.flatMap((p) => p.sections.map((s, i) => (s.mode === 'fill' ? keyOf(p.slug, i) : null)).filter((k): k is string => k !== null));
}

/** The message a failed audit ends the run with. */
export function auditFailure(outcome: AuditOutcome, rounds: number): string {
  const lines = outcome.blocking.length ? outcome.blocking : outcome.critical;
  const head = outcome.blocking.length
    ? 'The site needs changes only you can make before it can be published.'
    : `The audit still found problems after ${rounds} ${rounds === 1 ? 'rewrite' : 'rewrites'}.`;
  const more = lines.length > 6 ? ` (and ${lines.length - 6} more)` : '';
  return `${head} ${lines.slice(0, 6).join('; ')}${more}`;
}
