import type { SiteSpec } from '@campaignsites/site-spec';
import { PLACEHOLDER_TEXT } from '@campaignsites/site-spec';

/**
 * SEO-2: a page built before every page got a written description would show
 * Google whatever text it finds first (often the navigation or the
 * disclaimer). Until the next build, such a page describes itself with whole
 * sentences from its own opening text: never cut mid-sentence, never padded.
 */
export const DESCRIPTION_MIN = 70;
export const DESCRIPTION_MAX = 155;

type Page = SiteSpec['pages'][number];

const FIELDS = ['subhead', 'lede', 'intro', 'body', 'summary'] as const;

function texts(content: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const k of FIELDS) if (typeof content[k] === 'string') out.push(content[k] as string);
  const paragraphs = content.paragraphs;
  if (Array.isArray(paragraphs)) out.push(...paragraphs.filter((p): p is string => typeof p === 'string'));
  const items = content.items;
  if (Array.isArray(items)) for (const i of items) if (i && typeof (i as { summary?: unknown }).summary === 'string') out.push((i as { summary: string }).summary);
  return out;
}

/** Whole sentences of `text`, as many as fit. */
function sentences(text: string): string | null {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean || PLACEHOLDER_TEXT.test(clean)) return null;
  const parts = clean.match(/[^.!?]+[.!?]+["”’)]?(\s|$)/g) ?? [clean];
  let out = '';
  for (const p of parts) {
    const next = (out + p).trim();
    if (next.length > DESCRIPTION_MAX) break;
    out = next + ' ';
  }
  const d = out.trim();
  return d.length >= DESCRIPTION_MIN ? d : null;
}

export function pageDescription(page: Pick<Page, 'description' | 'sections'>): string | undefined {
  if (page.description?.trim()) return page.description;
  for (const s of page.sections.slice(0, 3)) {
    for (const t of texts(s.content as Record<string, unknown>)) {
      const d = sentences(t);
      if (d) return d;
    }
  }
  return undefined;
}
