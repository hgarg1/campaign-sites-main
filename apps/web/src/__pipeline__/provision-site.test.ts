/**
 * PW-213: the provisioning run end to end. The workflow, its steps,
 * provisioning-core and ai-pipeline run for real against the in-memory
 * database (harness/fake-database), under a stand-in Workflow runtime that
 * journals step results and can kill the process (harness/workflow). Models
 * are stubbed at the gateway wrapper (`stubGatewayModels`), so every call
 * still writes its LLMLog row and cost. Mocked: the policy engine, the org
 * status check, and notifications (in-app and email). No network: fetch
 * throws.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('workflow', async () => (await import('./harness/workflow')).workflowModule);
vi.mock('workflow/api', async () => (await import('./harness/workflow')).workflowApiModule);
vi.mock('@/workflows/provision-site-steps', async (importOriginal) =>
  (await import('./harness/workflow')).journalModule(await importOriginal<Record<string, unknown>>()),
);
vi.mock('server-only', () => ({}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock('@/lib/system-policy', () => ({ checkSystemPolicy: vi.fn(async () => ({ allowed: true })) }));
vi.mock('@/lib/org-policy', () => ({ checkOrgPolicy: vi.fn(async () => ({ allowed: true })) }));
vi.mock('@/app/api/tenant/auth-utils', () => ({ isOrgAccessible: vi.fn(async () => true), writeAuditLog: vi.fn() }));
vi.mock('@/lib/notifications', () => ({ createNotification: vi.fn(async () => undefined) }));
// BILL-5: an org on a plan our team arranged, in good standing.
vi.mock('@/lib/billing/entitlements', async (importOriginal) => {
  const { fakeEntitlements } = await import('../__tests__/billing/helpers');
  // BILL-7: the real guards (paid standing) over an arranged plan in good standing.
  return { ...(await importOriginal<typeof import('@/lib/billing/entitlements')>()), entitlements: vi.fn(async () => fakeEntitlements()) };
});
vi.mock('@/lib/email-service', () => ({ emailService: { send: vi.fn(async () => ({ ok: true })) } }));
vi.mock('@/lib/build-notifications', () => ({
  notifyRunOutcome: vi.fn(async () => undefined),
  ensureNotificationTemplate: vi.fn(async () => undefined),
  platformDomain: () => 'campaign-sites.test',
}));

import { findPlaceholders } from '@campaignsites/site-spec';
import { clearModelConfigCache, stubGatewayModels } from '@campaignsites/ai-pipeline';
import { COST_PER_CALL, REWRITTEN_HEADLINE, reviewedSections, scriptedModels, type Script } from '@campaignsites/ai-pipeline/test/fixtures/scripted-models';
import { resumeHook } from 'workflow/api';
import { admitRun } from '@/lib/build-admission';
import { cancelRun } from '@/lib/build-runs';
import { recordDecision } from '@/lib/release-approvals';
import { notifyRunOutcome } from '@/lib/build-notifications';
import { createNotification } from '@/lib/notifications';
import { checkOrgPolicy } from '@/lib/org-policy';
import { LIMITS_CONFIG_KEY } from '@/lib/provisioning-limits';
import { provisionSite } from '@/workflows/provision-site';
import type { ProvisionInput } from '@/workflows/provision-site-steps';
import { fakeDb } from './harness/fake-database';
import { ProcessCrash, runtime, type CrashPoint } from './harness/workflow';
import { callsByTask, jobsByStage, ORG, OWNER, seedCampaign, SITE } from './harness/campaign';

const RUN = 'wrun_1';
const fetchSpy = vi.fn(async () => {
  throw new Error('The pipeline tests have no network');
});

async function admitted(script: Script = {}): Promise<ProvisionInput> {
  stubGatewayModels(scriptedModels(script));
  const r = await admitRun({ websiteId: SITE, organizationId: ORG, actorUserId: OWNER, mode: 'initial', source: 'tenant' });
  if (!r.ok) throw new Error(`not admitted: ${JSON.stringify(r)}`);
  return runtime.started.at(-1)!.args[0] as ProvisionInput;
}

const site = () => fakeDb.get('website', SITE)!;
const releases = () => fakeDb.rows('siteRelease');
const builderOutput = () => jobsByStage(RUN).BUILDER.output as Record<string, any>;
const sectionCount = () => Object.keys(builderOutput().generation.sections).length;
const homeHero = (spec: any) => spec.pages.find((p: any) => p.slug === '').sections.find((s: any) => s.type === 'hero');

beforeEach(() => {
  fakeDb.reset();
  runtime.reset();
  clearModelConfigCache();
  vi.clearAllMocks();
  // clearAllMocks keeps implementations: put back the policy that allows everything.
  vi.mocked(checkOrgPolicy).mockImplementation(async () => ({ allowed: true }));
  vi.stubGlobal('fetch', fetchSpy);
  for (const k of ['RENDERER_ORIGIN', 'VERIFY_SERVED_PREVIEW', 'AI_GATEWAY_API_KEY']) delete process.env[k];
  seedCampaign();
});

afterEach(() => {
  stubGatewayModels(null);
  vi.unstubAllGlobals();
});

afterAll(() => stubGatewayModels(null));

describe('the provisioning run (PW-213)', () => {
  it('happy path: reads the description, plans, writes, audits, builds, verifies and goes live', async () => {
    const input = await admitted();
    const outcome = await provisionSite(input);

    expect(outcome).toMatchObject({ ok: true, live: true });
    const jobs = jobsByStage(RUN);
    expect(Object.values(jobs).map((j) => [j.stage, j.status])).toEqual([
      ['BUILDER', 'COMPLETED'],
      ['AUDITOR_1', 'COMPLETED'],
      ['CICD_BUILDER', 'COMPLETED'],
      ['AUDITOR_2', 'COMPLETED'],
      ['DEPLOYMENT', 'COMPLETED'],
    ]);

    // One LLMLog row per call: the facts, the plan, each section once, one review.
    const n = sectionCount();
    expect(n).toBeGreaterThan(3);
    expect(callsByTask()).toEqual({ ingest: 1, art_direction: 1, design_critic: 1, generate: n, audit: 1 });
    for (const row of fakeDb.rows('lLMLog')) {
      expect(row).toMatchObject({ organizationId: ORG, error: null, buildJobId: row.stage === 'audit' ? jobs.AUDITOR_1.id : jobs.BUILDER.id });
    }
    // Each call's cost lands on its stage, which is what the budgets read.
    expect(jobs.BUILDER.costUsd).toBeCloseTo((n + 3) * COST_PER_CALL, 6);
    expect(jobs.AUDITOR_1.costUsd).toBeCloseTo(COST_PER_CALL, 6);

    // The facts came from the description; the plan from the draft.
    expect(builderOutput().ingest.facts).toMatchObject({ candidateName: { value: 'Jordan Rivera', source: 'description' }, issues: expect.any(Array) });
    expect(builderOutput().artDirection).toMatchObject({ fallback: false, reusedFrom: null });

    // One release, verified and live, with no template text left.
    expect(releases()).toHaveLength(1);
    const [release] = releases();
    expect(release).toMatchObject({ status: 'LIVE', runId: RUN, verification: expect.objectContaining({ ok: true }) });
    expect(findPlaceholders(release.spec)).toEqual([]);
    expect(homeHero(release.spec).content.headline).toBe('A teacher for District 14');
    expect(release.spec.chrome.footer.paidForBy).toContain('Friends of Jordan Rivera');
    expect(site()).toMatchObject({ liveReleaseId: release.id, status: 'PUBLISHED', activeRunId: null });

    expect(notifyRunOutcome).toHaveBeenCalledTimes(1);
    expect(vi.mocked(notifyRunOutcome).mock.calls[0][0]).toMatchObject({ runId: RUN, outcome: { ok: true, live: true } });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  describe('the audit loop', () => {
    // The reviewer objects to the hero's headline, whichever one it reads.
    const objection = (prompt: string) => ({
      findings: [
        {
          section: reviewedSections(prompt).hero[0],
          severity: 'critical',
          category: 'unsupported_claim',
          quote: prompt.includes(REWRITTEN_HEADLINE) ? REWRITTEN_HEADLINE : 'A teacher for District 14',
          problem: 'The facts do not say Jordan teaches now.',
          fix: 'Lead with the candidate instead.',
        },
      ],
    });

    it('sends a critical review finding back to the writer, rewrites only that section, and audits again', async () => {
      const input = await admitted({ audit: (prompt, call) => (call === 0 ? objection(prompt) : { findings: [] }) });
      await expect(provisionSite(input)).resolves.toMatchObject({ ok: true, live: true });

      const rounds = jobsByStage(RUN).AUDITOR_1.output.rounds;
      expect(rounds).toHaveLength(2);
      expect(rounds[0].review).toEqual([expect.objectContaining({ source: 'review', severity: 'critical', section: 'home#0', path: 'content.headline' })]);
      expect(rounds[1].review).toEqual([]);
      // The hero was written twice; nothing else was.
      expect(callsByTask()).toEqual({ ingest: 1, art_direction: 1, design_critic: 1, generate: sectionCount() + 1, audit: 2 });
      const rewrite = fakeDb.rows('lLMLog').filter((r) => r.stage === 'generate').at(-1)!;
      expect(rewrite.prompt).toContain('The facts do not say Jordan teaches now.');
      expect(homeHero(releases()[0].spec).content.headline).toBe(REWRITTEN_HEADLINE);
    });

    it('gives up after two rewrites: the run fails with the findings and nothing is built', async () => {
      const input = await admitted({ audit: (prompt) => objection(prompt) });
      await expect(provisionSite(input)).rejects.toThrow(/after 2 rewrites|2 rewrites/);

      expect(callsByTask()).toMatchObject({ generate: sectionCount() + 2, audit: 3 });
      const jobs = jobsByStage(RUN);
      expect(jobs.AUDITOR_1).toMatchObject({ status: 'FAILED', error: expect.stringContaining('The facts do not say Jordan teaches now.') });
      expect([jobs.CICD_BUILDER.status, jobs.AUDITOR_2.status, jobs.DEPLOYMENT.status]).toEqual(['CANCELLED', 'CANCELLED', 'CANCELLED']);
      expect(releases()).toEqual([]);
      expect(site()).toMatchObject({ status: 'FAILED', activeRunId: null, liveReleaseId: null });
      expect(vi.mocked(notifyRunOutcome).mock.calls[0][0]).toMatchObject({ outcome: { ok: false } });
    });
  });

  it('budget stop: a run that has spent its per-build budget stops before writing, and says so', async () => {
    // The facts and the plan cost two calls; the budget is less than that.
    fakeDb.seed('systemConfig', { key: LIMITS_CONFIG_KEY, value: { buildBudgetUsd: 1.5 * COST_PER_CALL } });
    const input = await admitted();
    await expect(provisionSite(input)).rejects.toThrow(/reached its \$0\.01 model budget \(\$0\.03 spent\) before the site was written/);

    expect(callsByTask()).toEqual({ ingest: 1, art_direction: 1, design_critic: 1 });
    const jobs = jobsByStage(RUN);
    expect(jobs.BUILDER).toMatchObject({ status: 'FAILED', error: expect.stringContaining('model budget') });
    expect([jobs.AUDITOR_1.status, jobs.CICD_BUILDER.status, jobs.AUDITOR_2.status, jobs.DEPLOYMENT.status]).toEqual(['CANCELLED', 'CANCELLED', 'CANCELLED', 'CANCELLED']);
    expect(releases()).toEqual([]);
    expect(site()).toMatchObject({ status: 'FAILED', activeRunId: null });
  });

  it('cancellation: steps already queued when the cancel lands make no model call, build nothing, and leave the site alone', async () => {
    runtime.beforeStep = async (step, nth) => {
      if (step === 'writeSectionStep' && nth === 1) {
        await expect(cancelRun({ websiteId: SITE, organizationId: ORG, actorUserId: OWNER })).resolves.toEqual({ ok: true, runId: RUN });
      }
    };
    const input = await admitted();
    await expect(provisionSite(input)).rejects.toThrow('The build was cancelled');

    expect(runtime.cancelled).toEqual([RUN]);
    // The batch of sections was already queued: each one checked first, so no section was written.
    expect(runtime.executed.filter((s) => s === 'writeSectionStep').length).toBeGreaterThan(1);
    expect(callsByTask()).toEqual({ ingest: 1, art_direction: 1, design_critic: 1 });
    expect(Object.values(jobsByStage(RUN)).map((j) => j.status)).toEqual(['CANCELLED', 'CANCELLED', 'CANCELLED', 'CANCELLED', 'CANCELLED']);
    expect(releases()).toEqual([]);
    // The cancel set the site back to DRAFT; the run's last step did not mark it FAILED.
    expect(site()).toMatchObject({ status: 'DRAFT', activeRunId: null });
    expect(notifyRunOutcome).not.toHaveBeenCalled();
  });

  describe('the approval gate', () => {
    beforeEach(() => {
      // A parent org wants a person to sign off automatic publishing; the owner may approve.
      vi.mocked(checkOrgPolicy).mockImplementation(async (_org: string, _resource: string, action: string) =>
        action === 'auto_publish' ? { allowed: false, reason: 'websites.auto_publish needs sign-off' } : { allowed: true },
      );
    });

    it('timeout: reminds once after 48 hours, expires after 7 days, rejects the release and ends cleanly', async () => {
      runtime.sleep = 'instant';
      const input = await admitted();
      await expect(provisionSite(input)).resolves.toMatchObject({ ok: true, live: false, held: expect.stringContaining('within 7 days') });

      const [release] = releases();
      expect(release.status).toBe('REJECTED');
      expect(fakeDb.rows('releaseApproval')).toEqual([
        expect.objectContaining({ releaseId: release.id, runId: RUN, status: 'EXPIRED', remindedAt: expect.any(Date), decidedBy: null }),
      ]);
      expect(runtime.sleeps).toEqual([48 * 60 * 60 * 1000, expect.any(Date)]);
      const titles = vi.mocked(createNotification).mock.calls.map((c) => (c[0] as { title: string }).title);
      expect(titles).toHaveLength(2);
      expect(titles[1]).toContain('Reminder');
      expect(jobsByStage(RUN).DEPLOYMENT).toMatchObject({ status: 'COMPLETED', output: { live: false, approval: 'expired' } });
      expect(site()).toMatchObject({ status: 'DRAFT', activeRunId: null, liveReleaseId: null });
    });

    it('an approver deciding while the run waits resumes it, and the release goes live', async () => {
      const input = await admitted();
      const running = provisionSite(input);
      await vi.waitFor(() => expect(runtime.hooks.size).toBe(1), { timeout: 20_000 });
      const [release] = releases();

      const decided = await recordDecision({ organizationId: ORG, websiteId: SITE, releaseId: release.id, userId: OWNER, decision: 'approve', note: null });
      expect(decided).toMatchObject({ ok: true, status: 'APPROVED' });
      if (!decided.ok) throw new Error('unreachable');
      await resumeHook(decided.token, { decision: 'approve', userId: OWNER, note: null });

      await expect(running).resolves.toMatchObject({ ok: true, live: true });
      expect(fakeDb.get('siteRelease', release.id)).toMatchObject({ status: 'LIVE', approvedBy: OWNER, approvedAt: expect.any(Date) });
      expect(fakeDb.rows('releaseApproval')[0]).toMatchObject({ status: 'APPROVED', decidedBy: OWNER });
      expect(site()).toMatchObject({ status: 'PUBLISHED', liveReleaseId: release.id });
    });
  });

  describe('crash and resume', () => {
    async function crashThenResume(at: CrashPoint, script: Script = {}) {
      runtime.crashAt = at;
      const input = await admitted(script);
      await expect(provisionSite(input)).rejects.toBeInstanceOf(ProcessCrash);
      // The process died mid-run: the site is still the run's, and nothing was cleaned up.
      expect(site().activeRunId).toBe(RUN);
      expect(notifyRunOutcome).not.toHaveBeenCalled();
      await runtime.settle();
      runtime.resume();
      return provisionSite(input);
    }

    it.each<[string, CrashPoint]>([
      ['before a section is written', { step: 'writeSectionStep', nth: 2, when: 'before' }],
      ['after the facts were saved but before the step finished', { step: 'ingestStage', when: 'after' }],
      ['after the plan was saved but before the step finished', { step: 'artDirectionStage', when: 'after' }],
      ['after the draft was assembled', { step: 'assembleGenerationStep', when: 'after' }],
      ['after the audit was saved but before the step finished', { step: 'auditStep', when: 'after' }],
      ['after the release was created but before the step finished', { step: 'buildRelease', when: 'after' }],
      ['after the release was verified', { step: 'verifyReleaseStep', when: 'after' }],
      ['after the release went live but before the step finished', { step: 'deployRelease', when: 'after' }],
      ['between stages', { step: 'completeStage', nth: 3, when: 'after' }],
    ])('%s: the resumed run makes no duplicate LLMLog rows or releases', async (_label, at) => {
      await expect(crashThenResume(at)).resolves.toMatchObject({ ok: true, live: true });

      expect(callsByTask()).toEqual({ ingest: 1, art_direction: 1, design_critic: 1, generate: sectionCount(), audit: 1 });
      expect(releases()).toHaveLength(1);
      expect(releases()[0].status).toBe('LIVE');
      expect(Object.values(jobsByStage(RUN)).every((j) => j.status === 'COMPLETED')).toBe(true);
      expect(site()).toMatchObject({ status: 'PUBLISHED', activeRunId: null, liveReleaseId: releases()[0].id });
      expect(notifyRunOutcome).toHaveBeenCalledTimes(1);
    });

    it('a section cut off after its model call is written again: that one call is repeated, nothing else', async () => {
      await expect(crashThenResume({ step: 'writeSectionStep', nth: 2, when: 'after' })).resolves.toMatchObject({ ok: true, live: true });
      expect(callsByTask()).toEqual({ ingest: 1, art_direction: 1, design_critic: 1, generate: sectionCount() + 1, audit: 1 });
      expect(releases()).toHaveLength(1);
    });
  });
});

