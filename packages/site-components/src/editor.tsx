import { renderToStaticMarkup } from 'react-dom/server';
import {
  checkVariantLimits,
  sectionContentForm,
  type FieldDesc,
  type LimitIssue,
  type Page,
  type PageSection,
  type SiteSpec,
} from '@campaignsites/site-spec';
import { SectionView, SitePage, SiteRoot } from './render';
import type { SiteContextValue } from '#site-context';

/**
 * PW-115: what the tenant editor needs from the components. The editor runs
 * this in the browser on React 18 (the renderer uses React 19), so its preview
 * is the real markup, not an approximation. Imported by path (src/editor),
 * not from the index, so the renderer never loads react-dom/server.
 */

export interface PreviewOptions {
  /** The stylesheet with the component CSS and fonts (apps/web/public/site-preview/site.css). */
  stylesheet: string;
  context?: Partial<SiteContextValue>;
}

/**
 * A complete document for an iframe's srcdoc. Links are inert: the frame
 * would otherwise navigate inside the editor. Load it in a sandbox without
 * allow-scripts; the markup has no scripts anyway.
 */
export function previewDocument(spec: SiteSpec, page: Page, { stylesheet, context }: PreviewOptions): string {
  const body = renderToStaticMarkup(<SitePage spec={spec} page={page} context={{ ...context, preview: true }} />);
  const lang = spec.site.locale === 'es-US' ? 'es' : 'en';
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="${stylesheet.replace(/"/g, '&quot;')}">
<style>a,button,input,select,textarea{pointer-events:none}</style>
<title>Preview</title></head><body style="margin:0">${body}</body></html>`;
}

type Obj = Record<string, unknown>;

const PROBE_ASSET = 'asset:probe0000000000000000';

/**
 * Replace every free-text value (and, unless `media` is false, image description) with a numbered
 * marker; returns marker → path. `prefix` keeps markers of several sections apart.
 */
function mark(value: unknown, desc: FieldDesc, path: string, out: Map<string, string>, opts: { media?: boolean; prefix?: string } = {}): unknown {
  if (value === undefined || value === null) return value;
  switch (desc.kind) {
    case 'text': {
      if (desc.format || typeof value !== 'string' || !value.trim()) return value;
      const m = `⟦${opts.prefix ?? ''}${out.size}⟧`;
      out.set(m, path);
      return m;
    }
    case 'media': {
      const v = value as Obj;
      if (!v.src || opts.media === false) return value;
      const m = `⟦${out.size}⟧`;
      out.set(m, path);
      // Placeholder art does not print its alt text, so probe as an uploaded asset.
      return { ...v, src: PROBE_ASSET, alt: m };
    }
    case 'array':
      return Array.isArray(value) ? value.map((x, i) => mark(x, desc.of, `${path}[${i}]`, out, opts)) : value;
    case 'union': {
      const v = value as Obj;
      const opt = desc.options[v[desc.discriminator] as string];
      return opt ? { ...(mark(v, opt, path, out, opts) as Obj), [desc.discriminator]: v[desc.discriminator] } : value;
    }
    case 'object': {
      const v = value as Obj;
      const res: Obj = { ...v };
      for (const f of desc.fields) if (f.key in v) res[f.key] = mark(v[f.key], f.desc, path ? `${path}.${f.key}` : f.key, out, opts);
      return res;
    }
    default:
      return value;
  }
}

/**
 * The content paths (free text and images) a variant actually shows for this
 * content, or null when the section cannot be rendered yet (mid-edit).
 */
export function renderedPaths(spec: SiteSpec, section: PageSection): string[] | null {
  const markers = new Map<string, string>();
  const content = mark(section.content, sectionContentForm(section.type, section.variant), '', markers);
  try {
    const html = renderToStaticMarkup(
      <SiteRoot spec={spec} inlineTheme={false}>
        <SectionView section={{ ...section, content } as PageSection} />
      </SiteRoot>,
    );
    return [...markers].filter(([m]) => html.includes(m)).map(([, p]) => p);
  } catch {
    return null;
  }
}

export interface MarkedField {
  /** The section's index on the page. */
  section: number;
  /** The content path, as in `items[2].title`. */
  path: string;
}

/**
 * PW-215: the page's body markup with each section's free text replaced by a
 * marker, and what each marker stands for. Its element structure is the
 * preview's (images are left as they are), so the editor can find, in the
 * real preview, the element that shows a field and make it editable there.
 */
export function markedPage(spec: SiteSpec, page: Page, { context }: Pick<PreviewOptions, 'context'> = {}): { html: string; fields: Map<string, MarkedField> } {
  const fields = new Map<string, MarkedField>();
  const sections = page.sections.map((section, i) => {
    const local = new Map<string, string>();
    let content: unknown = section.content;
    try {
      content = mark(section.content, sectionContentForm(section.type, section.variant), '', local, { media: false, prefix: `${i}:` });
    } catch {
      /* an unknown type renders as it is */
    }
    for (const [m, path] of local) fields.set(m, { section: i, path });
    return { ...section, content } as PageSection;
  });
  const html = renderToStaticMarkup(<SitePage spec={spec} page={{ ...page, sections }} context={{ ...context, preview: true }} />);
  return { html, fields };
}

/** Probe values for every field, optional ones included. Never saved: only rendered to see what shows. */
function probeValue(d: FieldDesc): unknown {
  switch (d.kind) {
    case 'text':
      return d.format === 'date' ? '2030-11-05' : d.format === 'datetime' ? '2030-11-05T18:00:00Z' : d.format === 'url' ? 'https://example.gov/' : d.format === 'href' ? '/' : d.format === 'email' ? 'probe@example.gov' : 'x';
    case 'number':
      return Math.max(d.min ?? 1, 1);
    case 'boolean':
      return true;
    case 'enum':
      return d.options[0];
    case 'media':
      return { src: 'placeholder:photo', alt: 'x', ...(d.kinds ? { kind: d.kinds[0] } : {}) };
    case 'array':
      return Array.from({ length: Math.max(d.min, 1) }, (_, i) => (d.of.kind === 'number' ? (i + 1) * 10 : probeValue(d.of)));
    case 'union': {
      const [k, o] = Object.entries(d.options)[0];
      return { [d.discriminator]: k, ...(probeValue(o) as object) };
    }
    case 'object':
      return Object.fromEntries(d.fields.map((f) => [f.key, probeValue(f.desc)]));
  }
}

/** 'items[3].title' → 'items[].title': usage is per field, not per item. */
export const fieldPath = (p: string) => p.replace(/\[\d+\]/g, '[]');

/**
 * Fields this variant never shows, whatever they hold (as fieldPath paths,
 * at every level), or null if the probe cannot render. Fields without free
 * text or images (numbers, choices, links) cannot be probed and are never
 * listed.
 */
export function unusedFields(spec: SiteSpec, type: string, variant: string): Set<string> | null {
  const form = sectionContentForm(type, variant);
  const shown = renderedPaths(spec, { type, variant, content: probeValue(form) } as PageSection);
  if (!shown) return null;
  const used = shown.map(fieldPath);
  const out = new Set<string>();
  const walk = (d: FieldDesc, path: string): boolean => {
    // Returns whether the node holds anything the probe marks.
    let markable = false;
    if (d.kind === 'text') markable = !d.format;
    else if (d.kind === 'media') markable = true;
    else if (d.kind === 'array') markable = walk(d.of, `${path}[]`);
    else if (d.kind === 'object') for (const f of d.fields) markable = walk(f.desc, path ? `${path}.${f.key}` : f.key) || markable;
    else if (d.kind === 'union') markable = walk(Object.values(d.options)[0], path);
    if (path && markable && !used.some((u) => u === path || u.startsWith(`${path}.`) || u.startsWith(`${path}[]`))) out.add(path);
    return markable;
  };
  walk(form, '');
  return out;
}

export interface VariantSwitch {
  /** Filled-in fields the current variant shows and the new one does not (kept, not deleted); null if it cannot tell yet. */
  hidden: string[] | null;
  /** What the new variant needs changed: lengths, counts, required fields, image kinds. */
  issues: LimitIssue[];
}

/** What switching a section to another variant would hide or break, shown before the switch. */
export function variantSwitchReport(spec: SiteSpec, section: PageSection, toVariant: string): VariantSwitch {
  const target = { ...section, variant: toVariant } as PageSection;
  const now = renderedPaths(spec, section);
  const after = renderedPaths(spec, target);
  return {
    hidden: now && after ? now.filter((p) => !after.includes(p)) : null,
    issues: checkVariantLimits(target),
  };
}
