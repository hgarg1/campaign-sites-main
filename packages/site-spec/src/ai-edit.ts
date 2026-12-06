import { fieldOrigin } from './capabilities';
import { STAFF_ONLY_CONTENT } from './provenance';
import { sectionContentForm, type FieldDesc } from './editor';
import { isStaffCard } from './layouts';
import { PLACEHOLDER_TEXT } from './placeholders';

/**
 * PW-215: what the editor's per-section AI actions may rewrite.
 *
 * An action rewrites words only: the free text a variant's form describes
 * (and, when translating, image descriptions). It never touches what comes
 * from staff or from facts (quotes, endorsements, stats, events, news,
 * election dates, names), nor links, numbers, choices, form settings or
 * consent wording. A section with nothing an action may rewrite cannot be
 * sent to one.
 */
export const SECTION_AI_ACTIONS = ['tighten', 'urgent', 'regenerate', 'translate'] as const;
export type SectionAiAction = (typeof SECTION_AI_ACTIONS)[number];

export const AI_ACTION_LABELS: Record<SectionAiAction, string> = {
  tighten: 'Tighten',
  urgent: 'More urgent',
  regenerate: 'Regenerate',
  translate: 'Translate',
};

/** Languages a section can be translated into: the site locales. */
export const TRANSLATE_LOCALES = ['en-US', 'es-US'] as const;
export type TranslateLocale = (typeof TRANSLATE_LOCALES)[number];
export const LOCALE_NAMES: Record<TranslateLocale, string> = { 'en-US': 'English', 'es-US': 'Spanish' };

export interface AiTextSlot {
  /** Content-relative path, as in `items[2].title`. */
  path: string;
  text: string;
  /** The variant's length limit for this field. */
  max: number;
  multiline: boolean;
  /** An image description rather than visible copy. */
  alt: boolean;
}

/**
 * Keys never rewritten: text set by code or settings (consent wording, codes,
 * form setup), figures and years (facts), quotations (someone's own words),
 * and the topics visitors file answers under (renaming one would split its tally).
 */
const FIXED_KEYS = new Set(['consent', 'refcode', 'formKind', 'icon', 'countdownTo', 'amounts', 'interests', 'value', 'year', 'quote', 'pullQuote', 'topics']);

/** Whole fields of a type that are facts in the reader's eyes: a stat's label belongs with its figure. */
const FIXED_FIELDS: Partial<Record<string, readonly string[]>> = { stats: ['items'] };

const ALT_MAX = 200;

type Obj = Record<string, unknown>;

export interface SlotOptions {
  /** Image descriptions too (translation). */
  alt?: boolean;
  /** Template text such as "[Your headline]" too (regenerating fills it). */
  placeholders?: boolean;
}

/** The text an AI action may rewrite in a section, in document order. */
export function aiTextSlots(section: { type: string; variant: string; content: unknown }, opts: SlotOptions = {}): AiTextSlot[] {
  if (STAFF_ONLY_CONTENT[section.type] === '*') return [];
  let form;
  try {
    form = sectionContentForm(section.type, section.variant);
  } catch {
    return [];
  }
  const out: AiTextSlot[] = [];
  const walk = (value: unknown, desc: FieldDesc, path: string, key: string) => {
    if (value === undefined || value === null || FIXED_KEYS.has(key)) return;
    switch (desc.kind) {
      case 'text':
        if (desc.format || desc.pattern || typeof value !== 'string' || !value.trim()) return;
        if (!opts.placeholders && PLACEHOLDER_TEXT.test(value.trim())) return;
        out.push({ path, text: value, max: desc.max, multiline: desc.multiline, alt: false });
        return;
      case 'media': {
        const v = value as Obj;
        if (!opts.alt || typeof v.alt !== 'string' || !v.alt.trim() || PLACEHOLDER_TEXT.test(v.alt.trim())) return;
        if (typeof v.src === 'string' && v.src.startsWith('placeholder:')) return;
        out.push({ path: `${path}.alt`, text: v.alt, max: ALT_MAX, multiline: false, alt: true });
        return;
      }
      case 'array':
        if (Array.isArray(value)) value.forEach((x, i) => walk(x, desc.of, `${path}[${i}]`, key));
        return;
      case 'union': {
        if (isStaffCard(value)) return;
        const v = value as Obj;
        const option = desc.options[v[desc.discriminator] as string];
        if (option) walk(v, option, path, key);
        return;
      }
      case 'object': {
        if (isStaffCard(value) || typeof value !== 'object') return;
        const v = value as Obj;
        for (const f of desc.fields) {
          if (!(f.key in v) || f.staffOnly) continue;
          // Top-level fields carry their origin: facts and staff input are never rewritten.
          if (!path && fieldOrigin(section.type, f.key) !== 'design' && section.type !== 'layout') continue;
          if (!path && FIXED_FIELDS[section.type]?.includes(f.key)) continue;
          walk(v[f.key], f.desc, path ? `${path}.${f.key}` : f.key, f.key);
        }
        return;
      }
      default:
        return;
    }
  };
  walk(section.content, form, '', '');
  return out;
}

/** Why a section cannot be sent to an AI action, or null when it can. */
export function aiActionBlocked(section: { type: string; variant: string; content: unknown }, action: SectionAiAction): string | null {
  if (STAFF_ONLY_CONTENT[section.type] === '*') return 'Only campaign staff write this section; AI actions never change it.';
  const slots = aiTextSlots(section, { alt: action === 'translate', placeholders: action === 'regenerate' });
  if (slots.length === 0) {
    return action === 'regenerate'
      ? 'This section has no copy the AI may write: its words come from staff or settings.'
      : 'This section has no copy the AI may rewrite yet.';
  }
  return null;
}

/** A copy of `content` with each slot path set to its new text. */
export function withSlotTexts(content: unknown, slots: ReadonlyArray<{ path: string }>, texts: readonly string[]): Obj {
  const out = structuredClone(content) as Obj;
  slots.forEach((slot, i) => setPath(out, slot.path, texts[i]));
  return out;
}

function setPath(root: Obj, path: string, value: unknown): void {
  const parts = path.match(/[^.[\]]+|\[\d+\]/g) ?? [];
  let node: unknown = root;
  parts.forEach((part, i) => {
    const key: string | number = part.startsWith('[') ? Number(part.slice(1, -1)) : part;
    if (i === parts.length - 1) (node as Record<string | number, unknown>)[key] = value;
    else node = (node as Record<string | number, unknown>)[key];
  });
}
