/**
 * PW-207: the site the audit checks, built exactly as a release would be
 * (assembleSpecInput, then parseSiteSpec) from the generated draft, or from
 * the current draft when the run generated nothing, with the site's own
 * chrome, disclaimer settings and public integration data.
 *
 * Unlike checkGeneratedDraft, a missing "Paid for by" line is not papered
 * over for the audit's result: a stand-in is used only so the rest of the
 * site can still be checked, and the disclaimer rule reports what is missing.
 */
import { prisma } from '@campaignsites/database';
import { parseSiteSpec, type SiteSpec, type SpecIssue } from '@campaignsites/site-spec';
import { generatedPageRows, withGeneratedChrome, type GeneratedDraftIn } from './generation-source';
import { loadPublicIntegrationData } from './public-integrations';
import { resolveSiteDesignLock } from './site-design-lock';
import { assembleSpecInput, type AssemblyInput } from './site-release';

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});

export interface AuditSource {
  /** The site to audit, or null when it does not validate (`issues` says why). */
  spec: SiteSpec | null;
  issues: SpecIssue[];
  /** The draft before generation, for the staff-only check; null when nothing was generated or it does not validate. */
  before: SiteSpec | null;
  /** Per page slug, the generated section key of each section (null for kept ones). */
  origins: Record<string, Array<string | null>>;
}

const STAND_IN = 'Paid for by the campaign';

function parse(input: Obj): { spec: SiteSpec | null; issues: SpecIssue[] } {
  const chrome = obj(input.chrome);
  const footer = obj(chrome.footer);
  const filled = footer.paidForBy ? input : { ...input, chrome: { ...chrome, footer: { ...footer, paidForBy: STAND_IN } } };
  const parsed = parseSiteSpec(filled);
  if (!parsed.ok) return { spec: null, issues: parsed.issues };
  // The stand-in only let the rest be checked: the audited spec carries what the settings hold.
  const spec = footer.paidForBy ? parsed.spec : { ...parsed.spec, chrome: { ...parsed.spec.chrome, footer: { ...parsed.spec.chrome.footer, paidForBy: '' } } };
  return { spec, issues: [] };
}

export async function loadAuditSource(
  websiteId: string,
  generated: GeneratedDraftIn | null,
): Promise<AuditSource | null> {
  const site = await prisma.website.findUnique({
    where: { id: websiteId },
    select: {
      name: true,
      electionDate: true,
      siteDraft: true,
      organizationId: true,
      organization: { select: { partyAffiliation: true } },
      pages: { select: { path: true, title: true, content: true, seo: true } },
    },
  });
  if (!site) return null;
  const [lock, publicIntegrations] = await Promise.all([resolveSiteDesignLock(site.organizationId), loadPublicIntegrationData(websiteId)]);
  const base: Omit<AssemblyInput, 'pages' | 'website'> = { org: site.organization, lock, publicIntegrations };
  const current = { name: site.name, electionDate: site.electionDate, siteDraft: site.siteDraft };

  if (!generated) {
    const { spec, issues } = parse(assembleSpecInput({ ...base, website: current, pages: site.pages }));
    return { spec, issues, before: null, origins: {} };
  }
  const { spec, issues } = parse(
    assembleSpecInput({
      ...base,
      website: {
        ...current,
        siteDraft: { ...obj(site.siteDraft), site: generated.site, theme: generated.theme, chrome: withGeneratedChrome(obj(site.siteDraft).chrome, generated.chrome) },
      },
      pages: generatedPageRows(generated),
    }),
  );
  const before = parse(assembleSpecInput({ ...base, website: current, pages: site.pages })).spec;
  const origins = Object.fromEntries(generated.pages.map((p) => [p.slug, p.origins ?? []]));
  return { spec, issues, before, origins };
}
