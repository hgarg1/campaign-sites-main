/**
 * PW-213: provisioning pipeline scenarios.
 *
 * The run itself is tested end to end in `src/__pipeline__` (vitest, in CI),
 * against an in-memory database. These scenarios check, against PostgreSQL,
 * the guarantees that an in-memory database can only imitate:
 *
 * - the raw cost update the gateway runs (`COALESCE("costUsd", 0) + x`) adds
 *   every call when many land at once;
 * - a retried ingest step finds its saved result, and a rebuild finds an
 *   earlier run's through the JSON-path filter on `build_jobs.output`;
 * - racing `createRelease` calls leave one release, through the
 *   (websiteId, specHash) unique key and the P2002 path.
 *
 * Models are the scripted ones from ai-pipeline's fixtures, installed with
 * `stubGatewayModels`: no network, and every call still writes its LLMLog row.
 */
import Module from 'node:module';
import type { BuildStage, Prisma } from '@prisma/client';
import { prisma } from '@/lib/database';
import { callModel, clearModelConfigCache, stubGatewayModels } from '@campaignsites/ai-pipeline';
import { COST_PER_CALL, JORDAN_DESCRIPTION, scriptedModels } from '@campaignsites/ai-pipeline/test/fixtures/scripted-models';
import { createRelease } from '@campaignsites/provisioning-core';
import { instantiateTemplate, listTemplates } from '@campaignsites/site-components/src/templates';
import type { ProvisionInput } from '@/workflows/provision-site-steps';
import { scenario } from './harness';
import { buildWorld } from './world';

// The steps reach `@/lib/logger`, which imports 'server-only': Next's guard against client bundles,
// resolved by Next's build and not installed as a package. Outside Next it is an empty module.
const resolver = Module as unknown as { _resolveFilename: (request: string, ...rest: unknown[]) => string };
const resolve = resolver._resolveFilename;
resolver._resolveFilename = (request, ...rest) => (request === 'server-only' ? require.resolve('./server-only-stub') : resolve(request, ...rest));
const steps = () => import('@/workflows/provision-site-steps');

const G = 'Provisioning pipeline';
const COMPLIANCE = { jurisdiction: 'US-FED', authorization: 'candidate-committee', committeeName: 'Friends of Jordan Rivera' };

/** An org, its owner, and a site made from a template the way the creation route makes one. */
async function campaign() {
  const w = await buildWorld(prisma, { orgs: [{ key: 'campaign' }], users: [{ key: 'owner', memberships: ['campaign:OWNER'] }] });
  const template = listTemplates()[0];
  const spec = instantiateTemplate(template, { name: 'Jordan for Senate' });
  const site = await prisma.website.create({
    data: {
      name: 'Jordan for Senate',
      slug: `jordan-${w.org.campaign}`,
      organizationId: w.org.campaign,
      userId: w.user.owner,
      campaignInfo: { templateKey: template.key, description: JORDAN_DESCRIPTION },
      siteDraft: {
        site: spec.site,
        theme: spec.theme,
        chrome: spec.chrome,
        integrations: { ...spec.integrations, donateUrl: 'https://secure.actblue.com/donate/jordan' },
        compliance: COMPLIANCE,
      } as unknown as Prisma.InputJsonValue,
      pages: {
        create: spec.pages.map((p) => ({
          path: `/${p.slug}`,
          title: p.title,
          content: { sections: p.sections } as unknown as Prisma.InputJsonValue,
          seo: (p.description ? { description: p.description } : {}) as Prisma.InputJsonValue,
        })),
      },
    },
  });
  return { orgId: w.org.campaign, ownerId: w.user.owner, siteId: site.id };
}

/** The stage rows admission would create for a run, and the site's slot held by it. */
async function run(c: { orgId: string; ownerId: string; siteId: string }, runId: string): Promise<ProvisionInput> {
  const jobIds = {} as Record<BuildStage, string>;
  for (const stage of (await steps()).STAGES) {
    jobIds[stage] = (await prisma.buildJob.create({ data: { websiteId: c.siteId, stage, runId } })).id;
  }
  await prisma.website.update({ where: { id: c.siteId }, data: { activeRunId: runId } });
  return { websiteId: c.siteId, organizationId: c.orgId, reservation: `pending:${runId}`, jobIds, actorUserId: c.ownerId, canPublish: true, key: `${c.siteId}:unbuilt`, mode: 'initial' };
}

function withScriptedModels<T>(fn: () => Promise<T>): Promise<T> {
  clearModelConfigCache();
  stubGatewayModels(scriptedModels());
  return fn().finally(() => stubGatewayModels(null));
}

scenario(G, 'Model calls landing at once all add their cost to the stage', (ctx) =>
  withScriptedModels(async () => {
    const c = await campaign();
    const input = await run(c, 'run-cost');
    const calls = 24;
    await Promise.all(
      Array.from({ length: calls }, (_, i) =>
        callModel({ buildJobId: input.jobIds.BUILDER, organizationId: c.orgId, task: 'generate' }, { instructions: 'Write copy.', task: `Write line ${i}.` }),
      ),
    );
    const job = await prisma.buildJob.findUniqueOrThrow({ where: { id: input.jobIds.BUILDER } });
    ctx.eq('the stage cost is every call', job.costUsd?.toFixed(4), (calls * COST_PER_CALL).toFixed(4));
    ctx.eq('one LLMLog row per call', await prisma.lLMLog.count({ where: { buildJobId: input.jobIds.BUILDER } }), calls);
  }),
);

scenario(G, 'A retried ingest step makes one model call, and a rebuild reuses its result', (ctx) =>
  withScriptedModels(async () => {
    const { ingestStage } = await steps();
    const c = await campaign();
    const first = await run(c, 'run-a');
    const a = await ingestStage(first, 'run-a');
    // The step's result was saved before it returned: the retry reads it back.
    const retried = await ingestStage(first, 'run-a');
    ctx.eq('the retry returns the saved facts', retried.inputHash, a.inputHash);
    ctx.eq('one call for two attempts', await prisma.lLMLog.count({ where: { stage: 'ingest' } }), 1);
    ctx.check('the facts came from the description', (a.facts as { candidateName?: { value?: string } }).candidateName?.value === 'Jordan Rivera');

    await prisma.buildJob.update({ where: { id: first.jobIds.BUILDER }, data: { status: 'COMPLETED', completedAt: new Date() } });
    await prisma.website.update({ where: { id: c.siteId }, data: { activeRunId: null } });

    const second = await run(c, 'run-b');
    const b = await ingestStage(second, 'run-b');
    ctx.eq('the rebuild found the earlier result by its input hash', b.reusedFrom, first.jobIds.BUILDER);
    ctx.eq('and made no call', await prisma.lLMLog.count({ where: { stage: 'ingest' } }), 1);
  }),
);

scenario(G, 'Racing release builds leave one release', async (ctx) => {
  const c = await campaign();
  // A release is built from the draft as staff left it; fill the template's placeholders with any text.
  const pages = await prisma.page.findMany({ where: { websiteId: c.siteId } });
  for (const p of pages) {
    const fill = (v: unknown): unknown =>
      typeof v === 'string' ? v.replace(/\[[^\]]*\]/g, 'Jordan Rivera')
      : Array.isArray(v) ? v.map(fill)
      : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x)]))
      : v;
    const filled = fill(p.content) as Prisma.InputJsonValue;
    await prisma.page.update({ where: { id: p.id }, data: { content: filled } });
  }
  const results = await Promise.all(Array.from({ length: 6 }, () => createRelease(c.siteId, c.ownerId, { runId: 'run-race' })));
  const built = results.filter((r): r is Extract<typeof r, { ok: true }> => r.ok);
  if (built.length !== results.length) {
    const failed = results.find((r) => !r.ok);
    ctx.violation('every racing call should build', JSON.stringify(failed).slice(0, 800));
    return;
  }
  ctx.eq('all calls name the same release', new Set(built.map((r) => r.release.id)).size, 1);
  ctx.eq('exactly one call created it', built.filter((r) => r.created).length, 1);
  ctx.eq('one row', await prisma.siteRelease.count({ where: { websiteId: c.siteId } }), 1);
});
