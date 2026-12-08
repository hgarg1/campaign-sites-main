/**
 * PW-206: puts the written sections back together with the plan: kept
 * sections as staff wrote them, written sections in their planned places,
 * site facts where the draft still holds template text, and the planned
 * direction. The result has the draft's shape (site, theme and one entry per
 * page), so PW-208 can write it to Website.siteDraft and the Page rows.
 */
import { PLACEHOLDER_TEXT } from '@campaignsites/site-spec';
import type { ArtPlan, DraftSection, LookOption } from './plan';
import type { HeroOption, SiteFacts, WriteResult } from './copy';

type Obj = Record<string, unknown>;

export interface DraftPageIn {
  slug: string;
  title: string;
  sections: DraftSection[];
  navLabel?: string;
  hideFromNav?: boolean;
  description?: string;
}

export interface GeneratedPage {
  slug: string;
  title: string;
  description?: string;
  navLabel?: string;
  hideFromNav?: boolean;
  sections: unknown[];
  /** PW-207: per section, the key it was written under, or null for a kept section. */
  origins?: Array<string | null>;
}

export interface GeneratedDraft {
  site: Obj;
  theme: Obj;
  pages: GeneratedPage[];
  /**
   * PW-233: what the plan changes in the chrome: the header's variant, and an
   * announcement bar for a draft without one. Absent, the chrome stays as it is.
   */
  chrome?: {
    headerVariant?: string;
    announcement?: { text: string; tone: string } | null;
    /** PW-249: links to pages the header has no room for. */
    footerLinks?: Array<{ label: string; href: string }>;
  };
  /** The alternatives for the home hero (the first is in place); null without a written hero. */
  heroOptions: HeroOption[] | null;
  /** PW-237: the look in place and the others the campaign may pick; empty when the plan leaves the look alone. */
  lookOptions: LookOption[];
  /** Sections left out because they never fitted, and other changes, for the build timeline. */
  notes: string[];
}

export type AssembleResult = { ok: true; draft: GeneratedDraft } | { ok: false; error: string };

/** The key a written section is stored under: page slug and its place in the plan. */
export const sectionKey = (slug: string, index: number) => `${slug || 'home'}#${index}`;

const isPlaceholder = (v: unknown) => typeof v !== 'string' || !v.trim() || PLACEHOLDER_TEXT.test(v.trim());

export function assembleGenerated(input: {
  plan: ArtPlan;
  pages: DraftPageIn[];
  written: Record<string, WriteResult>;
  siteDraft: Obj;
  site: SiteFacts;
  /** PW-249: links to built pages the header has no room for. */
  footerLinks?: Array<{ label: string; href: string }>;
}): AssembleResult {
  const { plan, written } = input;
  const notes: string[] = [];
  let heroOptions: HeroOption[] | null = null;
  const pages: GeneratedPage[] = [];

  for (const planned of plan.pages) {
    const draft = input.pages.find((p) => p.slug === planned.slug);
    if (!draft) continue;
    const sections: unknown[] = [];
    const origins: Array<string | null> = [];
    let description = draft.description;
    planned.sections.forEach((s, i) => {
      if (s.mode === 'keep') {
        const original = s.from !== null ? draft.sections[s.from] : undefined;
        if (original) {
          sections.push(original);
          origins.push(null);
        }
        return;
      }
      const w = written[sectionKey(planned.slug, i)];
      if (!w || !w.ok) {
        notes.push(w && !w.ok ? `Left out: ${w.error}` : `Left out the ${s.type} section on ${planned.title}: it was not written.`);
        return;
      }
      sections.push(w.section);
      origins.push(sectionKey(planned.slug, i));
      if (planned.slug === '' && s.type === 'hero') heroOptions = w.heroOptions ?? null;
      // SEO-2: every page takes the description its first written section wrote.
      if (w.pageDescription && (isPlaceholder(description) || !description)) description = w.pageDescription;
    });
    if (planned.slug === '' && (sections[0] as Obj | undefined)?.type !== 'hero') {
      return { ok: false, error: 'The home page hero could not be written. Try the build again.' };
    }
    if (sections.length === 0) {
      notes.push(`Left out the ${planned.title} page: none of its sections could be written.`);
      continue;
    }
    pages.push({
      slug: planned.slug,
      title: planned.title,
      ...(description && !isPlaceholder(description) ? { description } : {}),
      ...(draft.navLabel ? { navLabel: draft.navLabel } : {}),
      ...(draft.hideFromNav ? { hideFromNav: true } : {}),
      sections,
      origins,
    });
  }

  const draftSite = (input.siteDraft.site ?? {}) as Obj;
  const site: Obj = { ...draftSite };
  const fill = (key: string, value: string | null) => {
    if (value && isPlaceholder(site[key])) site[key] = value;
  };
  fill('candidateName', input.site.candidateName);
  fill('office', input.site.office);
  fill('jurisdiction', input.site.district);
  if (input.site.electionDate && !site.electionDate) site.electionDate = input.site.electionDate;

  const theme: Obj = { ...((input.siteDraft.theme ?? {}) as Obj), direction: plan.direction };
  const look = plan.look;
  if (look) {
    // PW-233: the planned colors replace the draft's whole palette, its deep ink too.
    delete theme.ink;
    Object.assign(theme, { brand: look.brand, accent: look.accent, ...(look.ink ? { ink: look.ink } : {}), imageTreatment: look.imageTreatment, edge: look.edge, texture: look.texture });
  }
  const built = new Set(pages.map((p) => `/${p.slug}`));
  const footerLinks = (input.footerLinks ?? []).filter((l) => built.has(l.href));
  const chrome = {
    ...(look ? { headerVariant: look.header, announcement: look.announcement } : {}),
    ...(footerLinks.length ? { footerLinks } : {}),
  };
  return {
    ok: true,
    draft: { site, theme, pages, ...(Object.keys(chrome).length ? { chrome } : {}), heroOptions, lookOptions: plan.lookOptions ?? [], notes },
  };
}
