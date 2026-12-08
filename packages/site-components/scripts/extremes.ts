/**
 * PW-117: extreme token sets for design QA. The same sections, stretched to
 * the edges the schemas and variant limits allow:
 *   - long:  every free-text field at its maximum length, every list at its
 *            maximum count (capped, so pages stay a sane size);
 *   - short: optional fields dropped, text at its minimum, lists at one item;
 *   - dark / light: the darkest and lightest brand and accent colors.
 * The theme engine and the components have to cope with all of them.
 */
import { sectionContentForm, type FieldDesc, type LayoutSection, type Section, type ThemeInput } from '@campaignsites/site-spec';

export const TOKEN_SETS = ['base', 'long', 'short', 'dark', 'light'] as const;
export type TokenSet = (typeof TOKEN_SETS)[number];

/** Lists longer than this are not stretched further: 12 items already show any wrapping problem. */
export const MAX_ITEMS = 12;

/** Real words, with one long unbreakable one, so wrapping is exercised as it is in real copy. */
const WORDS = 'Neighbors deserve straight answers on roads schools and clean water in every town across our district Intergovernmental accountability starts here'.split(' ');

/** Filler of exactly n characters (n ≥ 1), ending on a letter. */
export function filler(n: number, seed = 0): string {
  let s = '';
  for (let i = seed; s.length < n; i++) s += (s ? ' ' : '') + WORDS[i % WORDS.length];
  s = s.slice(0, n);
  return s.endsWith(' ') ? `${s.slice(0, -1)}x` : s;
}

type Mode = 'long' | 'short';
type Obj = Record<string, unknown>;

function stretch(value: unknown, desc: FieldDesc, mode: Mode, seed: number): unknown {
  switch (desc.kind) {
    case 'text':
      if (desc.format || desc.pattern || typeof value !== 'string') return value;
      return filler(mode === 'long' ? desc.max : Math.max(desc.min, 1), seed);
    case 'array': {
      if (!Array.isArray(value) || !value.length) return value;
      const n = mode === 'long' ? Math.min(desc.max, MAX_ITEMS) : Math.max(desc.min, 1);
      return Array.from({ length: n }, (_, i) => stretch(value[i % value.length], desc.of, mode, seed + i));
    }
    case 'union': {
      const v = value as Obj;
      const opt = desc.options[v?.[desc.discriminator] as string];
      return opt ? { ...(stretch(v, opt, mode, seed) as Obj), [desc.discriminator]: v[desc.discriminator] } : value;
    }
    case 'object': {
      if (!value || typeof value !== 'object') return value;
      const v = value as Obj;
      const out: Obj = { ...v };
      desc.fields.forEach((f, i) => {
        if (!(f.key in v)) return;
        if (mode === 'short' && !f.required) delete out[f.key];
        else out[f.key] = stretch(v[f.key], f.desc, mode, seed + i);
      });
      return out;
    }
    default:
      return value;
  }
}

/** The section with its content stretched to one edge of what its variant allows. */
export function extremeSection<T extends Section | LayoutSection>(section: T, mode: Mode): T {
  const form = sectionContentForm(section.type, section.variant);
  return { ...section, content: stretch(section.content, form, mode, 0) } as T;
}

/** The darkest and lightest colors a campaign could pick. The theme engine must make them accessible. */
/** PW-241: the content stress sets also carry band edges and textures (and PW-243's graded photos), so axe and the overflow check see them. */
export const EXTREME_BANDS: Record<'long' | 'short', Pick<ThemeInput, 'edge' | 'texture'> & Partial<Pick<ThemeInput, 'imageTreatment'>>> = {
  long: { edge: 'slant', texture: 'grain' },
  short: { edge: 'curve', texture: 'dots', imageTreatment: 'graded' },
};

export const EXTREME_THEMES: Record<'dark' | 'light', Pick<ThemeInput, 'brand' | 'accent'>> = {
  dark: { brand: '#000000', accent: '#0a0a0a' },
  light: { brand: '#ffffff', accent: '#fffde8' },
};
