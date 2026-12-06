'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { MarkedField } from '@campaignsites/site-components/src/editor';
import {
  annotatePreview,
  attachEditing,
  EDITOR_PREVIEW_CSS,
  SECTION_ATTR,
  SELECTED_ATTR,
  valueAtPath,
} from '@campaignsites/site-components/src/editor-bridge';

/**
 * PW-215: the live preview. The real page markup and stylesheet in a frame
 * that runs no scripts, at a real device width (a desktop is scaled down to
 * fit, not reflowed), with text editable where it stands and a toolbar over
 * the selected section.
 *
 * Re-renders swap the frame's <body> in place, so the scroll position holds
 * and nothing flashes; while a field is being edited they wait until it is done.
 */

export const DEVICES = {
  desktop: { label: 'Desktop', width: 1280 },
  tablet: { label: 'Tablet', width: 768 },
  mobile: { label: 'Mobile', width: 390 },
} as const;
export type Device = keyof typeof DEVICES;

export interface PreviewRender {
  /** previewDocument's output. */
  html: string;
  /** markedPage's output for the same page. */
  marked: { html: string; fields: Map<string, MarkedField> };
  sections: Array<{ content: unknown }>;
}

const headOf = (html: string) => html.slice(0, html.indexOf('<body'));

interface Props {
  render: PreviewRender | null;
  device: Device;
  selected: number;
  /** A click in the preview selected a section. */
  onSelect(index: number): void;
  onCommit(section: number, path: string, text: string): void;
  /** Shown over the selected section. */
  toolbar?: ReactNode;
}

export function PreviewPane({ render, device, selected, onSelect, onCommit, toolbar }: Props) {
  const frame = useRef<HTMLIFrameElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const loadedHead = useRef<string | null>(null);
  const shown = useRef<PreviewRender | null>(null);
  const pending = useRef<PreviewRender | null>(null);
  const editing = useRef(false);
  const detach = useRef<(() => void) | null>(null);
  const handlers = useRef({ onSelect, onCommit });
  handlers.current = { onSelect, onCommit };
  const selectedRef = useRef(selected);
  selectedRef.current = selected;

  const [boxWidth, setBoxWidth] = useState(0);
  const [bar, setBar] = useState<{ top: number; left: number; width: number } | null>(null);
  const [annotated, setAnnotated] = useState<{ fields: number; sections: boolean } | null>(null);

  const width = DEVICES[device].width;
  const scale = boxWidth ? Math.min(1, boxWidth / width) : 1;

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setBoxWidth(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const doc = () => (loadedHead.current !== null ? frame.current?.contentDocument ?? null : null);

  /** Where the toolbar goes: over the selected section, kept inside the visible frame. */
  const place = useCallback(() => {
    const d = doc();
    const el = d?.querySelector(`[${SECTION_ATTR}="${selectedRef.current}"]`);
    const view = box.current;
    if (!el || !view) return setBar(null);
    const r = el.getBoundingClientRect();
    const frameHeight = view.clientHeight;
    const offset = (view.clientWidth - width * scale) / 2;
    if (r.bottom * scale < 0 || r.top * scale > frameHeight) return setBar(null);
    setBar({ top: Math.min(Math.max(r.top * scale, 0), frameHeight - 44), left: offset + r.left * scale, width: r.width * scale });
  }, [scale, width]);

  const markSelected = useCallback((scroll: boolean) => {
    const d = doc();
    if (!d) return;
    for (const el of d.querySelectorAll(`[${SELECTED_ATTR}]`)) el.removeAttribute(SELECTED_ATTR);
    const el = d.querySelector(`[${SECTION_ATTR}="${selectedRef.current}"]`);
    if (!el) return;
    el.setAttribute(SELECTED_ATTR, '');
    if (scroll) {
      const win = d.defaultView!;
      const r = el.getBoundingClientRect();
      if (r.top < 0 || r.top > win.innerHeight - 80) win.scrollTo({ top: Math.max(0, r.top + win.scrollY - 16), behavior: 'smooth' });
    }
  }, []);

  // Listeners set once per frame load call the current versions.
  const placeRef = useRef(place);
  placeRef.current = place;

  const annotate = useCallback(() => {
    const d = doc();
    const r = shown.current;
    if (!d || !r) return;
    const result = annotatePreview(d, r.marked, (f) => valueAtPath(r.sections[f.section]?.content, f.path), r.sections.length);
    setAnnotated({ fields: result.fields.length, sections: result.sections });
    markSelected(false);
    place();
  }, [markSelected, place]);

  const apply = useCallback(
    (r: PreviewRender) => {
      const iframe = frame.current;
      if (!iframe) return;
      const d = doc();
      shown.current = r;
      if (!d || headOf(r.html) !== loadedHead.current) {
        loadedHead.current = null;
        iframe.srcdoc = r.html;
        return; // onLoad annotates
      }
      const parsed = new DOMParser().parseFromString(r.html, 'text/html');
      d.body.replaceWith(d.importNode(parsed.body, true));
      annotate();
    },
    [annotate],
  );

  const applyRef = useRef(apply);
  applyRef.current = apply;

  useEffect(() => {
    if (!render) return;
    if (editing.current) pending.current = render;
    else apply(render);
  }, [render, apply]);

  const onLoad = () => {
    const iframe = frame.current;
    const d = iframe?.contentDocument;
    if (!iframe || !d || !shown.current) return;
    loadedHead.current = headOf(shown.current.html);
    const style = d.createElement('style');
    style.setAttribute('data-cs-editor', '');
    style.textContent = EDITOR_PREVIEW_CSS;
    d.head.append(style);
    detach.current?.();
    detach.current = attachEditing(d, {
      onCommit: (s, p, t) => handlers.current.onCommit(s, p, t),
      onSelect: (i) => handlers.current.onSelect(i),
      onEditing: (on) => {
        editing.current = on;
        if (!on && pending.current) {
          const next = pending.current;
          pending.current = null;
          // After the commit's own render has been queued.
          setTimeout(() => applyRef.current(next), 0);
        }
      },
    });
    d.defaultView?.addEventListener('scroll', () => placeRef.current(), { passive: true });
    annotate();
  };

  useEffect(() => () => detach.current?.(), []);
  useEffect(() => {
    markSelected(true);
    place();
  }, [selected, markSelected, place]);
  useEffect(() => {
    // Placing waits for the frame to lay out at its new width.
    const t = setTimeout(place, 60);
    return () => clearTimeout(t);
  }, [device, scale, place]);

  return (
    <div className="space-y-1">
      <div ref={box} className="relative h-[78vh] overflow-hidden rounded-xl border border-gray-200 bg-gray-100">
        <iframe
          ref={frame}
          title="Page preview"
          sandbox="allow-same-origin"
          onLoad={onLoad}
          className="absolute top-0 block border-0 bg-white"
          style={{
            width,
            height: `calc(78vh / ${scale})`,
            left: boxWidth ? (boxWidth - width * scale) / 2 : 0,
            transform: scale < 1 ? `scale(${scale})` : undefined,
            transformOrigin: 'top left',
          }}
        />
        {toolbar && bar && (
          <div className="pointer-events-none absolute z-10 flex justify-end px-2" style={{ top: bar.top + 6, left: bar.left, width: bar.width }}>
            <div className="pointer-events-auto">{toolbar}</div>
          </div>
        )}
      </div>
      {annotated && (
        <p className="text-xs text-gray-500">
          {DEVICES[device].label}, {width}px{scale < 1 ? ` shown at ${Math.round(scale * 100)}%` : ''}.{' '}
          {annotated.fields > 0 ? 'Click text in the preview to edit it there; Enter keeps it, Esc puts it back.' : 'Edit this page’s text in the form.'}
        </p>
      )}
    </div>
  );
}
