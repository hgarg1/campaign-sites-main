/**
 * PW-215: the editor's hands on its preview.
 *
 * The preview iframe runs no scripts (sandbox without allow-scripts) and shows
 * the real page markup, so it looks exactly like the published page. The
 * editor reaches into it from outside (same origin): it finds the element
 * that shows each free-text field, using `markedPage`'s markers to tell which
 * is which, and lets staff edit that text where it stands. Clicks select a
 * section; nothing in the frame navigates or submits.
 *
 * Nothing here changes how the page renders: the attributes it sets have no
 * styles of their own, `contenteditable` is set only on the field being
 * edited (browsers style editable text slightly differently), and the editor
 * stylesheet adds outlines, which take no space.
 */
import type { MarkedField } from './editor';

export const FIELD_ATTR = 'data-cs-field';
export const SECTION_ATTR = 'data-cs-section';
export const SELECTED_ATTR = 'data-cs-selected';

/** Outlines only: they take no space, so the page lays out as published. */
export const EDITOR_PREVIEW_CSS = `
[${FIELD_ATTR}]{pointer-events:auto;cursor:text}
[${FIELD_ATTR}]:hover{outline:2px dashed rgba(37,99,235,.7);outline-offset:2px}
[${FIELD_ATTR}][contenteditable]{outline:2px solid #2563eb;outline-offset:2px;cursor:text}
[${SECTION_ATTR}]{cursor:pointer}
[${SELECTED_ATTR}]{outline:3px solid #2563eb;outline-offset:-3px}
`;

const MARKER = /^⟦(\d+:\d+)⟧$/;

/** The element-index chain from <body> to an element. */
function chainOf(el: Element, body: Element): number[] | null {
  const out: number[] = [];
  let node: Element | null = el;
  while (node && node !== body) {
    const parent: Element | null = node.parentElement;
    if (!parent) return null;
    out.unshift(Array.prototype.indexOf.call(parent.children, node));
    node = parent;
  }
  return node === body ? out : null;
}

function follow(body: Element, chain: number[]): Element | null {
  let node: Element | undefined = body;
  for (const i of chain) {
    node = node?.children[i];
    if (!node) return null;
  }
  return node ?? null;
}

const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

export interface AnnotateResult {
  /** Fields made editable in place, by `section|path`. */
  fields: string[];
  /** Whether each section's element was found (one element per section in <main>). */
  sections: boolean;
}

/**
 * Marks, in the preview document, the element of each field it shows whole
 * (its text is the field's text and nothing else), and each section's element.
 * `valueOf` gives a field's current text, to check the element shows exactly that.
 */
export function annotatePreview(
  doc: Document,
  marked: { html: string; fields: Map<string, MarkedField> },
  valueOf: (f: MarkedField) => unknown,
  sectionCount: number,
): AnnotateResult {
  const Parser = doc.defaultView?.DOMParser ?? DOMParser;
  const twin = new Parser().parseFromString(`<!doctype html><html><body>${marked.html}</body></html>`, 'text/html');
  const out: AnnotateResult = { fields: [], sections: false };

  for (const el of doc.querySelectorAll(`[${FIELD_ATTR}],[${SECTION_ATTR}]`)) {
    el.removeAttribute(FIELD_ATTR);
    el.removeAttribute(SECTION_ATTR);
  }

  const main = doc.querySelector('main#main');
  if (main && main.children.length === sectionCount) {
    Array.from(main.children).forEach((el, i) => el.setAttribute(SECTION_ATTR, String(i)));
    out.sections = true;
  }

  const walker = twin.createTreeWalker(twin.body, 4 /* NodeFilter.SHOW_TEXT */);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const m = MARKER.exec((node.nodeValue ?? '').trim());
    if (!m) continue;
    const field = marked.fields.get(`⟦${m[1]}⟧`);
    const holder = node.parentElement;
    if (!field || !holder || norm(holder.textContent) !== `⟦${m[1]}⟧`) continue;
    const chain = chainOf(holder, twin.body);
    const real = chain && follow(doc.body, chain);
    const value = valueOf(field);
    if (!real || real.tagName !== holder.tagName || typeof value !== 'string' || norm(real.textContent) !== norm(value)) continue;
    // The element shows the field and nothing else: text only, or text with the words the design
    // marks (PW-239), which are part of the same text. Editing is plain text; the mark returns on
    // the next render while its words are still in the headline.
    if (Array.from(real.children).some((c) => !c.matches('em.cs-mark') || c.children.length > 0)) continue;
    const key = `${field.section}|${field.path}`;
    real.setAttribute(FIELD_ATTR, key);
    out.fields.push(key);
  }
  return out;
}

export interface EditingHandlers {
  /** A field's new text, when it changed. */
  onCommit(section: number, path: string, text: string): void;
  /** A click in a section that did not start an edit. */
  onSelect(section: number): void;
  /** Editing started or ended: hold re-renders of the preview while it lasts. */
  onEditing?(editing: boolean): void;
}

/** Wires in-place editing and section selection into the preview. Returns a function that unwires it. */
export function attachEditing(doc: Document, handlers: EditingHandlers): () => void {
  let editing: HTMLElement | null = null;
  let original = '';

  const finish = (commit: boolean) => {
    const el = editing;
    if (!el) return;
    editing = null;
    const text = el.textContent ?? '';
    if (!commit) el.textContent = original;
    el.removeAttribute('contenteditable');
    handlers.onEditing?.(false);
    const [section, path] = (el.getAttribute(FIELD_ATTR) ?? '').split('|');
    if (commit && text.trim() !== original.trim() && path) handlers.onCommit(Number(section), path, text.trim());
  };

  const fieldOf = (t: EventTarget | null) => ((t as Element | null)?.closest?.(`[${FIELD_ATTR}]`) as HTMLElement | null) ?? null;

  const onMouseDown = (e: Event) => {
    const el = fieldOf(e.target);
    if (!el || el === editing) return;
    if (editing) finish(true);
    // Before the browser places the caret, so the click lands where it was aimed.
    editing = el;
    original = el.textContent ?? '';
    el.setAttribute('contenteditable', 'plaintext-only');
    handlers.onEditing?.(true);
  };
  const onClick = (e: Event) => {
    e.preventDefault();
    if (fieldOf(e.target)) return;
    const section = (e.target as Element | null)?.closest?.(`[${SECTION_ATTR}]`);
    if (section) handlers.onSelect(Number(section.getAttribute(SECTION_ATTR)));
  };
  const onKeyDown = (e: Event) => {
    const k = e as KeyboardEvent;
    if (!editing) return;
    if (k.key === 'Enter' || k.key === 'Escape') {
      k.preventDefault();
      const el = editing;
      finish(k.key === 'Enter');
      el.blur();
    }
  };
  const onFocusOut = (e: Event) => {
    if (editing && e.target === editing) finish(true);
  };
  const onSubmit = (e: Event) => e.preventDefault();

  doc.addEventListener('mousedown', onMouseDown, true);
  doc.addEventListener('click', onClick, true);
  doc.addEventListener('keydown', onKeyDown, true);
  doc.addEventListener('focusout', onFocusOut, true);
  doc.addEventListener('submit', onSubmit, true);
  return () => {
    doc.removeEventListener('mousedown', onMouseDown, true);
    doc.removeEventListener('click', onClick, true);
    doc.removeEventListener('keydown', onKeyDown, true);
    doc.removeEventListener('focusout', onFocusOut, true);
    doc.removeEventListener('submit', onSubmit, true);
  };
}

/** The value at a content path such as `items[2].title`. */
export function valueAtPath(content: unknown, path: string): unknown {
  const parts = path.match(/[^.[\]]+|\[\d+\]/g) ?? [];
  let node: unknown = content;
  for (const part of parts) {
    if (node === null || typeof node !== 'object') return undefined;
    node = (node as Record<string, unknown>)[part.startsWith('[') ? Number(part.slice(1, -1)) : part];
  }
  return node;
}
