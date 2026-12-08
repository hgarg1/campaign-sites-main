/**
 * PW-208: the home hero's alternatives from the last generation (PW-206). The
 * first is on the page; the campaign may pick another, which replaces only
 * the hero's words (eyebrow, headline, subhead): its photo, buttons and
 * layout stay as they are.
 */
import { Prisma, prisma } from '@campaignsites/database';
import { checkVariantLimits, pageSection } from '@campaignsites/site-spec';
import type { HeroOptionIn } from './apply-generated';

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});

export interface HeroOptions {
  runId: string;
  options: HeroOptionIn[];
  /** The option now on the page, or null when the hero has been rewritten since. */
  chosen: number | null;
}

const same = (a: Obj, o: HeroOptionIn) =>
  a.headline === o.headline && (a.eyebrow ?? null) === (o.eyebrow ?? null) && (a.subhead ?? null) === (o.subhead ?? null);

function homeHero(content: unknown): { sections: Obj[]; index: number } | null {
  const sections = obj(content).sections;
  if (!Array.isArray(sections)) return null;
  const index = sections.findIndex((s) => obj(s).type === 'hero');
  return index < 0 ? null : { sections: sections as Obj[], index };
}

function storedOptions(campaignInfo: unknown): { runId: string; options: HeroOptionIn[] } | null {
  const stored = obj(obj(campaignInfo).heroOptions);
  const options = Array.isArray(stored.options) ? (stored.options as HeroOptionIn[]).filter((o) => typeof obj(o).headline === 'string') : [];
  return typeof stored.runId === 'string' && options.length > 1 ? { runId: stored.runId, options } : null;
}

export async function heroOptionsFor(websiteId: string): Promise<HeroOptions | null> {
  const site = await prisma.website.findUnique({
    where: { id: websiteId },
    select: { campaignInfo: true, pages: { where: { path: '/' }, select: { content: true } } },
  });
  const stored = storedOptions(site?.campaignInfo);
  if (!site || !stored) return null;
  const hero = homeHero(site.pages[0]?.content);
  const current = hero ? obj(hero.sections[hero.index].content) : {};
  const chosen = stored.options.findIndex((o) => same(current, o));
  return { ...stored, chosen: chosen < 0 ? null : chosen };
}

export type ChooseHeroResult = { ok: true; chosen: number } | { ok: false; status: 404 | 409 | 422; error: string };

export async function chooseHeroOption(websiteId: string, index: number): Promise<ChooseHeroResult> {
  return prisma.$transaction(async (tx) => {
    const site = await tx.website.findUnique({
      where: { id: websiteId },
      select: { activeRunId: true, campaignInfo: true, pages: { where: { path: '/' }, select: { id: true, content: true } } },
    });
    const stored = storedOptions(site?.campaignInfo);
    if (!site || !stored) return { ok: false, status: 404, error: 'There are no hero alternatives for this site' } as const;
    if (site.activeRunId) return { ok: false, status: 409, error: 'A build is running; pick a headline once it finishes' } as const;
    const option = stored.options[index];
    if (!option) return { ok: false, status: 422, error: 'No such alternative' } as const;
    const page = site.pages[0];
    const hero = page ? homeHero(page.content) : null;
    if (!page || !hero) return { ok: false, status: 409, error: 'The home page has no hero section any more' } as const;

    const section = hero.sections[hero.index];
    const { eyebrow: _e, headline: _h, emphasis: _m, subhead: _s, ...rest } = obj(section.content);
    const next = {
      ...section,
      content: {
        ...rest,
        ...(option.eyebrow ? { eyebrow: option.eyebrow } : {}),
        headline: option.headline,
        ...(option.emphasis ? { emphasis: option.emphasis } : {}),
        ...(option.subhead ? { subhead: option.subhead } : {}),
      },
    };
    const parsed = pageSection.safeParse(next);
    const limits = parsed.success ? checkVariantLimits(parsed.data) : [];
    if (!parsed.success || limits.length > 0) {
      return { ok: false, status: 422, error: 'That alternative does not fit the hero as it is now laid out' } as const;
    }
    const sections = hero.sections.map((s, i) => (i === hero.index ? next : s));
    await tx.page.update({
      where: { id: page.id },
      data: { content: { ...obj(page.content), sections } as Prisma.InputJsonValue },
    });
    return { ok: true, chosen: index } as const;
  });
}
