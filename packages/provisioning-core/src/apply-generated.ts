/**
 * PW-208: writes a generated draft (PW-206) to the site: the site facts and
 * theme into Website.siteDraft (chrome, integrations and compliance are kept),
 * and one Page row per generated page. A page the plan left out is deleted
 * only while it holds nothing but template text, so nothing staff wrote is
 * ever lost. The hero alternatives are kept in campaignInfo for the
 * campaign to pick from.
 */
import { Prisma, prisma } from '@campaignsites/database';
import { hasPlaceholders } from '@campaignsites/site-spec';
import { generatedPageRows, withGeneratedChrome, type GeneratedDraftIn } from './generation-source';

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const json = (v: unknown) => v as Prisma.InputJsonValue;

export interface HeroOptionIn {
  eyebrow?: string;
  headline: string;
  emphasis?: string;
  subhead?: string;
}

export interface AppliedDraft {
  written: string[];
  removed: string[];
}

/** PW-237: one whole look the campaign may pick (ai-pipeline's LookOption). */
export interface LookOptionIn {
  label: string;
  direction: string;
  brand: string;
  accent: string;
  ink?: string;
  palette: string | null;
  imageTreatment: string;
  header: string;
  /** PW-241: the band edges and texture that go with the option's direction. */
  edge?: string;
  texture?: string;
}

export async function applyGeneratedDraft(
  websiteId: string,
  generated: GeneratedDraftIn & { heroOptions?: HeroOptionIn[] | null; lookOptions?: LookOptionIn[] | null },
  meta: { runId: string },
): Promise<AppliedDraft> {
  return prisma.$transaction(async (tx) => {
    const site = await tx.website.findUnique({
      where: { id: websiteId },
      select: { siteDraft: true, campaignInfo: true, pages: { select: { id: true, path: true, content: true } } },
    });
    if (!site) throw new Error('The website no longer exists');

    const draft = obj(site.siteDraft);
    const info = obj(site.campaignInfo);
    await tx.website.update({
      where: { id: websiteId },
      data: {
        siteDraft: json({ ...draft, site: generated.site, theme: generated.theme, chrome: withGeneratedChrome(draft.chrome, generated.chrome) }),
        campaignInfo: json({
          ...info,
          heroOptions: generated.heroOptions?.length ? { runId: meta.runId, options: generated.heroOptions } : null,
          // PW-237: the looks to pick from, the one in place first.
          lookOptions: (generated.lookOptions?.length ?? 0) > 1 ? { runId: meta.runId, options: generated.lookOptions } : null,
        }),
      },
    });

    const rows = generatedPageRows(generated);
    for (const row of rows) {
      await tx.page.upsert({
        where: { websiteId_path: { websiteId, path: row.path } },
        create: { websiteId, path: row.path, title: row.title, content: json(row.content), seo: json(row.seo) },
        update: { title: row.title, content: json(row.content), seo: json(row.seo) },
      });
    }

    const kept = new Set(rows.map((r) => r.path));
    const removable = site.pages.filter((p) => !kept.has(p.path) && hasPlaceholders(obj(p.content).sections ?? []) && !hasRealSection(p.content));
    if (removable.length) await tx.page.deleteMany({ where: { id: { in: removable.map((p) => p.id) } } });
    return { written: rows.map((r) => r.path), removed: removable.map((p) => p.path) };
  });
}

/** Whether any section of a page holds no template text: staff wrote it. */
function hasRealSection(content: unknown): boolean {
  const sections = obj(content).sections;
  return Array.isArray(sections) && sections.some((s) => !hasPlaceholders(s));
}
