/**
 * PW-213: the campaign the pipeline tests build. One org with an owner, and a
 * site created the way the website-creation route creates one: a template
 * instantiated into the draft and its pages, plus the staff's description.
 * No brief is uploaded, so nothing is read from file storage. The draft has
 * compliance settings (the "Paid for by" line) and a donate link, which a
 * release needs before it may go live.
 */
import { instantiateTemplate, listTemplates } from '@campaignsites/site-components/src/templates';
import { JORDAN_DESCRIPTION } from '@campaignsites/ai-pipeline/test/fixtures/scripted-models';
import { fakeDb } from './fake-database';

export const ORG = 'org_1';
export const OWNER = 'u_owner';
export const SITE = 'w1';
export const COMPLIANCE = { jurisdiction: 'US-FED', authorization: 'candidate-committee', committeeName: 'Friends of Jordan Rivera' };
export const DONATE_URL = 'https://secure.actblue.com/donate/jordan';

export function seedCampaign(templateKey = 'modern-campaign') {
  fakeDb.seed('user', { id: OWNER, email: 'owner@example.com', name: 'Avery Owner', notificationSettings: null });
  fakeDb.seed('organization', { id: ORG, name: 'Jordan for Senate', branding: {}, partyAffiliation: 'DEMOCRAT', ownStatus: 'ACTIVE', deletedAt: null, suspendedAt: null });
  fakeDb.seed('organizationMember', { organizationId: ORG, userId: OWNER, role: 'OWNER', customRoleId: null });

  const template = listTemplates().find((t) => t.key === templateKey);
  if (!template) throw new Error(`No template ${templateKey}`);
  const spec = instantiateTemplate(template, { name: 'Jordan for Senate' });
  fakeDb.seed('website', {
    id: SITE,
    name: 'Jordan for Senate',
    slug: 'jordan',
    domain: null,
    templateId: templateKey,
    organizationId: ORG,
    userId: OWNER,
    campaignInfo: { templateKey, description: JORDAN_DESCRIPTION },
    siteDraft: { site: spec.site, theme: spec.theme, chrome: spec.chrome, integrations: { ...spec.integrations, donateUrl: DONATE_URL }, compliance: COMPLIANCE },
  });
  for (const p of spec.pages) {
    fakeDb.seed('page', {
      websiteId: SITE,
      path: `/${p.slug}`,
      title: p.title,
      content: { sections: p.sections, ...(p.navLabel ? { navLabel: p.navLabel } : {}), ...(p.hideFromNav ? { hideFromNav: true } : {}) },
      seo: p.description ? { description: p.description } : {},
    });
  }
}

/** A stage row of the run, by stage. */
export function jobsByStage(runId: string): Record<string, Record<string, any>> {
  return Object.fromEntries(fakeDb.rows('buildJob').filter((j) => j.runId === runId).map((j) => [j.stage, j]));
}

/** LLMLog rows counted by task. */
export function callsByTask(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of fakeDb.rows('lLMLog')) out[r.stage] = (out[r.stage] ?? 0) + 1;
  return out;
}
