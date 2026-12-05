import { checkVariantLimits, pageSection, type PageSection } from '@campaignsites/site-spec';
import type { ZodIssue } from 'zod';

/** PW-115: path helpers and live validation shared by the editor's forms. */

export type Errors = Record<string, string>;

/** ['content', 'items', 1, 'title'] → 'items[1].title' (the content-relative path the forms use). */
export function formatPath(parts: Array<string | number>): string {
  return parts.reduce<string>((acc, p) => (typeof p === 'number' ? `${acc}[${p}]` : acc ? `${acc}.${p}` : p), '');
}

export function joinPath(base: string, key: string | number): string {
  return typeof key === 'number' ? `${base}[${key}]` : base ? `${base}.${key}` : key;
}

function friendly(issue: ZodIssue): string {
  if (issue.code === 'too_small' && issue.type === 'string') return issue.minimum === 1 ? 'Required' : `At least ${issue.minimum} characters`;
  if (issue.code === 'too_big' && issue.type === 'string') return `Up to ${issue.maximum} characters`;
  if (issue.code === 'too_small' && issue.type === 'array') return `Add at least ${issue.minimum}`;
  if (issue.code === 'too_big' && issue.type === 'array') return `At most ${issue.maximum}`;
  if (issue.code === 'invalid_type' && issue.received === 'undefined') return 'Required';
  return issue.message;
}

/** Field errors for one section, keyed by content path; '' holds section-level errors. */
export function sectionErrors(section: unknown): Errors {
  const out: Errors = {};
  const parsed = pageSection.safeParse(section);
  if (!parsed.success) {
    for (const i of parsed.error.issues) {
      const [head, ...rest] = i.path;
      const key = head === 'content' ? formatPath(rest) : '';
      out[key] ??= head === 'content' || !head ? friendly(i) : `${String(head)}: ${friendly(i)}`;
    }
    return out;
  }
  for (const l of checkVariantLimits(parsed.data as PageSection)) out[l.path] ??= l.message;
  return out;
}
