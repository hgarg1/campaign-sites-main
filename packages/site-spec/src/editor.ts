import { z } from 'zod';
import { mediaRef } from './common';
import { layoutSection } from './layouts';
import { VARIANT_LIMITS } from './limits';
import { fieldOrigin } from './capabilities';
import { CONTENT_SECTIONS, SECTION_VARIANTS } from './sections';

/**
 * PW-115: form descriptions generated from the section schemas, so the
 * editor never hand-codes a field. Each variant's limits (VARIANT_LIMITS) are
 * folded in: tighter lengths, required fields, item counts and media kinds.
 */

export type TextFormat = 'date' | 'datetime' | 'url' | 'href' | 'email';

export type FieldDesc =
  | {
      kind: 'text';
      max: number;
      min: number;
      multiline: boolean;
      format?: TextFormat;
      /** A regex the value must match (IDs, codes), as its source. */
      pattern?: string;
    }
  | { kind: 'number'; min?: number; max?: number; int: boolean }
  | { kind: 'boolean' }
  | { kind: 'enum'; options: Array<string | number> }
  | { kind: 'media'; kinds?: string[] }
  | ObjectDesc
  | { kind: 'array'; of: FieldDesc; min: number; max: number }
  | { kind: 'union'; discriminator: string; options: Record<string, ObjectDesc> };

export interface ObjectField {
  key: string;
  label: string;
  required: boolean;
  /** Filled from configuration or by staff, never by generation (PW-112). */
  staffOnly?: boolean;
  /** PW-218: where the value comes from, when it is not ordinary copy (see `FieldOrigin`). */
  origin?: 'fact' | 'staff';
  desc: FieldDesc;
}
export interface ObjectDesc {
  kind: 'object';
  fields: ObjectField[];
}

const LABELS: Record<string, string> = {
  cta: 'Button',
  primaryCta: 'Main button',
  secondaryCta: 'Second button',
  q: 'Question',
  a: 'Answer',
  href: 'Link',
  src: 'Image',
  alt: 'Image description',
  formKind: 'Form',
  subhead: 'Subheading',
  lede: 'Lead paragraph',
};

export function fieldLabel(key: string): string {
  if (LABELS[key]) return LABELS[key];
  const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

type Any = z.ZodTypeAny;

function unwrap(s: Any): { schema: Any; optional: boolean; format?: TextFormat } {
  let optional = false;
  let format: TextFormat | undefined;
  for (;;) {
    if (s.description === 'format:url') format = 'url';
    if (s instanceof z.ZodOptional || s instanceof z.ZodNullable) {
      optional = true;
      s = s.unwrap();
    } else if (s instanceof z.ZodDefault) {
      optional = true;
      s = s._def.innerType;
    } else if (s instanceof z.ZodEffects) {
      s = s._def.schema;
    } else return { schema: s, optional, ...(format ? { format } : {}) };
  }
}

function textOf(s: z.ZodString): Extract<FieldDesc, { kind: 'text' }> {
  let max = 2000;
  let min = 0;
  let format: TextFormat | undefined;
  let pattern: string | undefined;
  for (const c of s._def.checks) {
    if (c.kind === 'max') max = c.value;
    else if (c.kind === 'min') min = c.value;
    else if (c.kind === 'url') format = 'url';
    else if (c.kind === 'email') format = 'email';
    else if (c.kind === 'datetime') format = 'datetime';
    else if (c.kind === 'regex' && c.regex.source === '^\\d{4}-\\d{2}-\\d{2}$') format = 'date';
    else if (c.kind === 'regex' && c.regex.source.startsWith('^\\d{4}-\\d{2}-\\d{2}T')) format = 'datetime';
    else if (c.kind === 'regex') pattern = c.regex.source;
  }
  if (format) pattern = undefined;
  return { kind: 'text', max, min, multiline: !format && !pattern && max > 120, ...(format ? { format } : {}), ...(pattern ? { pattern } : {}) };
}

export function describeSchema(schema: Any): FieldDesc {
  const { schema: s, format } = unwrap(schema);
  if (s === mediaRef || (s instanceof z.ZodObject && 'src' in s.shape && 'alt' in s.shape)) return { kind: 'media' };
  if (s instanceof z.ZodString) return format ? { ...textOf(s), format, multiline: false } : textOf(s);
  if (s instanceof z.ZodNumber) {
    const d: Extract<FieldDesc, { kind: 'number' }> = { kind: 'number', int: false };
    for (const c of s._def.checks) {
      if (c.kind === 'min') d.min = c.value;
      if (c.kind === 'max') d.max = c.value;
      if (c.kind === 'int') d.int = true;
    }
    return d;
  }
  if (s instanceof z.ZodBoolean) return { kind: 'boolean' };
  if (s instanceof z.ZodEnum) return { kind: 'enum', options: [...s.options] };
  if (s instanceof z.ZodLiteral) return { kind: 'enum', options: [s.value] };
  if (s instanceof z.ZodArray) {
    return { kind: 'array', of: describeSchema(s.element), min: s._def.minLength?.value ?? 0, max: s._def.maxLength?.value ?? 50 };
  }
  if (s instanceof z.ZodDiscriminatedUnion) {
    const options: Record<string, ObjectDesc> = {};
    for (const o of s.options as z.ZodObject<z.ZodRawShape>[]) {
      const value = (o.shape[s.discriminator] as z.ZodLiteral<string>).value;
      const desc = describeSchema(o) as ObjectDesc;
      options[value] = { kind: 'object', fields: desc.fields.filter((f) => f.key !== s.discriminator) };
    }
    return { kind: 'union', discriminator: s.discriminator, options };
  }
  if (s instanceof z.ZodUnion) {
    const opts = (s.options as Any[]).map((o) => unwrap(o).schema);
    if (opts.every((o) => o instanceof z.ZodLiteral)) return { kind: 'enum', options: opts.map((o) => (o as z.ZodLiteral<string | number>).value) };
    // href: a site path or an http(s) URL.
    if (opts.every((o) => o instanceof z.ZodString)) return { ...textOf(opts[0] as z.ZodString), max: 2000, format: 'href' };
  }
  if (s instanceof z.ZodObject) {
    return {
      kind: 'object',
      fields: Object.entries(s.shape as Record<string, Any>).map(([key, child]) => {
        const { optional } = unwrap(child);
        return { key, label: fieldLabel(key), required: !optional, desc: describeSchema(child) };
      }),
    };
  }
  throw new Error(`describeSchema: unsupported ${s.constructor.name}`);
}

const SECTION_SCHEMAS = new Map<string, z.ZodObject<z.ZodRawShape>>(
  [...CONTENT_SECTIONS, layoutSection].map((s) => [(s.shape.type as z.ZodLiteral<string>).value, s as unknown as z.ZodObject<z.ZodRawShape>]),
);

export const SECTION_TYPES = [...SECTION_SCHEMAS.keys()];

export function variantsOf(type: string): readonly string[] {
  const own = (SECTION_VARIANTS as Record<string, readonly string[]>)[type];
  if (own) return own;
  const schema = SECTION_SCHEMAS.get(type);
  return schema ? ((schema.shape.variant as z.ZodEnum<[string, ...string[]]>).options as readonly string[]) : [];
}

/** Walk a dotted path with `[]` array steps (as VARIANT_LIMITS writes them) to a field. */
function fieldAt(root: ObjectDesc, path: string): ObjectField | null {
  let obj: ObjectDesc | null = root;
  let found: ObjectField | null = null;
  for (const part of path.split('.')) {
    const key = part.replace(/\[\d*\]$/, '');
    found = obj?.fields.find((f) => f.key === key) ?? null;
    if (!found) return null;
    let d: FieldDesc = found.desc;
    if (part.endsWith(']') && d.kind === 'array') d = d.of;
    obj = d.kind === 'object' ? d : null;
  }
  return found;
}

/** The content form for one section variant, with that variant's limits applied. */
export function sectionContentForm(type: string, variant: string): ObjectDesc {
  const schema = SECTION_SCHEMAS.get(type);
  if (!schema) throw new Error(`Unknown section type ${type}`);
  const form = structuredClone(describeSchema(schema.shape.content)) as ObjectDesc;
  for (const f of form.fields) {
    const origin = type === 'layout' ? 'design' : fieldOrigin(type, f.key);
    if (origin === 'design') continue;
    f.origin = origin;
    if (origin === 'staff') f.staffOnly = true;
  }
  const limit = VARIANT_LIMITS[`${type}.${variant}`] ?? {};
  for (const [path, max] of Object.entries(limit.text ?? {})) {
    const f = fieldAt(form, path);
    const d = f && (f.desc.kind === 'array' ? f.desc.of : f.desc);
    if (d?.kind === 'text') d.max = Math.min(d.max, max);
  }
  for (const path of limit.required ?? []) {
    const f = fieldAt(form, path);
    if (f) f.required = true;
  }
  for (const [path, [min, max]] of Object.entries(limit.count ?? {})) {
    const f = fieldAt(form, path);
    if (f?.desc.kind === 'array') Object.assign(f.desc, { min, max });
  }
  for (const [path, kinds] of Object.entries(limit.mediaKinds ?? {})) {
    const f = fieldAt(form, path);
    if (f?.desc.kind === 'media') f.desc.kinds = kinds;
  }
  return form;
}

/** An empty value that satisfies a field's shape, for "add item" and new sections. */
export function emptyValue(d: FieldDesc): unknown {
  switch (d.kind) {
    case 'text':
      return '';
    case 'number':
      return d.min ?? 0;
    case 'boolean':
      return false;
    case 'enum':
      return d.options[0];
    case 'media':
      return { src: '', alt: '' };
    case 'array':
      return Array.from({ length: d.min }, () => emptyValue(d.of));
    case 'union': {
      const [first, desc] = Object.entries(d.options)[0];
      return { [d.discriminator]: first, ...(emptyValue(desc) as object) };
    }
    case 'object':
      return Object.fromEntries(d.fields.filter((f) => f.required).map((f) => [f.key, emptyValue(f.desc)]));
  }
}

/**
 * Starting content for a new section: [bracketed] text and placeholder art,
 * which drafts may hold and publishing refuses (PW-106). Links, dates and
 * numbers are facts, so they start empty or at their minimum.
 */
const SUGGESTED_AMOUNTS = [10, 25, 50, 100, 250, 500];

export function placeholderValue(d: FieldDesc, label: string): unknown {
  switch (d.kind) {
    case 'text': {
      if (d.format === 'href') return '/';
      if (d.format) return '';
      const p = `[${label}]`;
      return p.length <= d.max ? p : `[${label.slice(0, Math.max(1, d.max - 2))}]`;
    }
    case 'media':
      return { src: 'placeholder:photo', alt: `[Describe the ${label.toLowerCase()}]`.slice(0, 200), ...(d.kinds ? { kind: d.kinds[0] } : {}) };
    case 'array': {
      const length = Math.max(d.min, d.of.kind === 'text' || d.of.kind === 'object' ? Math.min(1, d.max) : 0);
      // A list of numbers is a ladder of suggested amounts: ascending, never a fact.
      if (d.of.kind === 'number') return SUGGESTED_AMOUNTS.slice(0, length);
      return Array.from({ length }, (_, i) => placeholderValue(d.of, `${label.replace(/s$/, '')} ${i + 1}`));
    }
    case 'union': {
      const [first, desc] = Object.entries(d.options)[0];
      return { [d.discriminator]: first, ...(placeholderValue(desc, label) as object) };
    }
    case 'object':
      return Object.fromEntries(d.fields.filter((f) => f.required).map((f) => [f.key, placeholderValue(f.desc, f.label)]));
    default:
      return emptyValue(d);
  }
}

export function placeholderSection(type: string, variant: string): { type: string; variant: string; content: Record<string, unknown> } {
  return { type, variant, content: placeholderValue(sectionContentForm(type, variant), type) as Record<string, unknown> };
}
