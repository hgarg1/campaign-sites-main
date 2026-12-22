/**
 * ADD-8 / ADD-9: running the fit of a submitted site addition. The workflow
 * (workflows/addition-fit.ts) calls these as steps; they hold the logic, so
 * they can be tested without the workflow runtime.
 *
 *   prepare - the request is still FITTING; the org's model budget covers a
 *             fit; one EDITOR BuildJob row is made (or found, on a retry) and
 *             the request points at it. Every model call is charged to it, so
 *             the spend counts toward the org's month like any build (PW-203).
 *   run     - the fit itself (ai-pipeline fitAddition). On a retry after the
 *             job finished, its saved result is returned without new calls.
 *   settle  - the request moves on: a preview (ADD-9), a brief for staff, or
 *             a failure. Every move is conditional on the request still being
 *             this job's and in the state the job expects.
 */
import type { Prisma } from '@prisma/client';
import { additionCatalogue, factsText, fitAddition, type AdditionFitResult, type CampaignFacts, type PlanAsset, type SiteFacts } from '@campaignsites/ai-pipeline';
import { componentAccess, upgradeStoredSpec } from '@campaignsites/provisioning-core';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { getProvisioningLimits } from '@/lib/provisioning-limits';
import { monthSpend } from '@/lib/section-ai';
import { entitlements, requirePaidStanding } from '@/lib/billing/entitlements';
import { budgetRefusal } from '@/lib/billing/budget';
import { assembleAddition, storedFit, type AssembleDeps } from '@/lib/addition-assemble';
import { ADDITION_LIMITS, type NewPage, type TextBlock } from '@/lib/additions';
import { tellStaff } from '@/lib/addition-staff';
import { additionChanged, publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

/**
 * A fit costs at most about this many editor section actions: two decisions,
 * two writing rounds of up to three attempts, and two reviews. The budget is
 * checked against the worst case, so a month never ends overspent.
 */
export const FIT_COST_FACTOR = 10;

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

export type Prepared = { ok: true; jobId: string } | { ok: false; reason: string };

const FAILED_SUMMARY = 'The preview could not be prepared automatically. Platform staff have been told and will follow up.';

async function failRequest(requestId: string, where: Prisma.AdditionRequestWhereInput, error: string, summary = FAILED_SUMMARY): Promise<void> {
  const failed = await prisma.additionRequest.updateMany({
    where: { id: requestId, ...where },
    data: { status: 'FIT_FAILED', fitAttempts: { increment: 1 }, fit: { kind: 'failed', error: error.slice(0, 2000), summary } },
  });
  if (failed.count === 1) await additionChanged(requestId);
}

export async function prepareFit(requestId: string, opts: { byStaff?: boolean } = {}): Promise<Prepared> {
  const request = await prisma.additionRequest.findUnique({ where: { id: requestId } });
  if (!request || request.status !== 'FITTING') return { ok: false, reason: 'not fitting' };
  // A retried step finds the job it made.
  if (request.buildJobId) {
    const job = await prisma.buildJob.findUnique({ where: { id: request.buildJobId }, select: { id: true, input: true } });
    if (job && obj(job.input).additionId === requestId && obj(job.input).submittedAt === request.submittedAt?.toISOString()) return { ok: true, jobId: job.id };
  }
  // BILL-5: the plan's model budget, and the pool's when a payer bills the org.
  const [limits, ent] = await Promise.all([getProvisioningLimits(), entitlements(request.organizationId)]);
  // BILL-7: a fit is paid model work, so it needs a paid plan in paid standing (a lapsed one is logged and
  // allowed while billing.enforce is off; Free never). Not for one a platform admin started: what our staff
  // do is never gated. The budget still applies.
  const lapsed = opts.byStaff ? null : await requirePaidStanding(ent, 'addition preview');
  if (lapsed) {
    // Staff read the error in the queue: refitting before the plan is renewed only fails again.
    const free = lapsed.reason === 'free_plan';
    await failRequest(
      requestId,
      { status: 'FITTING' },
      free
        ? 'Not prepared: the organization is on the Free plan (free_plan). Refit once it has a paid plan.'
        : 'Not prepared: the organization has no active plan (billing_lapsed). Refit once it is renewed.',
      `${lapsed.error} The preview wasn’t prepared. Once ${free ? 'a plan is chosen' : 'the plan is renewed'}, platform staff can prepare it, or you can withdraw this request and ask again.`,
    );
    return { ok: false, reason: 'billing' };
  }
  const perFit = limits.estimatedSectionActionUsd * FIT_COST_FACTOR;
  // One org's fits are admitted one at a time, each counting the fits still
  // running as already spent: three requests submitted together cannot all
  // pass a check that none of them has charged yet.
  const admitted = await prisma.$transaction(async (tx) => {
    // Per payer when the budget is pooled, so two orgs billed through it cannot both pass the pool check.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'addition-fit:' + (ent.pool ? ent.payerOrgId : request.organizationId)}))`;
    const pool = ent.pool?.orgIds ?? null;
    const fitsRunning = (organizationId: string | { in: string[] }) =>
      tx.buildJob.count({ where: { stage: 'EDITOR', status: 'IN_PROGRESS', website: { organizationId }, input: { path: ['kind'], equals: 'addition' } } });
    // Every read here goes through tx: the transaction holds the function's only database
    // connection (connection_limit=1), so a read through prisma would wait on it until the
    // transaction timed out, and the fit would never start.
    const [spent, running, poolSpent, poolRunning] = await Promise.all([
      monthSpend(request.organizationId, tx),
      fitsRunning(request.organizationId),
      pool ? monthSpend(pool, tx) : null,
      pool ? fitsRunning({ in: pool }) : 0,
    ]);
    // Each running fit is counted at its worst case, in the org's month and in its pool's.
    const over = budgetRefusal(
      ent,
      { runs: 0, spentUsd: spent + running * perFit },
      poolSpent === null ? null : { runs: 0, spentUsd: poolSpent + poolRunning * perFit },
      { runs: 0, usd: perFit, kind: 'action' },
    );
    if (over) return null;
    const job = await tx.buildJob.create({
      data: {
        websiteId: request.websiteId,
        stage: 'EDITOR',
        status: 'IN_PROGRESS',
        startedAt: new Date(),
        input: { kind: 'addition', additionId: requestId, submittedAt: request.submittedAt?.toISOString() ?? null, actorUserId: request.requestedById },
      },
      select: { id: true },
    });
    const claimed = await tx.additionRequest.updateMany({ where: { id: requestId, status: 'FITTING', buildJobId: request.buildJobId }, data: { buildJobId: job.id } });
    if (claimed.count !== 1) {
      await tx.buildJob.update({ where: { id: job.id }, data: { status: 'FAILED', completedAt: new Date(), error: 'The request moved on before its fit started' } });
      return { moved: true as const };
    }
    return { jobId: job.id };
    // Room to wait for another of this org's fits holding the admission lock.
  }, { maxWait: 10_000, timeout: 15_000 });
  if (!admitted) {
    await failRequest(requestId, { status: 'FITTING' }, 'llm_budget_exceeded', `Your organization has used its model budget for the month, so the preview was not prepared. It can be tried again next month.`);
    return { ok: false, reason: 'budget' };
  }
  // The fit's job joins the admin's jobs list (a moved-on request's job, already failed, too).
  await publishSoon(topics.admin.jobs);
  if ('moved' in admitted) return { ok: false, reason: 'moved on' };
  return { ok: true, jobId: admitted.jobId };
}

/** The campaign facts the build read from the brief, else what the live site states. */
async function campaignFacts(websiteId: string, site: Obj): Promise<CampaignFacts> {
  const builder = await prisma.buildJob.findFirst({ where: { websiteId, stage: 'BUILDER', status: 'COMPLETED' }, orderBy: { completedAt: 'desc' }, select: { output: true } });
  const facts = obj(obj(builder?.output).ingest).facts as CampaignFacts | undefined;
  if (facts && typeof facts === 'object' && Array.isArray(facts.issues)) return facts;
  const fact = (v: unknown) => (str(v) ? { value: str(v)!, source: 'form', quote: '' } : null);
  return { candidateName: fact(site.candidateName), office: fact(site.office), district: fact(site.jurisdiction), electionDate: fact(site.electionDate), issues: [] } as unknown as CampaignFacts;
}

/** The fit, run as its job; the admin's jobs list hears each change of the job's state. */
export async function runFit(requestId: string, jobId: string): Promise<AdditionFitResult> {
  try {
    return await fitJob(requestId, jobId);
  } finally {
    await publishSoon(topics.admin.jobs);
  }
}

async function fitJob(requestId: string, jobId: string): Promise<AdditionFitResult> {
  const job = await prisma.buildJob.findUnique({ where: { id: jobId }, select: { status: true, output: true } });
  const saved = obj(job?.output).fit as AdditionFitResult | undefined;
  if ((job?.status === 'COMPLETED' || job?.status === 'FAILED') && saved?.kind) return saved;
  // Withdrawn (or otherwise stopped) before the model was called: call nothing.
  if (!job || job.status !== 'IN_PROGRESS') return { kind: 'failed', error: 'The fit job was stopped', summary: FAILED_SUMMARY, logIds: [] };

  const request = await prisma.additionRequest.findFirst({ where: { id: requestId, status: 'FITTING', buildJobId: jobId } });
  if (!request) {
    await prisma.buildJob.updateMany({ where: { id: jobId, status: 'IN_PROGRESS' }, data: { status: 'CANCELLED', completedAt: new Date(), error: 'The request moved on' } });
    return { kind: 'failed', error: 'The request moved on', summary: FAILED_SUMMARY, logIds: [] };
  }
  // A retried step whose model calls already began (the last attempt crashed or
  // timed out mid-fit) stops here rather than paying for them twice.
  if (obj(job.output).fitStarted) {
    const result: AdditionFitResult = { kind: 'failed', error: 'The fit was interrupted and is not retried automatically', summary: FAILED_SUMMARY, logIds: [] };
    await prisma.buildJob.updateMany({ where: { id: jobId, status: 'IN_PROGRESS' }, data: { status: 'FAILED', completedAt: new Date(), output: { fit: result } as Prisma.InputJsonValue, error: result.error } });
    return result;
  }
  await prisma.buildJob.updateMany({ where: { id: jobId, status: 'IN_PROGRESS' }, data: { output: { fitStarted: new Date().toISOString() } } });
  const website = await prisma.website.findUnique({
    where: { id: request.websiteId },
    select: { campaignInfo: true, liveRelease: { select: { spec: true } } },
  });
  const finish = async (status: 'COMPLETED' | 'FAILED', output: Obj, error?: string) =>
    // Only a job still running: a withdraw that cancelled it keeps its CANCELLED.
    prisma.buildJob.updateMany({ where: { id: jobId, status: 'IN_PROGRESS' }, data: { status, completedAt: new Date(), output: output as Prisma.InputJsonValue, ...(error ? { error: error.slice(0, 2000) } : {}) } });

  if (!website?.liveRelease) {
    const result: AdditionFitResult = { kind: 'failed', error: 'The site has no live release', summary: 'Additions are made to the live site, and this site is not live. Publish it first.', logIds: [] };
    await finish('FAILED', { fit: result }, result.error);
    return result;
  }
  const spec = upgradeStoredSpec(website.liveRelease.spec) as Obj & { pages: Array<{ slug: string; title: string; sections: Array<{ type: string; variant: string }> }> };
  const site = obj(spec.site);
  // ADD-18: a new page is fitted as a page that will hold only its header (a hero) above the section.
  const asked = (request.newPage ?? null) as NewPage | null;
  const taken = spec.pages.some((p) => p.slug === request.pageSlug);
  // Either way the page could not be placed (placeNewPage): no model call is paid for first.
  const noRoom = spec.pages.length >= ADDITION_LIMITS.pagesPerSite;
  const page = asked
    ? taken || noRoom
      ? undefined
      : { slug: request.pageSlug, title: asked.title, sections: [{ type: 'hero', variant: 'statement' }] }
    : spec.pages.find((p) => p.slug === request.pageSlug);
  const assets = await prisma.siteAsset.findMany({
    where: { id: { in: request.assetIds }, websiteId: request.websiteId },
    select: { id: true, kind: true, alt: true, width: true, height: true },
  });
  // In the requester's order; a photo deleted since is simply not there.
  const photos: PlanAsset[] = request.assetIds.flatMap((id) => assets.filter((a) => a.id === id).map((a) => ({ ...a, alt: a.alt ?? '' }) as PlanAsset));
  const facts = await campaignFacts(request.websiteId, site);
  const siteFacts: SiteFacts = {
    name: str(site.name) ?? 'The campaign',
    candidateName: facts.candidateName?.value ?? str(site.candidateName),
    office: facts.office?.value ?? str(site.office),
    district: facts.district?.value ?? str(site.jurisdiction),
    electionDate: facts.electionDate?.value ?? str(site.electionDate),
    contactEmail: str(site.contactEmail),
    volunteerHref: null,
  };

  // ADD-13: only what this organization may use; once staff linked a component built for the
  // request (ADD-12), only that one.
  const linked = request.componentKey;
  const may = await componentAccess(request.organizationId, { allow: linked });
  const offered = (key: string) => may(key) && (!linked || key === linked || key.split('.')[0] === linked);

  try {
    const result = page
      ? await fitAddition(
          { buildJobId: jobId, organizationId: request.organizationId },
          {
            request: { title: request.title, prompt: request.prompt, texts: (request.providedText as unknown as TextBlock[]) ?? [] },
            photos,
            page: { slug: page.slug, title: page.title, sections: page.sections.map((s) => ({ type: s.type, variant: s.variant })) },
            catalogue: additionCatalogue({ photos, electionDate: !!siteFacts.electionDate, available: offered, extra: linked ? [linked] : [] }),
            facts,
            site: siteFacts,
            factsText: factsText(facts),
            description: str(obj(website.campaignInfo).description),
          },
        )
      : asked
        ? ((taken
            ? { kind: 'failed', error: 'The new page\'s address is taken', summary: `The live site has a page at /${request.pageSlug} now. Withdraw this request and ask again with another address.`, logIds: [] }
            : { kind: 'failed', error: 'The site has no room for another page', summary: `The live site has ${ADDITION_LIMITS.pagesPerSite} pages now, the most a site can. Withdraw this request and ask to add it to a page the site has.`, logIds: [] }) as AdditionFitResult)
        : ({ kind: 'failed', error: 'The page is no longer on the live site', summary: 'The page this was asked for is no longer on the live site. Withdraw this request and ask again.', logIds: [] } as AdditionFitResult);
    await finish(result.kind === 'failed' ? 'FAILED' : 'COMPLETED', { fit: result, version: 1 }, result.kind === 'failed' ? result.error : undefined);
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error('Site addition fit failed', 'provisioning', error, { requestId, jobId });
    const result: AdditionFitResult = { kind: 'failed', error: message, summary: FAILED_SUMMARY, logIds: [] };
    await finish('FAILED', { fit: result }, message).catch(() => undefined);
    return result;
  } finally {
    // PUSH-12: the fit's model calls count toward the organization's month (its usage screens).
    if (page) await publishSoon(topics.org(request.organizationId).usage);
  }
}

export type SettleOutcome = 'PREVIEW_READY' | 'AWAITING_SIGNOFF' | 'NEEDS_COMPONENT' | 'FIT_FAILED' | 'gone';

export async function settleFit(requestId: string, jobId: string, fit: AdditionFitResult, deps: Partial<AssembleDeps> = {}): Promise<SettleOutcome> {
  const mine = { status: 'FITTING' as const, buildJobId: jobId };
  if (fit.kind === 'section') {
    const out = await assembleAddition(requestId, jobId, fit, deps);
    // Its failed attempt is counted in assembleAddition's own write, before it publishes.
    if (out.status === 'FIT_FAILED') await tellStaff(requestId, 'fit_failed');
    return out.status;
  }
  if (fit.kind === 'component') {
    const moved = await prisma.additionRequest.updateMany({ where: { id: requestId, ...mine }, data: { status: 'NEEDS_COMPONENT', fit: storedFit(fit) } });
    if (moved.count !== 1) return 'gone';
    await additionChanged(requestId);
    // The platform staff who may build components (ADD-15).
    await tellStaff(requestId, 'needs_component');
    return 'NEEDS_COMPONENT';
  }
  const moved = await prisma.additionRequest.updateMany({ where: { id: requestId, ...mine }, data: { status: 'FIT_FAILED', fitAttempts: { increment: 1 }, fit: storedFit(fit) } });
  if (moved.count !== 1) return 'gone';
  await additionChanged(requestId);
  // Not for a budget refusal: that is the tenant's to know, and nothing staff can do.
  if ((fit as { error?: string }).error !== 'llm_budget_exceeded') await tellStaff(requestId, 'fit_failed');
  return 'FIT_FAILED';
}
