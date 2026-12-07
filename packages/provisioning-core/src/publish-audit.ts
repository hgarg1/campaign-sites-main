import { createHash } from 'crypto';
import { prisma } from '@campaignsites/database';
import type { SiteSpec, SpecIssue } from '@campaignsites/site-spec';
// The rules only (no model client): they depend on site-spec alone.
import { auditRules, summarizeAudit } from '@campaignsites/ai-pipeline/src/audit/rules';

/**
 * PW-215: edits go through the audit before they go live.
 *
 * A release the provisioning run built was audited by its AUDITOR_1 stage
 * (PW-207). A release built from the editor's draft is audited here, at
 * publish, with the same deterministic rules: required pages, the disclaimer,
 * links, donation hosts, secrets and photo descriptions everywhere; and in
 * words an editor AI action wrote (recognized by the content hash its EDITOR
 * row recorded), no web addresses or contact details the campaign did not
 * give. Critical findings block the publish; warnings are passed on.
 */

/** The same content always hashes the same, whatever the key order. */
export function contentHash(value: unknown): string {
  const stable = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(stable)
      : v && typeof v === 'object'
        ? Object.fromEntries(Object.keys(v as Record<string, unknown>).sort().map((k) => [k, stable((v as Record<string, unknown>)[k])]))
        : v;
  return createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');
}

/** Content hashes of the sections editor AI actions wrote for a site. */
export async function aiWrittenHashes(websiteId: string): Promise<Set<string>> {
  const rows = await prisma.buildJob.findMany({ where: { websiteId, stage: 'EDITOR', status: 'COMPLETED' }, select: { output: true } });
  const out = new Set<string>();
  for (const r of rows) {
    const h = (r.output as { contentHash?: unknown } | null)?.contentHash;
    if (typeof h === 'string') out.add(h);
  }
  return out;
}

export interface PublishAudit {
  blocking: SpecIssue[];
  warnings: SpecIssue[];
}

export async function auditForPublish(websiteId: string, spec: SiteSpec): Promise<PublishAudit> {
  const written = await aiWrittenHashes(websiteId);
  const origins = Object.fromEntries(
    spec.pages.map((p) => [p.slug, p.sections.map((s, i) => (written.has(contentHash(s.content)) ? `${p.slug}#${i}` : null))]),
  );
  // PW-416: a test site's donate buttons lead to the renderer's "donations are off" page.
  const site = await prisma.website.findUnique({ where: { id: websiteId }, select: { testSite: true } });
  const summary = summarizeAudit(auditRules({ spec, schemaIssues: [], origins, testSite: site?.testSite === true }));
  // The path says where; the message says what (describeFinding's section key means nothing to staff).
  const issue = (severity: 'error' | 'warning') => (f: (typeof summary.critical)[number]): SpecIssue => ({
    severity,
    path: f.path,
    message: `${f.quote ? `"${f.quote}": ` : ''}${f.message}`,
  });
  return { blocking: summary.critical.map(issue('error')), warnings: summary.warnings.map(issue('warning')) };
}
