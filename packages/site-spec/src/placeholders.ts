import type { SiteSpec } from './site';

/**
 * PW-106: template copy is written in [brackets] and template images use
 * placeholder art. Drafts and previews may hold them; publishing may not.
 */
export const PLACEHOLDER_TEXT = /^\[[^\]]*\]$/;
export const PLACEHOLDER_IMAGE_PREFIX = 'placeholder:';

export interface PlaceholderIssue {
  path: string;
  message: string;
}

/** Every [bracketed] string and placeholder image left in the spec. */
export function findPlaceholders(spec: SiteSpec): PlaceholderIssue[] {
  const out: PlaceholderIssue[] = [];
  const walk = (v: unknown, path: string): void => {
    if (typeof v === 'string') {
      if (PLACEHOLDER_TEXT.test(v.trim())) out.push({ path, message: `Replace the template text ${v}` });
      return;
    }
    if (Array.isArray(v)) return v.forEach((x, i) => walk(x, `${path}[${i}]`));
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      if (typeof o.src === 'string' && o.src.startsWith(PLACEHOLDER_IMAGE_PREFIX)) {
        out.push({ path: `${path}.src`, message: 'Replace the placeholder image with a photo' });
      }
      for (const [k, x] of Object.entries(o)) if (k !== 'src') walk(x, path ? `${path}.${k}` : k);
    }
  };
  walk(spec, '');
  return out;
}

/** Whether any [bracketed] text or placeholder image is left in a value (a section, a page). */
export function hasPlaceholders(value: unknown): boolean {
  return findPlaceholders(value as SiteSpec).length > 0;
}
