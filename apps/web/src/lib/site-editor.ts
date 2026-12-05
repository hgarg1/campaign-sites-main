import { z } from 'zod';
import { checkVariantLimits, NAV_LABEL_MAX, pageSection, text, themeInput, type SpecIssue } from '@campaignsites/site-spec';
import { lockedThemeChanges, type SiteDesignLock } from '@campaignsites/provisioning-core';

/**
 * PW-115: what the section editor may save. The same schemas the release
 * builder uses, plus each variant's limits, so the editor cannot store
 * content a release would refuse for its shape. Placeholder text is allowed:
 * drafts may hold it and publishing refuses it (PW-106).
 */

type Obj = Record<string, unknown>;
const issuesOf = (error: z.ZodError, prefix: string): SpecIssue[] =>
  error.issues.map((i) => ({ severity: 'error', path: [prefix, ...i.path].filter((p) => p !== '').join('.').replace(/\.(\d+)(?=\.|$)/g, '[$1]'), message: i.message }));

const pageEdit = z
  .object({
    title: text(70).optional(),
    /** The page slug: '' for home. */
    slug: z.string().regex(/^(|[a-z0-9-]{1,40})$/, 'Use lowercase letters, numbers and hyphens').optional(),
    navLabel: text(NAV_LABEL_MAX).nullable().optional(),
    hideFromNav: z.boolean().optional(),
    description: text(160).nullable().optional(),
    sections: z.array(z.unknown()).min(1, 'A page needs at least one section').max(16).optional(),
  })
  .strict();

export interface PageEdit {
  title?: string;
  path?: string;
  content?: Obj;
  seo?: Obj;
}

export type PageEditResult = { ok: true; data: PageEdit } | { ok: false; issues: SpecIssue[] };

/** Validate an edit and turn it into Page row fields, merged over the current content and seo. */
export function validatePageEdit(body: unknown, current: { content: unknown; seo: unknown }): PageEditResult {
  const parsed = pageEdit.safeParse(body);
  if (!parsed.success) return { ok: false, issues: issuesOf(parsed.error, '') };
  const edit = parsed.data;
  const issues: SpecIssue[] = [];
  const sections: unknown[] = [];

  edit.sections?.forEach((raw, i) => {
    const s = pageSection.safeParse(raw);
    if (!s.success) {
      issues.push(...issuesOf(s.error, `sections[${i}]`));
      return;
    }
    for (const l of checkVariantLimits(s.data)) issues.push({ severity: 'error', path: `sections[${i}].content.${l.path}`, message: l.message });
    sections.push(s.data);
  });
  if (issues.length) return { ok: false, issues };

  const content: Obj = { ...((current.content as Obj | null) ?? {}) };
  if (edit.sections) content.sections = sections;
  if (edit.navLabel !== undefined) {
    if (edit.navLabel === null) delete content.navLabel;
    else content.navLabel = edit.navLabel;
  }
  if (edit.hideFromNav !== undefined) {
    if (edit.hideFromNav) content.hideFromNav = true;
    else delete content.hideFromNav;
  }
  const seo: Obj = { ...((current.seo as Obj | null) ?? {}) };
  if (edit.description !== undefined) {
    if (edit.description === null) delete seo.description;
    else seo.description = edit.description;
  }

  return {
    ok: true,
    data: {
      ...(edit.title !== undefined ? { title: edit.title } : {}),
      ...(edit.slug !== undefined ? { path: `/${edit.slug}` } : {}),
      ...(edit.sections || edit.navLabel !== undefined || edit.hideFromNav !== undefined ? { content } : {}),
      ...(edit.description !== undefined ? { seo } : {}),
    },
  };
}

export type ThemeEditResult =
  | { ok: true; theme: z.infer<typeof themeInput> }
  | { ok: false; status: 400 | 409; error: string; issues: SpecIssue[] };

/** Validate a theme; a value that fights a parent org's lock is a 409 naming the fields. */
export function validateThemeEdit(body: unknown, lock: SiteDesignLock | null): ThemeEditResult {
  const parsed = themeInput.safeParse(body);
  if (!parsed.success) return { ok: false, status: 400, error: 'Check the theme values', issues: issuesOf(parsed.error, 'theme') };
  const locked = lockedThemeChanges(parsed.data, lock);
  if (locked.length) {
    return {
      ok: false,
      status: 409,
      error: `${lock!.sourceOrgName} sets the ${locked.join(' and ')} for its campaigns`,
      issues: locked.map((k) => ({ severity: 'error' as const, path: `theme.${k}`, message: `Locked by ${lock!.sourceOrgName}` })),
    };
  }
  return { ok: true, theme: parsed.data };
}
