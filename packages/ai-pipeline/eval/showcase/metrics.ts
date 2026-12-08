/**
 * PW-230: design measures of a set of built sites, from their specs. They say
 * whether a change to the builder made sites more striking (a colour band, a
 * showpiece section, photos used) and more different from one another
 * (direction, palette, hero, the home page's sequence of sections), so a
 * change can be judged before and after without anyone's taste in the loop.
 */
import { EXOTIC_LAYOUTS, specComposition, type SiteSpec } from '@campaignsites/site-spec';

/** Sections designed to be the memorable moment of a page. */
export const SHOWPIECES = new Set<string>([
  ...EXOTIC_LAYOUTS.map((f) => `layout.${f}`),
  'hero.fullBleed',
  'hero.collage',
  'hero.poster',
  'hero.editorial',
  'stats.counters',
  'donate.split',
  'bio.photoLed',
  'quote.statement',
  'manifesto.statement',
]);

const STRONG = new Set(['brand', 'deep', 'accent']);

export interface SiteMetrics {
  id: string;
  direction: string;
  palette: string;
  treatment: string;
  header: string;
  hero: string;
  /** The home page's sections, type.variant, in order. */
  home: string[];
  /** Home sections after the hero on a strong background (brand, deep, accent). */
  colorBands: number;
  /** Home sections that are a page's memorable moment. */
  showpieces: number;
  /** Uploaded photos placed on the site, counting each once. */
  photosUsed: number;
  photosAvailable: number;
  pages: number;
  sections: number;
  /** The direction's motion level, when it has one. */
  motion: string | null;
  /** The hero headline has a marked word (PW-239). */
  emphasis: boolean;
}

function mediaSrcs(v: unknown, out: Set<string>): Set<string> {
  if (Array.isArray(v)) v.forEach((x) => mediaSrcs(x, out));
  else if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (typeof o.src === 'string' && typeof o.alt === 'string' && o.kind !== 'logo') out.add(o.src);
    Object.values(o).forEach((x) => mediaSrcs(x, out));
  }
  return out;
}

export function siteMetrics(id: string, spec: SiteSpec, photosAvailable: number, motion: string | null = null): SiteMetrics {
  const composed = specComposition(spec);
  const home = composed.find((p) => p.slug === '') ?? composed[0];
  const homeSpec = spec.pages.find((p) => p.slug === '') ?? spec.pages[0];
  const keys = home.sections.map((s) => `${s.type}.${s.variant}`);
  const hero = homeSpec.sections[0] as { content?: { emphasis?: unknown } };
  return {
    id,
    direction: spec.theme.direction,
    palette: `${spec.theme.brand}/${spec.theme.accent}`,
    treatment: spec.theme.imageTreatment,
    header: spec.chrome.header.variant,
    hero: keys[0] ?? 'none',
    home: keys,
    colorBands: home.sections.slice(1).filter((s) => STRONG.has(s.background)).length,
    showpieces: keys.filter((k) => SHOWPIECES.has(k)).length,
    photosUsed: mediaSrcs(spec.pages, new Set()).size,
    photosAvailable,
    pages: spec.pages.length,
    sections: spec.pages.reduce((n, p) => n + p.sections.length, 0),
    motion,
    emphasis: typeof hero?.content?.emphasis === 'string',
  };
}

const jaccard = (a: string[], b: string[]) => {
  const A = new Set(a);
  const B = new Set(b);
  const inter = [...A].filter((x) => B.has(x)).length;
  return inter / (A.size + B.size - inter || 1);
};

export interface SetMetrics {
  sites: number;
  distinctDirections: number;
  distinctPalettes: number;
  distinctHeroes: number;
  distinctTreatments: number;
  /** Mean Jaccard similarity of the home pages' section sets over every pair: lower is more varied. */
  homeSimilarity: number;
  /** Pairs of sites with the same direction, palette and hero: they would look alike at a glance. */
  lookalikePairs: number;
  meanColorBands: number;
  meanShowpieces: number;
  /** Share of available photos the sites use. */
  photoUse: number;
  sitesWithShowpiece: number;
}

export function setMetrics(sites: SiteMetrics[]): SetMetrics {
  const distinct = (f: (s: SiteMetrics) => string) => new Set(sites.map(f)).size;
  let sim = 0;
  let pairs = 0;
  let lookalike = 0;
  for (let i = 0; i < sites.length; i++) {
    for (let j = i + 1; j < sites.length; j++) {
      sim += jaccard(sites[i].home, sites[j].home);
      pairs++;
      const a = sites[i];
      const b = sites[j];
      if (a.direction === b.direction && a.palette === b.palette && a.hero === b.hero) lookalike++;
    }
  }
  const mean = (f: (s: SiteMetrics) => number) => Math.round((sites.reduce((n, s) => n + f(s), 0) / Math.max(1, sites.length)) * 100) / 100;
  const used = sites.reduce((n, s) => n + s.photosUsed, 0);
  const avail = sites.reduce((n, s) => n + s.photosAvailable, 0);
  return {
    sites: sites.length,
    distinctDirections: distinct((s) => s.direction),
    distinctPalettes: distinct((s) => s.palette),
    distinctHeroes: distinct((s) => s.hero),
    distinctTreatments: distinct((s) => s.treatment),
    homeSimilarity: Math.round((sim / Math.max(1, pairs)) * 100) / 100,
    lookalikePairs: lookalike,
    meanColorBands: mean((s) => s.colorBands),
    meanShowpieces: mean((s) => s.showpieces),
    photoUse: Math.round((used / Math.max(1, avail)) * 100) / 100,
    sitesWithShowpiece: sites.filter((s) => s.showpieces > 0).length,
  };
}
