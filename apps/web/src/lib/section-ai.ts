/**
 * PW-215: the editor's per-section AI actions, server side.
 *
 * One action is one EDITOR BuildJob row (no run): every model call it makes
 * writes its LLMLog row against that row and adds its cost to it, so the
 * spend counts toward the org's monthly model budget like a build's (PW-203).
 * The action is refused before any call when the budget would not cover it.
 *
 * The result is not saved: the editor puts it in the page as an edit staff
 * can keep, change or undo, and it reaches the site only through save,
 * publish (assemble, audit, release) like any other edit.
 */
import type { Prisma } from '@prisma/client';
import {
  aiActionBlocked,
  pageSection,
  SECTION_AI_ACTIONS,
  TRANSLATE_LOCALES,
  type PageSection,
  type SectionAiAction,
  type TranslateLocale,
} from '@campaignsites/site-spec';
import { factsText, runSectionAction, type AuditFinding, type CampaignFacts } from '@campaignsites/ai-pipeline';
import { contentHash } from '@campaignsites/provisioning-core';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';
import { getProvisioningLimits } from '@/lib/provisioning-limits';
import { entitlements, requirePaidStanding } from '@/lib/billing/entitlements';
import { budgetRefusal, monthlySpendUsd, type SpendDb } from '@/lib/billing/budget';

import { STALE_ACTION_MS } from '@/lib/editor-actions';
export { STALE_ACTION_MS };

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

export interface SectionAiRequest {
  organizationId: string;
  websiteId: string;
  actorUserId: string;
  pageId: string;
  section: unknown;
  action: unknown;
  locale?: unknown;
}

export type SectionAiResponse =
  | { ok: true; section: PageSection; changed: string[]; warnings: Array<Pick<AuditFinding, 'rule' | 'path' | 'message' | 'quote'>>; jobId: string; costUsd: number | null }
  | { ok: false; status: number; reason: string; error: string; jobId?: string; billedThrough?: true; upgrade?: { needs: string | null } };

/** This month's model spend of an org, or (BILL-5) a pool of orgs, as the plan's budget counts it (lib/billing/budget). */
/** Inside a transaction, pass its tx (see SpendDb in billing/budget). */
export const monthSpend = (organizationIds: string | string[], db?: SpendDb) => monthlySpendUsd(organizationIds, new Date(), Array.isArray(organizationIds) ? 'pool' : 'own', db);

/** The campaign facts the build read from the brief, else what the site settings hold. */
async function campaignFacts(websiteId: string, siteDraft: unknown): Promise<string> {
  const builder = await prisma.buildJob.findFirst({
    where: { websiteId, stage: 'BUILDER', status: 'COMPLETED' },
    orderBy: { completedAt: 'desc' },
    select: { output: true },
  });
  const facts = obj(obj(builder?.output).ingest).facts as CampaignFacts | undefined;
  if (facts && typeof facts === 'object' && Array.isArray(facts.issues)) return factsText(facts);
  const site = obj(obj(siteDraft).site);
  return [
    ['Candidate', site.candidateName],
    ['Office', site.office],
    ['District', site.jurisdiction],
    ['Election date', site.electionDate],
  ]
    .filter(([, v]) => text(v))
    .map(([k, v]) => `${k}: ${text(v)}`)
    .join('\n');
}

export async function runEditorAiAction(req: SectionAiRequest): Promise<SectionAiResponse> {
  const refuse = (status: number, reason: string, error: string, jobId?: string): SectionAiResponse => ({ ok: false, status, reason, error, ...(jobId ? { jobId } : {}) });

  if (typeof req.action !== 'string' || !(SECTION_AI_ACTIONS as readonly string[]).includes(req.action)) {
    return refuse(400, 'bad_request', `action must be one of ${SECTION_AI_ACTIONS.join(', ')}`);
  }
  const action = req.action as SectionAiAction;
  let locale: TranslateLocale | undefined;
  if (action === 'translate') {
    if (typeof req.locale !== 'string' || !(TRANSLATE_LOCALES as readonly string[]).includes(req.locale)) {
      return refuse(400, 'bad_request', `locale must be one of ${TRANSLATE_LOCALES.join(', ')}`);
    }
    locale = req.locale as TranslateLocale;
  }
  const parsed = pageSection.safeParse(req.section);
  if (!parsed.success) return refuse(422, 'invalid_section', 'Fix the section’s errors before using an AI action on it');
  const section = parsed.data;
  const blocked = aiActionBlocked(section, action);
  if (blocked) return refuse(422, 'not_allowed', blocked);

  const [page, website] = await Promise.all([
    prisma.page.findFirst({ where: { id: req.pageId, websiteId: req.websiteId }, select: { path: true, title: true } }),
    prisma.website.findFirst({ where: { id: req.websiteId, organizationId: req.organizationId }, select: { siteDraft: true, campaignInfo: true } }),
  ]);
  if (!page || !website) return refuse(404, 'not_found', 'Not found');

  // BILL-5: the plan's model budget, pooled when a payer bills the org.
  const [limits, ent, spent] = await Promise.all([getProvisioningLimits(), entitlements(req.organizationId), monthSpend(req.organizationId)]);
  // BILL-7: AI actions cost money, so they need a paid plan in paid standing (a lapsed one is logged and
  // allowed while billing.enforce is off; Free never, B14).
  const lapsed = await requirePaidStanding(ent, 'editor AI');
  if (lapsed) {
    return {
      ...refuse(lapsed.status, lapsed.reason, lapsed.error),
      ...(lapsed.upgrade ? { upgrade: lapsed.upgrade } : {}),
      ...(lapsed.billedThrough ? { billedThrough: true as const } : {}),
    } as SectionAiResponse;
  }
  const poolSpent = ent.pool ? await monthSpend(ent.pool.orgIds) : null;
  const over = budgetRefusal(
    ent,
    { runs: 0, spentUsd: spent },
    poolSpent === null ? null : { runs: 0, spentUsd: poolSpent },
    { runs: 0, usd: limits.estimatedSectionActionUsd, kind: 'action' },
  );
  if (over) return refuse(429, over.reason, over.error);
  // One action at a time per site: each is several model calls.
  const running = await prisma.buildJob.findFirst({
    where: { websiteId: req.websiteId, stage: 'EDITOR', status: 'IN_PROGRESS', startedAt: { gte: new Date(Date.now() - STALE_ACTION_MS) } },
    select: { id: true },
  });
  if (running) return refuse(409, 'action_running', 'Another AI action is running on this site; try again when it finishes');

  const job = await prisma.buildJob.create({
    data: {
      websiteId: req.websiteId,
      stage: 'EDITOR',
      status: 'IN_PROGRESS',
      startedAt: new Date(),
      input: { action, ...(locale ? { locale } : {}), pageId: req.pageId, type: section.type, variant: section.variant, actorUserId: req.actorUserId },
    },
    select: { id: true },
  });
  // PUSH-7: the platform's jobs page shows the action running. Not awaited: a route calls this.
  publishSoon(topics.admin.jobs);

  const finish = async (status: 'COMPLETED' | 'FAILED', data: { output?: Obj; error?: string }) => {
    const row = await prisma.buildJob.update({
      where: { id: job.id },
      data: { status, completedAt: new Date(), ...(data.output ? { output: data.output as Prisma.InputJsonValue } : {}), ...(data.error ? { error: data.error } : {}) },
      select: { costUsd: true },
    });
    // The job ended; its model calls (the site's AI logs) and their cost (the org's usage) are in.
    publishSoon(topics.admin.jobs, topics.site(req.websiteId).build, topics.org(req.organizationId).usage);
    return row.costUsd === null ? null : Number(row.costUsd);
  };

  try {
    const result = await runSectionAction(
      { buildJobId: job.id, organizationId: req.organizationId },
      {
        section,
        action,
        locale,
        page: { slug: page.path.replace(/^\/+|\/+$/g, ''), title: page.title },
        factsText: await campaignFacts(req.websiteId, website.siteDraft),
        description: text(obj(website.campaignInfo).description),
      },
    );
    if (!result.ok) {
      await finish('FAILED', { error: result.error, output: { attempts: result.attempts, logIds: result.logIds } });
      return refuse(422, 'no_fit', result.error, job.id);
    }
    const costUsd = await finish('COMPLETED', {
      output: {
        attempts: result.attempts,
        logIds: result.logIds,
        changed: result.changed,
        warnings: result.warnings.length,
        // Lets publish recognize AI-written words and audit them as generated copy.
        contentHash: contentHash(result.section.content),
      },
    });
    return {
      ok: true,
      section: result.section,
      changed: result.changed,
      warnings: result.warnings.map(({ rule, path, message, quote }) => ({ rule, path, message, ...(quote ? { quote } : {}) })),
      jobId: job.id,
      costUsd,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await finish('FAILED', { error: message.slice(0, 2000) }).catch(() => undefined);
    logger.error('Editor AI action failed', 'provisioning', error, { websiteId: req.websiteId, jobId: job.id });
    return refuse(502, 'model_error', 'The AI could not be reached; nothing was changed. Try again in a moment.', job.id);
  }
}
