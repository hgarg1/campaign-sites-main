// @vitest-environment jsdom
/**
 * PW-215: in-place editing on the preview. The editor finds the element that
 * shows each field in the real page markup and edits it there; doing so
 * leaves the markup as rendered.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { pageSection, siteSpec, type PageSection } from '@campaignsites/site-spec';
import { markedPage, previewDocument } from '../src/editor';
import { annotatePreview, attachEditing, FIELD_ATTR, SECTION_ATTR, valueAtPath } from '../src/editor-bridge';
import { sampleLayouts, sampleSections, sampleSite, SAMPLE } from '../src/fixtures';

const samples = { ...sampleSections('DEMOCRAT'), ...Object.fromEntries(Object.entries(sampleLayouts()).map(([k, v]) => [`layout.${k}`, v])) };
const context = { today: SAMPLE.today };

function load(sections: PageSection[]) {
  const spec = siteSpec.parse(sampleSite('DEMOCRAT', sections));
  const page = spec.pages[0];
  const html = previewDocument(spec, page, { stylesheet: '/site.css', context });
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const marked = markedPage(spec, page, { context });
  const before = doc.body.innerHTML;
  const result = annotatePreview(doc, marked, (f) => valueAtPath(page.sections[f.section].content, f.path), page.sections.length);
  return { doc, page, result, before };
}
const strip = (html: string) => html.replace(new RegExp(` (${FIELD_ATTR}|${SECTION_ATTR})="[^"]*"`, 'g'), '');

const all = Object.keys(samples).map((k) => pageSection.parse(samples[k]));
// A page holds at most 16 sections.
const chunks = Array.from({ length: Math.ceil(all.length / 16) }, (_, i) => all.slice(i * 16, i * 16 + 16));

describe.each(chunks.map((c, i) => [i + 1, c] as const))('annotatePreview, gallery page %i', (_n, sections) => {
  const { doc, page, result, before } = load(sections);

  it('finds every section’s element', () => {
    expect(result.sections).toBe(true);
    expect(doc.querySelectorAll(`[${SECTION_ATTR}]`)).toHaveLength(sections.length);
  });

  it('leaves the rendered markup as it was, attributes aside', () => {
    expect(strip(doc.body.innerHTML)).toBe(before);
  });

  it('makes the headings and headlines editable in place, each showing its field’s text', () => {
    const missing: string[] = [];
    page.sections.forEach((s, i) => {
      for (const key of ['heading', 'headline']) {
        const v = (s.content as Record<string, unknown>)[key];
        if (typeof v === 'string' && v.trim() && !result.fields.includes(`${i}|${key}`)) missing.push(`${s.type}.${s.variant}.${key}`);
      }
    });
    expect(missing).toEqual([]);
    for (const el of doc.querySelectorAll(`[${FIELD_ATTR}]`)) {
      const [i, path] = el.getAttribute(FIELD_ATTR)!.split('|');
      expect(el.textContent!.trim()).toBe(String(valueAtPath(page.sections[Number(i)].content, path)).trim());
    }
    // Most free text, not only headings.
    expect(result.fields.length).toBeGreaterThan(sections.length * 2);
  });
});

describe('attachEditing', () => {
  let doc: Document;
  const onCommit = vi.fn();
  const onSelect = vi.fn();
  const onEditing = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
    doc = load([pageSection.parse(samples['hero.statement']), pageSection.parse(samples['issues.cardGrid'])]).doc;
    attachEditing(doc, { onCommit, onSelect, onEditing });
  });
  const headline = () => doc.querySelector<HTMLElement>(`[${FIELD_ATTR}="0|headline"]`)!;
  const fire = (el: Element, type: string, init: object = {}) => {
    const Ctor = type.startsWith('key') ? KeyboardEvent : type === 'focusout' ? FocusEvent : MouseEvent;
    const e = new Ctor(type, { bubbles: true, cancelable: true, ...init });
    el.dispatchEvent(e);
    return e;
  };

  it('edits a field where it stands and commits on Enter', () => {
    fire(headline(), 'mousedown');
    expect(headline().getAttribute('contenteditable')).toBe('plaintext-only');
    expect(onEditing).toHaveBeenLastCalledWith(true);
    headline().textContent = '  Straight answers.  ';
    expect(fire(headline(), 'keydown', { key: 'Enter' }).defaultPrevented).toBe(true);
    expect(onCommit).toHaveBeenCalledWith(0, 'headline', 'Straight answers.');
    expect(headline().hasAttribute('contenteditable')).toBe(false);
    expect(onEditing).toHaveBeenLastCalledWith(false);
  });

  it('puts the text back on Escape, and commits nothing unchanged', () => {
    const was = headline().textContent;
    fire(headline(), 'mousedown');
    headline().textContent = 'Something else';
    fire(headline(), 'keydown', { key: 'Escape' });
    expect(headline().textContent).toBe(was);
    fire(headline(), 'mousedown');
    fire(headline(), 'focusout');
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('commits when focus leaves the field', () => {
    fire(headline(), 'mousedown');
    headline().textContent = 'New words';
    fire(headline(), 'focusout');
    expect(onCommit).toHaveBeenCalledWith(0, 'headline', 'New words');
  });

  it('selects the section a click lands in, and never follows a link', () => {
    const link = doc.querySelector(`[${SECTION_ATTR}="1"] a`) ?? doc.querySelector(`[${SECTION_ATTR}="1"]`)!;
    const e = fire(link, 'click');
    expect(e.defaultPrevented).toBe(true);
    expect(onSelect).toHaveBeenCalledWith(1);
    // A click inside a field edits it; it does not reselect.
    fire(headline(), 'click');
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});
