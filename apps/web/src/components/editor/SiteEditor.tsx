'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLeaveGuard } from '@/components/tenant/shared/LeaveGuard';
import {
  AI_ACTION_LABELS,
  checkComposition,
  DIRECTIONS,
  IMAGE_TREATMENTS,
  fieldLabel,
  pageSection,
  placeholderSection,
  sectionContentForm,
  SECTION_TYPES,
  siteSpec,
  specComposition,
  variantsOf,
  withSlotTexts,
  type PageSection,
  type SectionAiAction,
  type SiteSpec,
} from '@campaignsites/site-spec';
import { AiActions, type AiRun } from './AiActions';
import { FieldEditor, type FieldContext } from './FieldEditor';
import { sectionErrors } from './paths';
import { DEVICES, PreviewPane, type Device, type PreviewRender } from './PreviewPane';
import { useHistory } from './useHistory';
import { UpgradePrompt } from '@/components/tenant/billing/UpgradePrompt';
import { refusalOf, responseError, type PlanRefusal } from '@/lib/billing/refusal-client';

/**
 * PW-115: the section editor. Pages on the left, the selected section's form
 * in the middle, a live preview rendered with the real site components on the
 * right. Saving goes through the same validation as the server.
 *
 * PW-215 (v2): text is edited in place on the preview too; sections are
 * dragged to reorder; the selected section has a toolbar on the preview with
 * its variant and AI actions; the preview shows desktop, tablet and phone
 * widths; every change can be undone and redone. AI actions rewrite one
 * section on the server (metered, logged, audited) and come back as an edit.
 * Saving stores the draft; it reaches the site only through publish, which
 * assembles, audits and releases it.
 */

type Obj = Record<string, unknown>;
interface PageRow {
  id: string;
  path: string;
  title: string;
  content: Obj | null;
  seo: Obj | null;
}
interface Lock {
  direction?: string;
  brand?: string;
  accent?: string;
  sourceOrgName: string;
}
interface EditorData {
  website: { id: string; name: string; slug: string };
  draft: Obj & { theme: Obj };
  pages: PageRow[];
  lock: Lock | null;
  mediaBase: string;
  /** ADD-13: component keys scoped to other organizations; a key without a dot is a whole type. */
  unavailable?: string[];
}
interface PageEdit {
  title: string;
  slug: string;
  navLabel: string;
  hideFromNav: boolean;
  description: string;
  sections: Obj[];
}
interface Issue {
  path: string;
  message: string;
}
type EditorModule = typeof import('@campaignsites/site-components/src/editor');

interface AiNote {
  tone: 'ok' | 'error';
  text: string;
  warnings?: Array<{ path: string; message: string }>;
  /** BILL-8: the plan refused the action (AI budget used, or the plan lapsed). */
  refusal?: { value: PlanRefusal; orgId: string };
}

const STYLESHEET = `/site-preview/site.css?v=${process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA?.slice(0, 8) ?? 'dev'}`;
const btn = 'rounded border border-gray-300 px-2 py-1 text-xs text-gray-700 hover:bg-gray-50 disabled:opacity-40';
const input = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand';

const slugOf = (path: string) => path.replace(/^\/+|\/+$/g, '');
const toEdit = (p: PageRow): PageEdit => ({
  title: p.title,
  slug: slugOf(p.path),
  navLabel: typeof p.content?.navLabel === 'string' ? p.content.navLabel : '',
  hideFromNav: p.content?.hideFromNav === true,
  description: typeof p.seo?.description === 'string' ? p.seo.description : '',
  sections: Array.isArray(p.content?.sections) ? (p.content!.sections as Obj[]) : [],
});

const DEFAULT_CHROME = {
  header: { variant: 'solid', nav: [] },
  mobileDonateBar: { enabled: true, label: 'Donate' },
  footer: { variant: 'standard', paidForBy: '', disclaimers: [], links: [], socials: [] },
};

/**
 * A spec for the preview: valid sections only, preview-only placeholders for missing facts.
 * `shownIndexes` maps the current page's preview sections to their places in the edit.
 */
function previewSpec(data: EditorData, pageId: string, edit: PageEdit, theme: Obj): { spec: SiteSpec | null; skipped: number; shownIndexes: number[] } {
  const draft = data.draft;
  const site = { name: data.website.name, candidateName: '[Candidate name]', office: '[Office sought]', locale: 'en-US', ...((draft.site as Obj) ?? {}) };
  const chrome = structuredClone((draft.chrome as Obj) ?? DEFAULT_CHROME) as typeof DEFAULT_CHROME;
  if (!chrome.footer?.paidForBy) chrome.footer = { ...chrome.footer, paidForBy: '[Paid for by: add it in Compliance settings]' };
  let skipped = 0;
  let shownIndexes: number[] = [];
  const pages = data.pages
    .map((p) => {
      const e = p.id === pageId ? edit : toEdit(p);
      const valid = e.sections.filter((s) => pageSection.safeParse(s).success);
      if (p.id === pageId) {
        skipped = e.sections.length - valid.length;
        shownIndexes = e.sections.flatMap((s, i) => (pageSection.safeParse(s).success ? [i] : []));
      }
      return {
        id: p.id,
        slug: e.slug,
        title: e.title || 'Untitled',
        ...(e.navLabel ? { navLabel: e.navLabel } : {}),
        ...(e.hideFromNav ? { hideFromNav: true } : {}),
        sections: valid,
      };
    })
    .filter((p) => p.sections.length > 0 || p.id === pageId)
    .sort((a, b) => (a.slug === '' ? -1 : b.slug === '' ? 1 : a.slug.localeCompare(b.slug)));
  const current = pages.find((p) => p.id === pageId);
  if (!current || current.sections.length === 0) return { spec: null, skipped, shownIndexes };
  const parsed = siteSpec.safeParse({
    version: 1,
    site,
    theme,
    chrome,
    integrations: draft.integrations ?? {},
    pages: pages.map(({ id: _id, ...p }) => p),
  });
  return { spec: parsed.success ? parsed.data : null, skipped, shownIndexes };
}

export function SiteEditor({ orgId, websiteId }: { orgId: string; websiteId: string }) {
  const apiBase = `/api/tenant/${orgId}/websites/${websiteId}`;
  const [data, setData] = useState<EditorData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pageId, setPageId] = useState<string | null>(null);
  const history = useHistory<PageEdit>();
  const edit = history.value;
  /** The page as it is now, for work that finishes later (an AI action). */
  const latest = useRef<PageEdit | null>(null);
  latest.current = edit;
  const [saved, setSaved] = useState<PageEdit | null>(null);
  const dirty = useMemo(() => !!edit && !!saved && JSON.stringify(edit) !== JSON.stringify(saved), [edit, saved]);
  const [selected, setSelected] = useState(0);
  const [theme, setTheme] = useState<Obj | null>(null);
  const [themeDirty, setThemeDirty] = useState(false);
  // Unsaved sections or theme are not lost by a click on another tab or link.
  useLeaveGuard(dirty || themeDirty);
  const [tab, setTab] = useState<'sections' | 'page' | 'theme'>('sections');
  const [serverIssues, setServerIssues] = useState<Issue[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [mod, setMod] = useState<EditorModule | null>(null);
  const [preview, setPreview] = useState<PreviewRender | null>(null);
  const [device, setDevice] = useState<Device>('desktop');
  const [dragging, setDragging] = useState<{ from: number; over: number } | null>(null);
  const [aiBusy, setAiBusy] = useState<{ index: number; action: SectionAiAction } | null>(null);
  const [aiNote, setAiNote] = useState<AiNote | null>(null);
  const [adding, setAdding] = useState<{ type: string; variant: string } | null>(null);
  const [switching, setSwitching] = useState<{ index: number; to: string; hidden: string[] | null; issues: Issue[] } | null>(null);
  const today = useRef(new Date().toISOString().slice(0, 10));
  /** The variants this organization may add (ADD-13). */
  const offeredVariants = (type: string) => {
    const off = data?.unavailable ?? [];
    return off.includes(type) ? [] : variantsOf(type).filter((v) => !off.includes(`${type}.${v}`));
  };

  const load = useCallback(async () => {
    try {
      const res = await fetch(`${apiBase}/editor`);
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || `HTTP ${res.status}`);
      setData(d);
      setTheme(d.draft.theme);
      const first = d.pages.find((p: PageRow) => p.path === '/') ?? d.pages[0];
      if (first) {
        setPageId(first.id);
        history.reset(toEdit(first));
        setSaved(toEdit(first));
      }
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Could not load the editor');
    }
  }, [apiBase]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    load();
    import('@campaignsites/site-components/src/editor').then(setMod).catch(() => setLoadError('Could not load the preview'));
  }, [load]);

  const errors = useMemo(() => (edit ? edit.sections.map(sectionErrors) : []), [edit]);
  const errorCount = errors.reduce((n, e) => n + Object.keys(e).length, 0);
  const built = useMemo(
    () => (data && pageId && edit && theme ? previewSpec(data, pageId, edit, theme) : { spec: null, skipped: 0, shownIndexes: [] as number[] }),
    [data, pageId, edit, theme],
  );

  // Re-render the preview a moment after typing stops.
  useEffect(() => {
    if (!mod || !built.spec || !edit) return;
    const t = setTimeout(() => {
      const page = built.spec!.pages.find((p) => p.slug === edit.slug);
      if (!page) return;
      try {
        const context = { mediaBase: data!.mediaBase, today: today.current };
        setPreview({
          html: mod.previewDocument(built.spec!, page, { stylesheet: STYLESHEET, context }),
          marked: mod.markedPage(built.spec!, page, { context }),
          sections: page.sections,
        });
      } catch {
        /* keep the last good preview */
      }
    }, 250);
    return () => clearTimeout(t);
  }, [mod, built, edit, data]);

  // PW-214: the designers' composition rules, as suggestions; staff may break them.
  const designNotes = useMemo(() => {
    const page = built.spec?.pages.find((p) => p.slug === edit?.slug);
    if (!page) return [];
    return checkComposition(specComposition({ pages: [page] })).map((i) => {
      const at = /sections\[(\d+)\]/.exec(i.path);
      const s = at ? page.sections[Number(at[1])] : undefined;
      return { key: `${i.rule}:${i.path}`, where: s ? `Section ${Number(at![1]) + 1} (${fieldLabel(s.type)})` : 'This page', message: i.message };
    });
  }, [built.spec, edit?.slug]);

  const section = edit?.sections[selected] as PageSection | undefined;
  const hidden = useMemo(() => {
    if (!mod || !built.spec || !section || !SECTION_TYPES.includes(section.type)) return new Set<string>();
    return mod.unusedFields(built.spec, section.type, section.variant) ?? new Set<string>();
  }, [mod, built.spec, section?.type, section?.variant]); // eslint-disable-line react-hooks/exhaustive-deps

  // Undo and redo from the keyboard, except inside a form field (which has its own).
  const { undo, redo } = history;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.closest('input, textarea, select') || t.isContentEditable)) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) undo();
      else if ((key === 'z' && e.shiftKey) || key === 'y') redo();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo]);

  if (loadError) return <p className="text-sm text-red-700">{loadError}</p>;
  if (!data || !edit || !theme) return <p className="text-sm text-gray-500">Loading the editor…</p>;

  /** One change to the page; `group` merges quick successive changes (typing) into one undo step. */
  const update = (next: Partial<PageEdit>, group?: string) => {
    history.set({ ...edit, ...next }, group);
    setStatus(null);
  };
  const setSections = (sections: Obj[], group?: string) => update({ sections }, group);
  /** Moves a section, and the selection with it. */
  const reorder = (from: number, to: number) => {
    if (from === to || to < 0 || to >= edit.sections.length) return;
    const s = [...edit.sections];
    const [moved] = s.splice(from, 1);
    s.splice(to, 0, moved);
    setSections(s);
    setSelected(to);
  };
  const move = (i: number, d: number) => reorder(i, i + d);
  const selectSection = (i: number) => {
    setSelected(i);
    setTab('sections');
  };
  const discard = () => {
    const p = data.pages.find((x) => x.id === pageId);
    if (p) {
      history.reset(toEdit(p));
      setSaved(toEdit(p));
    }
  };

  /** A field edited in place on the preview (its section by preview index). */
  const commitInline = (shown: number, path: string, text: string) => {
    const index = built.shownIndexes[shown];
    const target = edit.sections[index];
    if (target === undefined) return;
    setSections(edit.sections.map((x, i) => (i === index ? { ...x, content: withSlotTexts(x.content, [{ path }], [text]) } : x)));
    setSelected(index);
  };

  const runAi = async (index: number, { action, locale }: AiRun) => {
    const section = edit.sections[index];
    setAiBusy({ index, action });
    setAiNote(null);
    try {
      const res = await fetch(`${apiBase}/editor/ai`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pageId, section, action, ...(locale ? { locale } : {}) }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw responseError(d, res.status, 'The AI action failed. Try again.');
      if (!d.changed?.length) {
        setAiNote({ tone: 'ok', text: `${AI_ACTION_LABELS[action]}: no changes suggested.` });
        return;
      }
      // Applied to the page as it is now, not as it was when the action started; the section is
      // found by position, so it must still be the same one, unchanged.
      const now = latest.current;
      if (!now || now.sections[index] !== section) {
        setAiNote({ tone: 'error', text: `${AI_ACTION_LABELS[action]}: the section changed while the AI was working, so its version was not applied. Run it again.` });
        return;
      }
      history.set({ ...now, sections: now.sections.map((x, i) => (i === index ? d.section : x)) });
      setSelected(index);
      setAiNote({
        tone: 'ok',
        text: `${AI_ACTION_LABELS[action]}: ${d.changed.length} ${d.changed.length === 1 ? 'text' : 'texts'} rewritten. Review them in the preview; Undo puts them back. Nothing is saved until you save.`,
        warnings: d.warnings,
      });
    } catch (e) {
      const refused = refusalOf(e);
      setAiNote(
        refused
          ? { tone: 'error', text: refused.error, refusal: { value: refused, orgId } }
          : { tone: 'error', text: e instanceof Error && e.message !== 'Failed to fetch' ? e.message : 'Check your connection and try again.' },
      );
    } finally {
      setAiBusy(null);
    }
  };

  const requestVariant = (index: number, to: string) => {
    const s = edit.sections[index] as PageSection;
    const report = mod && built.spec ? mod.variantSwitchReport(built.spec, s, to) : { hidden: null, issues: [] };
    if ((report.hidden && report.hidden.length === 0) && report.issues.length === 0) {
      setSections(edit.sections.map((x, i) => (i === index ? { ...x, variant: to } : x)));
      return;
    }
    setSwitching({ index, to, hidden: report.hidden, issues: report.issues });
  };

  const save = async () => {
    setSaving(true);
    setServerIssues([]);
    setStatus(null);
    try {
      const res = await fetch(`${apiBase}/pages/${pageId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: edit.title,
          ...(edit.slug !== '' || data.pages.find((p) => p.id === pageId)?.path === '/' ? { slug: edit.slug } : {}),
          navLabel: edit.navLabel.trim() ? edit.navLabel : null,
          hideFromNav: edit.hideFromNav,
          description: edit.description.trim() ? edit.description : null,
          sections: edit.sections,
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setServerIssues(d.issues ?? []);
        throw new Error(d.error || `HTTP ${res.status}`);
      }
      setData({ ...data, pages: data.pages.map((p) => (p.id === pageId ? d : p)) });
      setSaved(edit);
      setStatus('Saved');
    } catch (e) {
      setStatus(e instanceof Error ? e.message : 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  const saveTheme = async () => {
    setSaving(true);
    setStatus(null);
    try {
      const res = await fetch(`${apiBase}/theme`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(theme) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || `HTTP ${res.status}`);
      setTheme(d.theme);
      setData({ ...data, draft: { ...data.draft, theme: d.theme } });
      setThemeDirty(false);
      setStatus('Theme saved');
    } catch (e) {
      setStatus(e instanceof Error ? e.message : 'Could not save the theme');
    } finally {
      setSaving(false);
    }
  };

  const ctx: FieldContext = { errors: errors[selected] ?? {}, apiBase, mediaBase: data.mediaBase, hidden };
  const lock = data.lock;
  const label = (s: Obj) => `${fieldLabel(String(s.type))} · ${fieldLabel(String(s.variant))}`;

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-[220px_minmax(380px,1fr)_minmax(420px,1.2fr)]">
      {/* Pages and sections */}
      <nav aria-label="Pages and sections" className="space-y-4">
        <div className="rounded-xl border border-gray-200 bg-white p-3">
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">Pages</h2>
          <ul className="space-y-1">
            {[...data.pages].sort((a, b) => (a.path === '/' ? -1 : b.path === '/' ? 1 : a.path.localeCompare(b.path))).map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  disabled={dirty && p.id !== pageId}
                  title={dirty && p.id !== pageId ? 'Save or discard changes first' : undefined}
                  onClick={() => {
                    setPageId(p.id);
                    history.reset(toEdit(p));
                    setSaved(toEdit(p));
                    setSelected(0);
                    setServerIssues([]);
                    setAiNote(null);
                  }}
                  aria-current={p.id === pageId ? 'page' : undefined}
                  className={`w-full rounded px-2 py-1 text-left text-sm disabled:opacity-40 ${p.id === pageId ? 'bg-brand-50 font-medium text-gray-900' : 'text-gray-700 hover:bg-gray-50'}`}
                >
                  {p.title} <span className="text-xs text-gray-400">{p.path}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
        <div className="rounded-xl border border-gray-200 bg-white p-3">
          <h2 className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-500">Sections</h2>
          <p className="mb-2 text-xs text-gray-500">Drag to reorder, or use the arrows.</p>
          <ol className="space-y-1">
            {edit.sections.map((s, i) => (
              <li
                key={i}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', String(i));
                  setDragging({ from: i, over: i });
                }}
                onDragOver={(e) => {
                  if (!dragging) return;
                  e.preventDefault();
                  if (dragging.over !== i) setDragging({ ...dragging, over: i });
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragging) reorder(dragging.from, i);
                  setDragging(null);
                }}
                onDragEnd={() => setDragging(null)}
                className={`cursor-grab rounded border px-2 py-1 ${i === selected ? 'border-brand bg-brand-50' : 'border-transparent'} ${dragging && dragging.over === i && dragging.from !== i ? (dragging.from < i ? 'border-b-brand border-b-2' : 'border-t-brand border-t-2') : ''} ${dragging?.from === i ? 'opacity-50' : ''}`}
              >
                <button type="button" onClick={() => selectSection(i)} className="block w-full text-left text-sm text-gray-800">
                  <span aria-hidden="true" className="mr-1 text-gray-400">⠿</span>
                  {label(s)}
                  {Object.keys(errors[i] ?? {}).length > 0 && <span className="ml-1 text-xs text-red-700">({Object.keys(errors[i]).length} to fix)</span>}
                </button>
                {i === selected && (
                  <div className="mt-1 flex gap-1">
                    <button type="button" className={btn} disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move section up">↑</button>
                    <button type="button" className={btn} disabled={i === edit.sections.length - 1} onClick={() => move(i, 1)} aria-label="Move section down">↓</button>
                    <button
                      type="button"
                      className={btn}
                      disabled={edit.sections.length <= 1}
                      onClick={() => {
                        setSections(edit.sections.filter((_, j) => j !== i));
                        setSelected(Math.max(0, i - 1));
                      }}
                    >
                      Remove
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ol>
          {adding ? (
            <div className="mt-3 space-y-2">
              <select aria-label="Section type" className={input} value={adding.type} onChange={(e) => setAdding({ type: e.target.value, variant: offeredVariants(e.target.value)[0] })}>
                {SECTION_TYPES.filter((t) => offeredVariants(t).length > 0).map((t) => (
                  <option key={t} value={t}>{fieldLabel(t)}</option>
                ))}
              </select>
              <select aria-label="Variant" className={input} value={adding.variant} onChange={(e) => setAdding({ ...adding, variant: e.target.value })}>
                {offeredVariants(adding.type).map((v) => (
                  <option key={v} value={v}>{fieldLabel(v)}</option>
                ))}
              </select>
              <div className="flex gap-2">
                <button
                  type="button"
                  className={btn}
                  disabled={edit.sections.length >= 16}
                  onClick={() => {
                    setSections([...edit.sections, placeholderSection(adding.type, adding.variant)]);
                    setSelected(edit.sections.length);
                    setAdding(null);
                  }}
                >
                  Add
                </button>
                <button type="button" className={btn} onClick={() => setAdding(null)}>Cancel</button>
              </div>
            </div>
          ) : (
            <button type="button" className={`${btn} mt-3`} disabled={edit.sections.length >= 16} onClick={() => {
                const t = SECTION_TYPES.find((x) => offeredVariants(x).length > 0);
                if (t) setAdding({ type: t, variant: offeredVariants(t)[0] });
              }}>
              Add section
            </button>
          )}
        </div>
      </nav>

      {/* Forms */}
      <div className="space-y-4">
        <div className="flex gap-1 border-b border-gray-200" role="tablist">
          {(['sections', 'page', 'theme'] as const).map((t) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`px-3 py-2 text-sm ${tab === t ? 'border-b-2 border-brand font-medium text-gray-900' : 'text-gray-500'}`}>
              {t === 'sections' ? 'Section' : t === 'page' ? 'Page' : 'Theme'}
            </button>
          ))}
        </div>

        {tab === 'sections' && section && (
          <div className="rounded-xl border border-gray-200 bg-white p-4" role="tabpanel">
            <div className="mb-4 flex items-end gap-2">
              <div className="flex-1">
                <label htmlFor="variant" className="mb-1 block text-sm font-medium text-gray-700">{fieldLabel(section.type)} variant</label>
                <select id="variant" className={input} value={section.variant} onChange={(e) => requestVariant(selected, e.target.value)}>
                  {[...new Set([section.variant, ...offeredVariants(section.type)])].map((v) => (
                    <option key={v} value={v}>{fieldLabel(v)}</option>
                  ))}
                </select>
              </div>
              <AiActions
                section={section}
                siteLocale={String((data.draft.site as Obj | undefined)?.locale ?? 'en-US')}
                busy={aiBusy?.action ?? null}
                onRun={(run) => runAi(selected, run)}
              />
            </div>
            {aiNote && <AiNoteView note={aiNote} onClose={() => setAiNote(null)} />}
            {ctx.errors[''] && <p className="mb-3 text-sm text-red-700">{ctx.errors['']}</p>}
            <FieldEditor
              desc={sectionContentForm(section.type, section.variant)}
              value={section.content}
              onChange={(content) => setSections(edit.sections.map((s, i) => (i === selected ? { ...s, content } : s)), `content:${selected}`)}
              path=""
              label="Content"
              ctx={ctx}
            />
          </div>
        )}

        {tab === 'page' && (
          <div className="space-y-3 rounded-xl border border-gray-200 bg-white p-4" role="tabpanel">
            {(
              [
                ['title', 'Title', 70],
                ['navLabel', 'Menu label (optional)', 24],
                ['description', 'Search description (optional)', 160],
              ] as const
            ).map(([k, l, max]) => (
              <div key={k}>
                <div className="mb-1 flex justify-between">
                  <label htmlFor={`page-${k}`} className="text-sm font-medium text-gray-700">{l}</label>
                  <span className={`text-xs tabular-nums ${edit[k].length > max ? 'font-semibold text-red-700' : 'text-gray-400'}`}>{edit[k].length}/{max}</span>
                </div>
                <input id={`page-${k}`} className={input} value={edit[k]} onChange={(e) => update({ [k]: e.target.value }, `page:${k}`)} />
              </div>
            ))}
            {edit.slug !== '' && (
              <div>
                <label htmlFor="page-slug" className="mb-1 block text-sm font-medium text-gray-700">Address</label>
                <div className="flex items-center gap-1 text-sm text-gray-500">
                  /<input id="page-slug" className={input} value={edit.slug} onChange={(e) => update({ slug: e.target.value }, 'page:slug')} />
                </div>
              </div>
            )}
            {edit.slug !== '' && (
              <label className="flex items-center gap-2 text-sm text-gray-700">
                <input type="checkbox" checked={edit.hideFromNav} onChange={(e) => update({ hideFromNav: e.target.checked })} />
                Leave this page out of the menu
              </label>
            )}
          </div>
        )}

        {tab === 'theme' && (
          <div className="space-y-3 rounded-xl border border-gray-200 bg-white p-4" role="tabpanel">
            {lock && <p className="rounded bg-gray-50 p-2 text-sm text-gray-700">{lock.sourceOrgName} sets {[lock.direction && 'the design direction', (lock.brand || lock.accent) && 'the brand colors'].filter(Boolean).join(' and ')} for its campaigns.</p>}
            <div>
              <label htmlFor="theme-direction" className="mb-1 block text-sm font-medium text-gray-700">Design direction</label>
              <select id="theme-direction" className={input} disabled={!!lock?.direction} value={String(theme.direction)} onChange={(e) => { setTheme({ ...theme, direction: e.target.value }); setThemeDirty(true); }}>
                {DIRECTIONS.map((d) => (
                  <option key={d} value={d}>{fieldLabel(d)}</option>
                ))}
              </select>
            </div>
            <div className="flex gap-6">
              {(['brand', 'accent'] as const).map((k) => (
                <div key={k}>
                  <label htmlFor={`theme-${k}`} className="mb-1 block text-sm font-medium text-gray-700">{fieldLabel(k)}</label>
                  <input id={`theme-${k}`} type="color" disabled={!!lock?.[k]} value={String(theme[k])} onChange={(e) => { setTheme({ ...theme, [k]: e.target.value }); setThemeDirty(true); }} className="h-9 w-16 rounded border border-gray-300 disabled:opacity-50" />
                </div>
              ))}
            </div>
            <div>
              <label htmlFor="theme-treatment" className="mb-1 block text-sm font-medium text-gray-700">Photo treatment</label>
              <select id="theme-treatment" className={input} value={String(theme.imageTreatment ?? 'natural')} onChange={(e) => { setTheme({ ...theme, imageTreatment: e.target.value }); setThemeDirty(true); }}>
                {IMAGE_TREATMENTS.map((t) => (
                  <option key={t} value={t}>{fieldLabel(t)}</option>
                ))}
              </select>
            </div>
            <label className="flex items-center gap-2 text-sm text-gray-700">
              <input type="checkbox" checked={theme.allowDark === true} onChange={(e) => { setTheme({ ...theme, allowDark: e.target.checked }); setThemeDirty(true); }} />
              Follow visitors&apos; dark-mode setting
            </label>
            <button type="button" onClick={saveTheme} disabled={!themeDirty || saving} className="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50">
              Save theme
            </button>
          </div>
        )}

        <div className="sticky bottom-0 flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3">
          <div className="flex gap-1" role="group" aria-label="History">
            <button type="button" className={btn} disabled={!history.canUndo} onClick={history.undo} title="Undo (Ctrl+Z)" aria-label="Undo">↶ Undo</button>
            <button type="button" className={btn} disabled={!history.canRedo} onClick={history.redo} title="Redo (Ctrl+Shift+Z)" aria-label="Redo">↷ Redo</button>
          </div>
          <button type="button" onClick={save} disabled={!dirty || saving || errorCount > 0} className="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50">
            {saving ? 'Saving…' : 'Save page'}
          </button>
          {dirty && (
            <button type="button" className={btn} onClick={discard}>
              Discard changes
            </button>
          )}
          {errorCount > 0 && <span className="text-sm text-red-700">{errorCount} {errorCount === 1 ? 'field needs' : 'fields need'} fixing before saving</span>}
          {status && <span className="text-sm text-gray-700" role="status">{status}</span>}
          {serverIssues.length > 0 && (
            <ul className="w-full list-disc pl-5 text-xs text-red-700">
              {serverIssues.map((i) => (
                <li key={i.path + i.message}>{i.path}: {i.message}</li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Preview */}
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold text-gray-900">Preview</h2>
          <div className="ml-auto flex gap-1" role="group" aria-label="Preview device">
            {(Object.keys(DEVICES) as Device[]).map((v) => (
              <button key={v} type="button" aria-pressed={device === v} onClick={() => setDevice(v)} className={`${btn} ${device === v ? 'bg-gray-100 font-medium' : ''}`}>
                {DEVICES[v].label}
              </button>
            ))}
          </div>
        </div>
        {built.skipped > 0 && <p className="text-xs text-amber-700">{built.skipped} {built.skipped === 1 ? 'section is' : 'sections are'} left out of the preview until fixed.</p>}
        {!built.spec && <p className="text-xs text-amber-700">The preview updates once the page has a valid section.</p>}
        {designNotes.length > 0 && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3" role="note" aria-label="Design suggestions">
            <p className="text-xs font-semibold text-amber-900">Design suggestions</p>
            <p className="mb-1 text-xs text-amber-800">The page can be saved and published as it is; these are our designers&apos; rules of thumb.</p>
            <ul className="list-disc space-y-1 pl-5 text-xs text-amber-900">
              {designNotes.map((n) => (
                <li key={n.key}>
                  <span className="font-medium">{n.where}:</span> {n.message}
                </li>
              ))}
            </ul>
          </div>
        )}
        <PreviewPane
          render={preview}
          device={device}
          selected={built.shownIndexes.indexOf(selected)}
          onSelect={(shown) => {
            const i = built.shownIndexes[shown];
            if (i !== undefined) selectSection(i);
          }}
          onCommit={commitInline}
          toolbar={
            section ? (
              <div className="flex items-center gap-1 rounded-lg border border-gray-200 bg-white/95 p-1 shadow-md">
                <span className="px-1 text-xs font-medium text-gray-700">{fieldLabel(section.type)}</span>
                <select aria-label="Variant" className="rounded border border-gray-300 px-1 py-0.5 text-xs" value={section.variant} onChange={(e) => requestVariant(selected, e.target.value)}>
                  {[...new Set([section.variant, ...offeredVariants(section.type)])].map((v) => (
                    <option key={v} value={v}>{fieldLabel(v)}</option>
                  ))}
                </select>
                <button type="button" className={btn} disabled={selected === 0} onClick={() => move(selected, -1)} aria-label="Move section up">↑</button>
                <button type="button" className={btn} disabled={selected === edit.sections.length - 1} onClick={() => move(selected, 1)} aria-label="Move section down">↓</button>
                <AiActions
                  compact
                  section={section}
                  siteLocale={String((data.draft.site as Obj | undefined)?.locale ?? 'en-US')}
                  busy={aiBusy ? aiBusy.action : null}
                  onRun={(run) => runAi(selected, run)}
                />
              </div>
            ) : null
          }
        />
        {aiNote && tab !== 'sections' && <AiNoteView note={aiNote} onClose={() => setAiNote(null)} />}
      </div>

      {switching && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-labelledby="switch-title">
          <div className="w-full max-w-lg rounded-xl bg-white p-6 shadow-xl">
            <h2 id="switch-title" className="text-lg font-semibold text-gray-900">Switch to {fieldLabel(switching.to)}?</h2>
            {switching.hidden === null && <p className="mt-2 text-sm text-gray-600">The preview cannot check this section yet, so fields the new variant does not show cannot be listed.</p>}
            {switching.hidden && switching.hidden.length > 0 && (
              <>
                <p className="mt-2 text-sm text-gray-700">These filled-in fields are not shown by {fieldLabel(switching.to)}. They are kept, and come back if you switch again:</p>
                <ul className="mt-1 list-disc pl-5 text-sm text-gray-800">
                  {switching.hidden.map((p) => (
                    <li key={p}>{p.split('.').map((k) => fieldLabel(k.replace(/\[\d+\]/, ''))).join(' › ')}{/\[(\d+)\]/.test(p) ? ` (item ${Number(/\[(\d+)\]/.exec(p)![1]) + 1})` : ''}</li>
                  ))}
                </ul>
              </>
            )}
            {switching.issues.length > 0 && (
              <>
                <p className="mt-3 text-sm text-gray-700">Then fix these before saving:</p>
                <ul className="mt-1 list-disc pl-5 text-sm text-red-700">
                  {switching.issues.map((i) => (
                    <li key={i.path + i.message}>{i.message}</li>
                  ))}
                </ul>
              </>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" className={btn} onClick={() => setSwitching(null)}>Cancel</button>
              <button
                type="button"
                className="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
                onClick={() => {
                  setSections(edit.sections.map((x, i) => (i === switching.index ? { ...x, variant: switching.to } : x)));
                  setSwitching(null);
                }}
              >
                Switch
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function AiNoteView({ note, onClose }: { note: AiNote; onClose(): void }) {
  // The links open in a new tab: leaving the editor would lose unsaved edits.
  if (note.refusal) return <UpgradePrompt refusal={note.refusal.value} orgId={note.refusal.orgId} className="mb-3" onDismiss={onClose} newTab />;
  return (
    <div role="status" className={`mb-3 rounded-lg border p-3 text-sm ${note.tone === 'error' ? 'border-red-200 bg-red-50 text-red-800' : 'border-violet-200 bg-violet-50 text-violet-900'}`}>
      <div className="flex items-start gap-2">
        <p className="flex-1">{note.text}</p>
        <button type="button" onClick={onClose} aria-label="Dismiss" className="text-xs opacity-70 hover:opacity-100">✕</button>
      </div>
      {note.warnings && note.warnings.length > 0 && (
        <>
          <p className="mt-2 text-xs font-semibold">The review flagged these for you to check:</p>
          <ul className="list-disc pl-5 text-xs">
            {note.warnings.map((w) => (
              <li key={w.path + w.message}>{w.message}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
