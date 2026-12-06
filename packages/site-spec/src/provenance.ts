import type { SiteSpec } from './site';
import { CAPABILITIES, fieldsWithOrigin } from './capabilities';
import type { SectionType } from './sections';

/**
 * PW-112: fields that must come from configuration or from a person, never
 * from generated text. The editor labels them; the M2 pipeline (PW-206/207)
 * fills them from config and checks with `generatedStaffOnlyChanges` that
 * generation left them alone.
 *
 * PW-218: derived from the capability registry's `staff` origins, so a new
 * section declares them once. `'*'` means the whole content of the section.
 */
export const STAFF_ONLY_CONTENT: Partial<Record<string, readonly string[] | '*'>> = Object.fromEntries(
  (Object.keys(CAPABILITIES) as SectionType[]).flatMap((t) => {
    const fields = fieldsWithOrigin(t, 'staff');
    return fields ? [[t, fields]] : [];
  }),
);

export const STAFF_ONLY_SITE_FIELDS = ['site.electionDate', 'chrome.footer.paidForBy', 'compliance', 'integrations.donateUrl'] as const;

export function isStaffOnly(sectionType: string, field: string): boolean {
  const rule = STAFF_ONLY_CONTENT[sectionType];
  return rule === '*' || (Array.isArray(rule) && rule.includes(field));
}

const stable = (v: unknown) => JSON.stringify(v ?? null);

function getPath(obj: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), obj);
}

/**
 * Every staff-only value that differs between the spec handed to generation
 * and the one it returned. Sections are matched by `id`, so generation may
 * reorder or add sections, but may not invent or edit staff-only content.
 */
export function generatedStaffOnlyChanges(before: SiteSpec, after: SiteSpec): string[] {
  const out: string[] = [];
  for (const f of STAFF_ONLY_SITE_FIELDS) if (stable(getPath(before, f)) !== stable(getPath(after, f))) out.push(f);

  const original = new Map<string, Record<string, unknown>>();
  for (const p of before.pages) for (const s of p.sections) if (s.id) original.set(s.id, s.content as Record<string, unknown>);

  after.pages.forEach((p, pi) =>
    p.sections.forEach((s, si) => {
      const rule = STAFF_ONLY_CONTENT[s.type];
      if (!rule) return;
      const prev = s.id ? original.get(s.id) : undefined;
      const content = s.content as Record<string, unknown>;
      const fields = rule === '*' ? [...new Set([...Object.keys(content), ...Object.keys(prev ?? {})])] : rule;
      for (const f of fields) {
        if (content[f] === undefined && prev?.[f] === undefined) continue;
        if (!prev || stable(content[f]) !== stable(prev[f])) out.push(`pages[${pi}].sections[${si}].content.${f}`);
      }
    }),
  );
  return out;
}
