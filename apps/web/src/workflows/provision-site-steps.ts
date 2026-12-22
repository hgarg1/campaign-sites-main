/**
 * PW-203: the steps of the provisioning run. Each one is a "use step"
 * function: it runs with full Node.js access, its result is persisted, and it
 * is retried on an ordinary error (a FatalError ends the run). Every step is
 * safe to run twice.
 */
import type { BuildStage, Prisma } from '@prisma/client';
import { FatalError, getStepMetadata } from 'workflow';
import { prisma } from '@/lib/database';
import { goLiveAfterJob } from '@/lib/go-live-policy';
import { notifyRunOutcome } from '@/lib/build-notifications';
import {
  applyGeneratedDraft,
  checkGeneratedDraft,
  createRelease,
  loadGenerationSource,
  loadAuditSource,
  loadIngestSource,
  verifyRelease,
  type GeneratedDraftIn,
  type HeroOptionIn,
  type GenerationSource,
} from '@campaignsites/provisioning-core';
import { servedPreviewFetcher } from '@/lib/served-preview';
import { logoColors } from '@/lib/logo-colors';
import {
  artDirect,
  artDirectionInputHash,
  assembleGenerated,
  critiqueDesign,
  auditRules,
  describeFinding,
  reviewProse,
  sectionProse,
  summarizeAudit,
  volunteerDestination,
  type AuditFinding,
  factsText,
  factPages,
  ingestBrief,
  ingestInputHash,
  planFactsFrom,
  recentLookOf,
  writeSection,
  type ArtPlan,
  type CampaignFacts,
  type DraftPageIn,
  type FactPages,
  type PlanInput,
  type RecentLook,
  type SiteFacts,
  type StatedColors,
  type WriteResult,
} from '@campaignsites/ai-pipeline';
import { getProvisioningLimits } from '@/lib/provisioning-limits';
import { expireApproval, publishWhenApproved, remindApprovers, requestApproval } from '@/lib/release-approvals';
import { publishWebsite, unavailableComponents } from '@campaignsites/provisioning-core';
import { publishRefusal } from '@/lib/billing/gates';
import type { ApprovalDecision, AuditOutcome } from './provision-site-shared';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';
import { buildTopics, publishesSettled } from '@/lib/live-tracked';

export { sectionsToWrite } from './provision-site-shared';

export const STAGES: BuildStage[] = ['BUILDER', 'AUDITOR_1', 'CICD_BUILDER', 'AUDITOR_2', 'DEPLOYMENT'];

export interface ProvisionInput {
  websiteId: string;
  organizationId: string;
  /** The `pending:…` value admission put in Website.activeRunId before the run had an id. */
  reservation: string;
  /** One BuildJob row per stage, created PENDING by admission. */
  jobIds: Record<BuildStage, string>;
  /** Who asked for the run; recorded as the release's creator and publisher. */
  actorUserId: string;
  /** Whether the actor may publish. Without it the release is built and held. */
  canPublish: boolean;
  /** `websiteId:specHash` of the draft at admission (or `websiteId:unbuilt`). */
  key: string;
  mode: 'initial' | 'rebuild';
}

export type RunOutcome =
  | { ok: true; releaseId: string; live: boolean; held?: string }
  | { ok: false; error: string };

function json(value: unknown): Prisma.InputJsonValue {
  return value as Prisma.InputJsonValue;
}

/** Swaps the reservation for the real run id (admission does the same; whichever lands first wins). */
export async function claimRun(input: ProvisionInput, runId: string): Promise<void> {
  'use step';
  await prisma.website.updateMany({
    where: { id: input.websiteId, activeRunId: input.reservation },
    data: { activeRunId: runId },
  });
  await prisma.buildJob.updateMany({
    where: { id: { in: Object.values(input.jobIds) } },
    data: { runId },
  });
}

/** The site a stage belongs to, for what it publishes (PUSH-7). */
export type RunSite = Pick<ProvisionInput, 'websiteId' | 'organizationId'>;

/**
 * PUSH-7: a stage moved: the build panel, the org's website list, and the
 * platform's websites and jobs pages hear it. Awaited, as a step may have
 * nothing keeping its instance up once it returns (at most about 2.25 s).
 * A run started before stages carried their site looks it up.
 */
async function publishStage(jobId: string, site: RunSite | undefined, opts: { releases?: boolean } = {}): Promise<void> {
  let known: RunSite | null = site ?? null;
  if (!known) {
    try {
      const job = await prisma.buildJob.findUnique({ where: { id: jobId }, select: { websiteId: true, website: { select: { organizationId: true } } } });
      known = job ? { websiteId: job.websiteId, organizationId: job.website.organizationId } : null;
    } catch {
      return; // The poll catches the screens up.
    }
  }
  if (!known) return;
  await publishSoon(...buildTopics(known.websiteId, known.organizationId), ...(opts.releases ? [topics.site(known.websiteId).releases] : []));
}

export async function startStage(jobId: string, site?: RunSite): Promise<void> {
  'use step';
  const { count } = await prisma.buildJob.updateMany({
    where: { id: jobId, status: { in: ['PENDING', 'IN_PROGRESS'] } },
    data: { status: 'IN_PROGRESS', startedAt: new Date(), attempt: getStepMetadata().attempt },
  });
  if (count) await publishStage(jobId, site);
}

/** Only a running stage completes: a stage cancelled meanwhile (PW-210) stays CANCELLED. */
export async function completeStage(
  jobId: string,
  result: { output?: Record<string, unknown>; releaseId?: string } = {},
  site?: RunSite,
): Promise<void> {
  'use step';
  const { count } = await prisma.buildJob.updateMany({
    where: { id: jobId, status: 'IN_PROGRESS' },
    data: {
      status: 'COMPLETED',
      completedAt: new Date(),
      ...(result.output ? { output: json(result.output) } : {}),
      ...(result.releaseId ? { releaseId: result.releaseId } : {}),
    },
  });
  // A stage that names its release built, verified or published it: the release history too.
  if (count) await publishStage(jobId, site, { releases: Boolean(result.releaseId) });
}

/**
 * PW-210: a cancelled run has lost the site's slot. Steps with effects (a model
 * call, a release, publishing) check first, so a step already queued when the
 * cancel landed does nothing.
 */
async function assertStillActive(input: ProvisionInput, runId: string): Promise<void> {
  const site = await prisma.website.findUnique({ where: { id: input.websiteId }, select: { activeRunId: true } });
  if (!site) throw new FatalError('The website no longer exists');
  if (site.activeRunId !== runId && site.activeRunId !== input.reservation) {
    throw new FatalError('The build was cancelled');
  }
}

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

/**
 * BUILDER, part 1 (PW-205): the campaign facts from the brief and the forms.
 * The result is written to the stage row before the step returns, so a retry
 * after that point makes no second model call. A result for the same inputs
 * (brief bytes, form facts, description, model, ingest version) from an
 * earlier run is reused, so a rebuild does not pay for it again. A brief that
 * cannot be read ends the run with a message for the user.
 */
/**
 * PUSH-7: a stage's own writes (its model calls' logs and cost, its stored output) reach the
 * site's build panel and the platform's job pages when the step ends, done or not.
 */
async function stageHeard(input: ProvisionInput): Promise<void> {
  await publishSoon(...buildTopics(input.websiteId, input.organizationId));
  await publishesSettled();
}

export async function ingestStage(input: ProvisionInput, runId: string): Promise<Record<string, unknown>> {
  'use step';
  try {
    const jobId = input.jobIds.BUILDER;
    const job = await prisma.buildJob.findUnique({ where: { id: jobId }, select: { output: true } });
    const done = obj(job?.output).ingest;
    if (done && typeof done === 'object') return done as Record<string, unknown>;
    await assertStillActive(input, runId);

    const loaded = await loadIngestSource(input.websiteId);
    if (!loaded.ok) throw new FatalError(loaded.message);
    const { briefRef, ...source } = loaded.source;
    const inputHash = await ingestInputHash(source);

    const previous = await prisma.buildJob.findFirst({
      where: {
        websiteId: input.websiteId,
        stage: 'BUILDER',
        status: 'COMPLETED',
        id: { not: jobId },
        output: { path: ['ingest', 'inputHash'], equals: inputHash },
      },
      orderBy: { completedAt: 'desc' },
      select: { id: true, output: true },
    });

    let ingest: Record<string, unknown>;
    const reused = obj(obj(previous?.output).ingest);
    if (previous && reused.inputHash === inputHash) {
      ingest = { ...reused, reusedFrom: previous.id };
    } else {
      const out = await ingestBrief({ buildJobId: jobId, organizationId: input.organizationId }, source);
      if (!out.ok) throw new FatalError(out.message);
      ingest = { ...out.result, inputHash, briefRef, reusedFrom: null };
    }
    await prisma.buildJob.update({ where: { id: jobId }, data: { output: json({ ingest }) } });
    return ingest;
  } finally {
    await stageHeard(input);
  }
}

/**
 * An earlier completed BUILDER row of this site whose `output[key].inputHash`
 * matches: its result can be reused without a model call.
 */
async function reusable(input: ProvisionInput, key: string, inputHash: string): Promise<Record<string, unknown> | null> {
  const jobId = input.jobIds.BUILDER;
  const previous = await prisma.buildJob.findFirst({
    where: {
      websiteId: input.websiteId,
      stage: 'BUILDER',
      status: 'COMPLETED',
      id: { not: jobId },
      output: { path: [key, 'inputHash'], equals: inputHash },
    },
    orderBy: { completedAt: 'desc' },
    select: { id: true, output: true },
  });
  const found = obj(obj(previous?.output)[key]);
  return previous && found.inputHash === inputHash ? { ...found, reusedFrom: previous.id } : null;
}

/**
 * PW-247: how the sites last built for other campaigns look (names only: a
 * direction, a hero, a showpiece, a palette id), so the art director can keep
 * this one from being their twin. One per site, newest first.
 */
async function recentLooks(websiteId: string, limit = 8): Promise<RecentLook[]> {
  const rows = await prisma.buildJob.findMany({
    where: { stage: 'BUILDER', status: 'COMPLETED', websiteId: { not: websiteId } },
    orderBy: { completedAt: 'desc' },
    take: 40,
    select: { websiteId: true, output: true },
  });
  const seen = new Set<string>();
  const looks: RecentLook[] = [];
  for (const row of rows) {
    if (seen.has(row.websiteId)) continue;
    const plan = obj(obj(row.output).artDirection).plan as ArtPlan | undefined;
    if (!plan?.direction || !Array.isArray(plan.pages)) continue;
    seen.add(row.websiteId);
    looks.push(recentLookOf(plan));
    if (looks.length >= limit) break;
  }
  return looks;
}

/** Adds one key to the BUILDER row's output, keeping what earlier parts of the stage wrote. */
async function saveBuilderPart(input: ProvisionInput, key: string, value: unknown): Promise<void> {
  const jobId = input.jobIds.BUILDER;
  const job = await prisma.buildJob.findUnique({ where: { id: jobId }, select: { output: true } });
  await prisma.buildJob.update({ where: { id: jobId }, data: { output: json({ ...obj(job?.output), [key]: value }) } });
}

/**
 * BUILDER, part 2 (PW-214): art direction. Picks the direction, the sections'
 * variants and order, and the photos for each, inside the composition rules.
 * Runs only while the draft still holds template text: a site staff have
 * finished is built as they wrote it. Saved and reused like the ingest.
 */
export async function artDirectionStage(input: ProvisionInput, runId: string, ingest: Record<string, unknown>): Promise<Record<string, unknown>> {
  'use step';
  try {
    const jobId = input.jobIds.BUILDER;
    const job = await prisma.buildJob.findUnique({ where: { id: jobId }, select: { output: true } });
    const done = obj(job?.output).artDirection;
    if (done && typeof done === 'object') return done as Record<string, unknown>;
    await assertStillActive(input, runId);

    const source = await loadGenerationSource(input.websiteId);
    if (!source) throw new FatalError('The website no longer exists');
    let artDirection: Record<string, unknown>;
    if (!source.needsGeneration) {
      artDirection = { skipped: 'Every section is written, so the site is built as it stands.' };
    } else {
      const facts = ingest.facts as CampaignFacts;
      // PW-234: colors the brief names, else the logo's, when the campaign has not picked its own and no lock holds them.
      const look = source.look;
      let stated: (StatedColors & { source: 'brief' | 'logo' }) | null = null;
      if (!look.colorsLocked && !look.ownColors) {
        const fromBrief = ingest.colors as StatedColors | null | undefined;
        if (fromBrief) stated = { ...fromBrief, source: 'brief' };
        else {
          const logo = await prisma.siteAsset.findFirst({
            where: { websiteId: input.websiteId, kind: 'logo' },
            orderBy: { createdAt: 'desc' },
            select: { data: true },
          });
          const fromLogo = logo ? await logoColors(logo.data) : null;
          if (fromLogo) stated = { ...fromLogo, source: 'logo' };
        }
      }
      // PW-249: the brief's endorsements, events and key dates make pages of their own, built by code.
      const built = briefPages(source, facts);
      const planInput: PlanInput & { factsText: string } = {
        seed: input.websiteId,
        look: { ...look, stated },
        pages: [
          ...source.pages.map((p) => ({ slug: p.slug, title: p.title, sections: p.sections as PlanInput['pages'][number]['sections'] })),
          ...built.pages.map((p) => ({ slug: p.slug, title: p.title, sections: p.sections })),
        ],
        facts: await planFactsFor(input.organizationId, facts),
        assets: source.assets,
        direction: source.direction,
        factsText: factsText(facts),
        recentLooks: await recentLooks(input.websiteId),
      };
      const inputHash = await artDirectionInputHash(planInput);
      const previous = await reusable(input, 'artDirection', inputHash);
      if (previous) artDirection = { ...previous, factPages: built };
      else {
        const ctx = { buildJobId: jobId, organizationId: input.organizationId };
        const r = await artDirect(ctx, planInput);
        // PW-236: a critic on another model family reviews the plan; a plan from the draft alone is not reviewed.
        if (r.fallback) artDirection = { ...r, critique: null, inputHash, reusedFrom: null };
        else {
          const c = await critiqueDesign(ctx, planInput, r.plan);
          artDirection = {
            ...r,
            plan: c.plan,
            critique: c.critique ? { score: c.critique.score, problems: c.critique.problems, applied: c.applied, refused: c.refused, model: c.model, logId: c.logId } : null,
            inputHash,
            reusedFrom: null,
          };
        }
        artDirection.factPages = built;
      }
    }
    await saveBuilderPart(input, 'artDirection', artDirection);
    return artDirection;
  } finally {
    await stageHeard(input);
  }
}

async function builderOutput(input: ProvisionInput): Promise<Record<string, unknown>> {
  const job = await prisma.buildJob.findUnique({ where: { id: input.jobIds.BUILDER }, select: { output: true } });
  return obj(job?.output);
}

const textOrNull = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() && !/^\[.*\]$/.test(v.trim()) ? v.trim() : null;

/** The site facts the copy uses: what the forms and the brief established, else what the draft holds. */
function siteFacts(source: GenerationSource, facts: CampaignFacts): SiteFacts {
  const site = obj(source.siteDraft.site);
  return {
    name: textOrNull(site.name) ?? 'The campaign',
    candidateName: facts.candidateName?.value ?? textOrNull(site.candidateName),
    office: facts.office?.value ?? textOrNull(site.office),
    district: facts.district?.value ?? textOrNull(site.jurisdiction),
    electionDate: facts.electionDate?.value ?? textOrNull(site.electionDate),
    contactEmail: textOrNull(site.contactEmail),
    volunteerHref: volunteerDestination(obj(source.siteDraft.integrations), source.pages),
  };
}

/**
 * PW-249: the pages the brief's lists make (endorsements, events, voting dates), for the
 * site as it stands. Built once, in art direction, and saved with the plan: assembly uses
 * the saved pages, so a day turning over between the steps cannot change them.
 */
function briefPages(source: GenerationSource, facts: CampaignFacts): FactPages {
  const site = siteFacts(source, facts);
  const slugs = new Set(source.pages.map((p) => `/${p.slug}`));
  const nav = obj(obj(obj(source.siteDraft).chrome).header).nav;
  const extraNav = Array.isArray(nav) ? nav.filter((n) => !slugs.has(String(obj(n).href))).length : 0;
  return factPages({
    facts: { ...facts, endorsements: facts.endorsements ?? [], events: facts.events ?? [], keyDates: facts.keyDates ?? [] },
    pages: source.pages,
    extraNav,
    who: site.candidateName ?? site.name,
    electionDate: site.electionDate,
    today: new Date().toISOString().slice(0, 10),
  });
}

/** The saved brief pages of this build, less any slug the site has taken since. */
function savedBriefPages(out: Record<string, unknown>, source: GenerationSource): { pages: DraftPageIn[]; footerLinks: FactPages['footerLinks']; notes: string[] } {
  const saved = obj(obj(out.artDirection).factPages) as Partial<FactPages>;
  const taken = new Set(source.pages.map((p) => p.slug));
  return {
    pages: (saved.pages ?? []).filter((p) => !taken.has(p.slug)),
    footerLinks: saved.footerLinks ?? [],
    notes: saved.notes ?? [],
  };
}

/** What a run has spent on models so far, across its stages. */
async function runSpend(runId: string): Promise<number> {
  const rows = await prisma.buildJob.findMany({ where: { runId }, select: { costUsd: true } });
  return rows.reduce((sum, r) => sum + Number(r.costUsd ?? 0), 0);
}

/**
 * BUILDER, part 3 (PW-206): writes one planned section. One step per section,
 * so a crash or retry costs one section, not the whole site. Stops the run
 * once it has spent its per-build model budget. `feedback` carries audit
 * findings (PW-207) for a section being rewritten.
 */
export async function writeSectionStep(
  input: ProvisionInput,
  runId: string,
  key: string,
  feedback: string[] = [],
): Promise<WriteResult> {
  'use step';
  try {
    await assertStillActive(input, runId);
    const [limits, spent] = await Promise.all([getProvisioningLimits(), runSpend(runId)]);
    if (spent >= limits.buildBudgetUsd) {
      throw new FatalError(
        `This build reached its $${limits.buildBudgetUsd.toFixed(2)} model budget ($${spent.toFixed(2)} spent) before the site was written. Try again, or ask an administrator to raise the per-build budget.`,
      );
    }

    const out = await builderOutput(input);
    const plan = obj(out.artDirection).plan as ArtPlan | undefined;
    const ingest = obj(out.ingest);
    const source = await loadGenerationSource(input.websiteId);
    if (!plan || !source) throw new FatalError('The plan for this build is missing');
    const [slug, index] = key.split('#');
    const page = plan.pages.find((p) => (p.slug || 'home') === slug);
    const planned = page?.sections[Number(index)];
    if (!page || !planned) throw new FatalError(`The plan has no section ${key}`);
    const draft = source.pages.find((p) => p.slug === page.slug);

    const site = await prisma.website.findUnique({ where: { id: input.websiteId }, select: { campaignInfo: true } });
    return writeSection(
      { buildJobId: input.jobIds.BUILDER, organizationId: input.organizationId },
      {
        page: { slug: page.slug, title: page.title },
        section: planned,
        original: planned.from !== null ? (draft?.sections[planned.from] ?? null) : null,
        facts: ingest.facts as CampaignFacts,
        site: siteFacts(source, ingest.facts as CampaignFacts),
        description: textOrNull(obj(site?.campaignInfo).description),
        assets: source.assets,
        feedback,
        // SEO-2: the first written section on each page also writes the page's description.
        describesPage: page.sections.findIndex((s) => s.mode !== 'keep') === Number(index),
      },
    );
  } finally {
    await stageHeard(input);
  }
}

/**
 * BUILDER, part 4 (PW-206): puts the written sections together and checks the
 * result exactly as a release would be built. A written section the check
 * still rejects is left out once and the draft checked again; a draft that
 * still fails ends the run with the reasons. Saved on the BUILDER row as
 * `output.generation`.
 */
export async function assembleGenerationStep(
  input: ProvisionInput,
  runId: string,
  written: Record<string, WriteResult>,
): Promise<Record<string, unknown>> {
  'use step';
  try {
    await assertStillActive(input, runId);
    const out = await builderOutput(input);
    const plan = obj(out.artDirection).plan as ArtPlan;
    const facts = obj(out.ingest).facts as CampaignFacts;
    const source = await loadGenerationSource(input.websiteId);
    if (!source) throw new FatalError('The website no longer exists');
    const brief = savedBriefPages(out, source);
    const draftPages = [...source.pages, ...brief.pages];

    let current = { ...written };
    let assembled = assembleGenerated({ plan, pages: draftPages, written: current, siteDraft: source.siteDraft, site: siteFacts(source, facts), footerLinks: brief.footerLinks });
    if (!assembled.ok) throw new FatalError(assembled.error);
    let check = await checkGeneratedDraft(input.websiteId, assembled.draft);

    if (!check.ok) {
      // Leave out the written sections the check names, then check again.
      const pages = [...assembled.draft.pages].sort((a, b) => (a.slug === '' ? -1 : b.slug === '' ? 1 : a.slug.localeCompare(b.slug)));
      for (const issue of check.issues) {
        const m = /^pages\.(\d+)\.sections\.(\d+)|^pages\[(\d+)\]\.sections\[(\d+)\]/.exec(issue.path);
        if (!m) continue;
        const page = pages[Number(m[1] ?? m[3])];
        const section = page?.sections[Number(m[2] ?? m[4])];
        const key = Object.keys(current).find((k) => {
          const w = current[k];
          return w.ok && w.section === section;
        });
        if (key && !key.endsWith('#0')) current = { ...current, [key]: { ok: false, error: `${issue.path}: ${issue.message}`, attempts: 0, logIds: [], models: [] } };
      }
      assembled = assembleGenerated({ plan, pages: draftPages, written: current, siteDraft: source.siteDraft, site: siteFacts(source, facts), footerLinks: brief.footerLinks });
      if (!assembled.ok) throw new FatalError(assembled.error);
      check = await checkGeneratedDraft(input.websiteId, assembled.draft);
      if (!check.ok) {
        const reasons = check.issues.filter((i) => i.severity === 'error').slice(0, 5).map((i) => `${i.path}: ${i.message}`).join('; ');
        throw new FatalError(`The generated site does not validate. ${reasons}`);
      }
    }

    const generation = {
      draft: { ...assembled.draft, notes: [...brief.notes, ...assembled.draft.notes] },
      warnings: check.warnings,
      sections: Object.fromEntries(
        Object.entries(current).map(([k, w]) => [k, w.ok ? { ok: true, attempts: w.attempts, logIds: w.logIds } : { ok: false, error: w.error, attempts: w.attempts, logIds: w.logIds }]),
      ),
    };
    await saveBuilderPart(input, 'generation', generation);
    return generation;
  } finally {
    await stageHeard(input);
  }
}

/**
 * AUDITOR_1 (PW-207): audits the generated draft (or, when nothing was
 * generated, the draft as staff wrote it). The deterministic rules run first
 * and decide alone; then a model on another family reviews only the generated
 * prose against the facts. Each round's findings are saved on the AUDITOR_1
 * row as `output.rounds[n]`, rules and review apart, and a retried step
 * reuses them without a second call.
 */
export async function auditStep(input: ProvisionInput, runId: string, round: number): Promise<AuditOutcome> {
  'use step';
  try {
    const jobId = input.jobIds.AUDITOR_1;
    const job = await prisma.buildJob.findUnique({ where: { id: jobId }, select: { output: true } });
    const rounds = Array.isArray(obj(job?.output).rounds) ? (obj(job?.output).rounds as Array<Record<string, unknown>>) : [];
    let saved = rounds[round];
    if (!saved) {
      await assertStillActive(input, runId);
      const out = await builderOutput(input);
      const draft = obj(out.generation).draft as GeneratedDraftIn | undefined;
      const source = await loadAuditSource(input.websiteId, draft ?? null);
      if (!source) throw new FatalError('The website no longer exists');
      // PW-416: a test site needs no fundraising page; its renderer serves /donate (donations are off).
      const campaign = await prisma.website.findUnique({ where: { id: input.websiteId }, select: { testSite: true, campaignInfo: true } });
      // PW-225/PW-226: numbers and voting logistics in generated words must come from what the campaign gave:
      // the facts with their quotes, the description, and the site details the writer saw (district, election date).
      const ingestFacts = obj(out.ingest).facts as CampaignFacts | undefined;
      const siteDetails = Object.values(obj(source.spec?.site)).filter((v): v is string => typeof v === 'string');
      const rules = auditRules({
        spec: source.spec,
        schemaIssues: source.issues,
        before: source.before,
        origins: source.origins,
        testSite: campaign?.testSite === true,
        sources: [ingestFacts ? factsText(ingestFacts, { sources: true }) : null, textOrNull(obj(campaign?.campaignInfo).description), ...siteDetails],
      });

      // The review reads only generated words, and only when the rules leave something a rewrite could fix.
      let review: AuditFinding[] = [];
      let reviewNote: Record<string, unknown> = { skipped: 'Nothing was generated' };
      const generated = draft && source.spec ? reviewSections(source.spec, source.origins) : [];
      if (generated.length && !summarizeAudit(rules).blocking.length) {
        const [limits, spent] = await Promise.all([getProvisioningLimits(), runSpend(runId)]);
        if (spent >= limits.buildBudgetUsd) {
          throw new FatalError(
            `This build reached its $${limits.buildBudgetUsd.toFixed(2)} model budget ($${spent.toFixed(2)} spent) before the copy was reviewed. Try again, or ask an administrator to raise the per-build budget.`,
          );
        }
        const r = await reviewProse(
          { buildJobId: jobId, organizationId: input.organizationId },
          // PW-224: with the campaign's own words, so a plain restatement of them is not refused.
          { sections: generated, factsText: factsText(ingestFacts as CampaignFacts, { sources: true }), description: textOrNull(obj(campaign?.campaignInfo).description) },
        );
        review = r.findings;
        reviewNote = { model: r.model, logId: r.logId, dropped: r.dropped, sections: generated.length };
      } else if (generated.length) {
        reviewNote = { skipped: 'The rules found problems only a person can fix' };
      }
      saved = { round, rules, review, reviewNote, checkedAt: new Date().toISOString() };
      const next = [...rounds];
      next[round] = saved;
      await prisma.buildJob.update({ where: { id: jobId }, data: { output: json({ ...obj(job?.output), rounds: next }) } });
    }

    const summary = summarizeAudit([...(saved.rules as AuditFinding[]), ...(saved.review as AuditFinding[])]);
    return {
      ok: summary.ok,
      rewrite: summary.rewrite,
      blocking: summary.blocking.map(describeFinding),
      critical: summary.critical.map(describeFinding),
    };
  } finally {
    await stageHeard(input);
  }
}

/** The generated sections of a spec, with the words a visitor reads. */
function reviewSections(
  spec: { pages: Array<{ slug: string; title: string; sections: Array<{ type: string }> }> },
  origins: Record<string, Array<string | null>>,
) {
  return spec.pages.flatMap((p) =>
    p.sections.flatMap((s, i) => {
      const key = origins[p.slug]?.[i];
      return key ? [{ key, page: p.title, type: s.type, text: sectionProse(s) }] : [];
    }),
  );
}

/**
 * CICD_BUILDER: writes the generated draft to the site, when this run
 * generated one (PW-208), then builds and stores the release from the draft
 * (idempotent by spec hash). Writing the same draft twice leaves the same
 * site, so a retry is safe.
 */
export async function buildRelease(
  input: ProvisionInput,
  runId: string,
): Promise<{ releaseId: string; created: boolean; applied?: { written: string[]; removed: string[] } }> {
  'use step';
  await assertStillActive(input, runId);
  const generated = obj(obj(await builderOutput(input)).generation).draft as (GeneratedDraftIn & { heroOptions?: HeroOptionIn[] | null }) | undefined;
  const applied = generated ? await applyGeneratedDraft(input.websiteId, generated, { runId }) : undefined;
  // PUSH-12: the generated draft's pages are the site's pages list now (the stage's own publish is the build's).
  if (applied && (applied.written.length > 0 || applied.removed.length > 0)) await publishSoon(topics.site(input.websiteId).pages);
  const result = await createRelease(input.websiteId, input.actorUserId, { runId });
  if (!result.ok) {
    if (result.reason === 'not_found') throw new FatalError('The website no longer exists');
    const issues = result.issues
      .filter((i) => i.severity === 'error')
      .slice(0, 5)
      .map((i) => `${i.path}: ${i.message}`)
      .join('; ');
    throw new FatalError(`The site does not build yet. ${issues}`);
  }
  return { releaseId: result.release.id, created: result.created, ...(applied ? { applied } : {}) };
}

/**
 * AUDITOR_2 (PW-208): verifies the release before it may go live (renders,
 * disclaimer, accessibility, budgets; the served preview when reachable) and
 * records the result on it. A release that fails stays READY, cannot be
 * published, and the run ends with the reasons.
 */
export async function verifyReleaseStep(
  input: ProvisionInput,
  runId: string,
  releaseId: string,
): Promise<{ pages: number; skipped: string[] }> {
  'use step';
  await assertStillActive(input, runId);
  const result = await verifyRelease(releaseId, { fetchStatus: servedPreviewFetcher(releaseId) });
  if (!result.ok) {
    const more = result.failures.length > 5 ? ` (and ${result.failures.length - 5} more)` : '';
    throw new FatalError(`The site did not pass its checks before going live. ${result.failures.slice(0, 5).join('; ')}${more}`);
  }
  return { pages: result.pages.length, skipped: result.skipped };
}

export interface DeployResult {
  live: boolean;
  held?: string;
  /** PW-209: the run waits for an approver; resume the hook with this token. */
  approval?: { token: string; expiresAt: string; approvers: number };
}

/**
 * DEPLOYMENT: goes live through the go-live policy (D1), or holds the
 * release. When the policy holds only automatic publishing and the org has
 * approvers, it asks them (PW-209) and the run waits for a decision.
 */
export async function deployRelease(input: ProvisionInput, releaseId: string, runId: string): Promise<DeployResult> {
  'use step';
  try {
    await assertStillActive(input, runId);
    if (!input.canPublish) {
      return { live: false, held: 'Your role does not allow publishing. The release is ready for someone who can.' };
    }
    // A rebuild that changed nothing reuses the live release: it is already live, so nobody is asked to approve it.
    const current = await prisma.website.findUnique({ where: { id: input.websiteId }, select: { liveReleaseId: true } });
    if (current?.liveReleaseId === releaseId) return { live: true };
    const outcome = await goLiveAfterJob({ websiteId: input.websiteId, releaseId, actorUserId: input.actorUserId });
    if (outcome.live) return { live: true };
    if (outcome.held) {
      if (outcome.approvable) {
        const approval = await requestApproval({
          websiteId: input.websiteId,
          organizationId: input.organizationId,
          releaseId,
          runId,
          requestedBy: input.actorUserId,
        });
        if (approval) {
          // PUSH-7: the release now waits for an approver, which the release history shows.
          await publishSoon(topics.site(input.websiteId).releases, topics.site(input.websiteId).build);
          return { live: false, held: 'Waiting for an approver', approval };
        }
        return { live: false, held: `${outcome.reason}. Nobody in the organization may approve releases, so it waits for someone to publish it.` };
      }
      return { live: false, held: outcome.reason };
    }
    throw new FatalError(`Publishing failed: ${outcome.error.error}`);
  } finally {
    // Its notifications reach their bells before the step returns.
    await publishesSettled();
  }
}

/** PW-209: the 48-hour reminder to the approvers, once. */
export async function remindApproversStep(input: ProvisionInput, runId: string, releaseId: string): Promise<boolean> {
  'use step';
  try {
    return remindApprovers({ websiteId: input.websiteId, organizationId: input.organizationId, releaseId, runId, requestedBy: input.actorUserId });
  } finally {
    // Its notifications reach their bells before the step returns.
    await publishesSettled();
  }
}

/**
 * PW-209: acts on the approvers' decision, or on its absence after 7 days.
 * Approved: published when the org publishes approved releases on its own
 * (the default), otherwise marked approved and left READY. Rejected or
 * expired: the release becomes REJECTED. Either way the run ends cleanly.
 */
export async function settleApprovalStep(
  input: ProvisionInput,
  runId: string,
  releaseId: string,
  received: ApprovalDecision | null,
): Promise<DeployResult & { approval?: undefined; decision: 'approved' | 'rejected' | 'expired' }> {
  'use step';
  try {
    // A decision recorded just as the wait ran out still counts.
    const decision = received ?? (await expireApproval(releaseId, runId));
    if (!decision) {
      await prisma.siteRelease.updateMany({ where: { id: releaseId, status: 'READY' }, data: { status: 'REJECTED' } });
      return { live: false, held: 'Nobody approved the release within 7 days, so it was rejected. Build again to ask again.', decision: 'expired' };
    }
    if (decision.decision === 'reject') {
      await prisma.siteRelease.updateMany({ where: { id: releaseId, status: 'READY' }, data: { status: 'REJECTED' } });
      return { live: false, held: `An approver rejected the release${decision.note ? `: ${decision.note}` : '.'}`, decision: 'rejected' };
    }
    await prisma.siteRelease.updateMany({ where: { id: releaseId }, data: { approvedBy: decision.userId, approvedAt: new Date() } });
    if (!(await publishWhenApproved(input.organizationId))) {
      return { live: false, held: 'Approved. Publish it from the release history when you are ready.', decision: 'approved' };
    }
    await assertStillActive(input, runId);
    // B14: an approval never puts a Free organization's site live.
    const free = await publishRefusal(input.organizationId);
    if (free) return { live: false, held: `Approved. ${free.error}`, decision: 'approved' };
    const site = await prisma.website.findUnique({ where: { id: input.websiteId }, select: { id: true, slug: true, organizationId: true, liveReleaseId: true } });
    if (!site) throw new FatalError('The website no longer exists');
    const published = await publishWebsite(site, decision.userId, { releaseId, runId });
    if (!published.ok) throw new FatalError(`Publishing the approved release failed: ${published.error}`);
    return { live: true, decision: 'approved' };
  } finally {
    // Its notifications reach their bells before the step returns.
    await publishesSettled();
  }
}

/**
 * Always the last step. Closes the stage rows (the running one fails, later
 * ones are cancelled), frees the site's run slot and sets its status: a site
 * that is live stays PUBLISHED; otherwise DRAFT after success, FAILED after
 * failure. A run that is no longer the site's active run (it was cancelled)
 * leaves the site alone. Returns whether the run still owned the site.
 */
export async function finishRun(input: ProvisionInput, runId: string, outcome: RunOutcome): Promise<boolean> {
  'use step';
  const ids = Object.values(input.jobIds);
  let closed = 0;
  if (!outcome.ok) {
    const now = new Date();
    const failed = await prisma.buildJob.updateMany({
      where: { id: { in: ids }, status: 'IN_PROGRESS' },
      data: { status: 'FAILED', error: outcome.error, completedAt: now },
    });
    const cancelled = await prisma.buildJob.updateMany({
      where: { id: { in: ids }, status: 'PENDING' },
      data: { status: 'CANCELLED', completedAt: now },
    });
    closed = failed.count + cancelled.count;
  }

  const site = await prisma.website.findUnique({
    where: { id: input.websiteId },
    select: { liveReleaseId: true },
  });
  if (!site) return false;
  const status = site.liveReleaseId ? 'PUBLISHED' : outcome.ok ? 'DRAFT' : 'FAILED';
  const freed = await prisma.website.updateMany({
    where: { id: input.websiteId, activeRunId: { in: [runId, input.reservation] } },
    data: { activeRunId: null, status },
  });
  // PUSH-7: the run is over: its stages, the site's status and slot, its releases, and what it cost.
  if (closed || freed.count) {
    await publishSoon(
      ...buildTopics(input.websiteId, input.organizationId),
      topics.site(input.websiteId).releases,
      topics.org(input.organizationId).usage,
    );
  }
  return freed.count === 1;
}

/** PW-210: WEBSITE_PUBLISHED or WEBSITE_BUILD_FAILED, in-app and by email (once per run). */
export async function notifyOutcome(input: ProvisionInput, runId: string, outcome: RunOutcome): Promise<void> {
  'use step';
  try {
    await notifyRunOutcome({
      websiteId: input.websiteId,
      organizationId: input.organizationId,
      runId,
      actorUserId: input.actorUserId,
      outcome,
    });
  } finally {
    // Its notifications reach their bells before the step returns.
    await publishesSettled();
  }
}

/** ADD-13: the plan's facts, with the components scoped to other organizations left out (only when there are some, so a plan's reuse key is unchanged otherwise). */
async function planFactsFor(organizationId: string, facts: Parameters<typeof planFactsFrom>[0]): Promise<PlanInput['facts']> {
  const unavailable = await unavailableComponents(organizationId);
  return unavailable.length ? { ...planFactsFrom(facts), unavailable } : planFactsFrom(facts);
}
