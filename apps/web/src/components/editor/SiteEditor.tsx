'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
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
  type PageSection,
  type SiteSpec,
} from '@campaignsites/site-spec';
import { FieldEditor, type FieldContext } from './FieldEditor';
import { sectionErrors, type Errors } from './paths';

/**
 * PW-115: the section editor. Pages on the left, the selected section's form
 * in the middle, a live preview rendered with the real site components on the
 * right. Saving goes through the same validation as the server.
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

/** A spec for the preview: valid sections only, preview-only placeholders for missing facts. */
function previewSpec(data: EditorData, pageId: string, edit: PageEdit, theme: Obj): { spec: SiteSpec | null; skipped: number } {
  const draft = data.draft;
  const site = { name: data.website.name, candidateName: '[Candidate name]', office: '[Office sought]', locale: 'en-US', ...((draft.site as Obj) ?? {}) };
  const chrome = structuredClone((draft.chrome as Obj) ?? DEFAULT_CHROME) as typeof DEFAULT_CHROME;
  if (!chrome.footer?.paidForBy) chrome.footer = { ...chrome.footer, paidForBy: '[Paid for by: add it in Compliance settings]' };
  let skipped = 0;
  const pages = data.pages
    .map((p) => {
      const e = p.id === pageId ? edit : toEdit(p);
      const valid = e.sections.filter((s) => pageSection.safeParse(s).success);
      if (p.id === pageId) skipped = e.sections.length - valid.length;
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
  if (!current || current.sections.length === 0) return { spec: null, skipped };
  const parsed = siteSpec.safeParse({
    version: 1,
    site,
    theme,
    chrome,
    integrations: draft.integrations ?? {},
    pages: pages.map(({ id: _id, ...p }) => p),
  });
  return { spec: parsed.success ? parsed.data : null, skipped };
}

export function SiteEditor({ orgId, websiteId }: { orgId: string; websiteId: string }) {
  const apiBase = `/api/tenant/${orgId}/websites/${websiteId}`;
  const [data, setData] = useState<EditorData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pageId, setPageId] = useState<string | null>(null);
  const [edit, setEdit] = useState<PageEdit | null>(null);
  const [dirty, setDirty] = useState(false);
  const [selected, setSelected] = useState(0);
  const [theme, setTheme] = useState<Obj | null>(null);
  const [themeDirty, setThemeDirty] = useState(false);
  const [tab, setTab] = useState<'sections' | 'page' | 'theme'>('sections');
  const [serverIssues, setServerIssues] = useState<Issue[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [mod, setMod] = useState<EditorModule | null>(null);
  const [preview, setPreview] = useState<string>('');
  const [viewport, setViewport] = useState<'desktop' | 'mobile'>('desktop');
  const [adding, setAdding] = useState<{ type: string; variant: string } | null>(null);
  const [switching, setSwitching] = useState<{ index: number; to: string; hidden: string[] | null; issues: Issue[] } | null>(null);
  const today = useRef(new Date().toISOString().slice(0, 10));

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
        setEdit(toEdit(first));
      }
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Could not load the editor');
    }
  }, [apiBase]);
  useEffect(() => {
    load();
    import('@campaignsites/site-components/src/editor').then(setMod).catch(() => setLoadError('Could not load the preview'));
  }, [load]);

  const errors = useMemo(() => (edit ? edit.sections.map(sectionErrors) : []), [edit]);
  const errorCount = errors.reduce((n, e) => n + Object.keys(e).length, 0);
  const built = useMemo(() => (data && pageId && edit && theme ? previewSpec(data, pageId, edit, theme) : { spec: null, skipped: 0 }), [data, pageId, edit, theme]);

  // Re-render the preview a moment after typing stops.
  useEffect(() => {
    if (!mod || !built.spec || !edit) return;
    const t = setTimeout(() => {
      const page = built.spec!.pages.find((p) => p.slug === edit.slug);
      if (!page) return;
      try {
        setPreview(mod.previewDocument(built.spec!, page, { stylesheet: STYLESHEET, context: { mediaBase: data!.mediaBase, today: today.current } }));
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

  if (loadError) return <p className="text-sm text-red-700">{loadError}</p>;
  if (!data || !edit || !theme) return <p className="text-sm text-gray-500">Loading the editor…</p>;

  const update = (next: Partial<PageEdit>) => {
    setEdit({ ...edit, ...next });
    setDirty(true);
    setStatus(null);
  };
  const setSections = (sections: Obj[]) => update({ sections });
  const move = (i: number, d: number) => {
    const s = [...edit.sections];
    [s[i], s[i + d]] = [s[i + d], s[i]];
    setSections(s);
    setSelected(i + d);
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
      setDirty(false);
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
                    setEdit(toEdit(p));
                    setSelected(0);
                    setServerIssues([]);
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
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">Sections</h2>
          <ol className="space-y-1">
            {edit.sections.map((s, i) => (
              <li key={i} className={`rounded border px-2 py-1 ${i === selected ? 'border-brand bg-brand-50' : 'border-transparent'}`}>
                <button type="button" onClick={() => setSelected(i)} className="block w-full text-left text-sm text-gray-800">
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
              <select aria-label="Section type" className={input} value={adding.type} onChange={(e) => setAdding({ type: e.target.value, variant: variantsOf(e.target.value)[0] })}>
                {SECTION_TYPES.map((t) => (
                  <option key={t} value={t}>{fieldLabel(t)}</option>
                ))}
              </select>
              <select aria-label="Variant" className={input} value={adding.variant} onChange={(e) => setAdding({ ...adding, variant: e.target.value })}>
                {variantsOf(adding.type).map((v) => (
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
            <button type="button" className={`${btn} mt-3`} disabled={edit.sections.length >= 16} onClick={() => setAdding({ type: 'hero', variant: 'statement' })}>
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
            <div className="mb-4">
              <label htmlFor="variant" className="mb-1 block text-sm font-medium text-gray-700">{fieldLabel(section.type)} variant</label>
              <select id="variant" className={input} value={section.variant} onChange={(e) => requestVariant(selected, e.target.value)}>
                {variantsOf(section.type).map((v) => (
                  <option key={v} value={v}>{fieldLabel(v)}</option>
                ))}
              </select>
            </div>
            {ctx.errors[''] && <p className="mb-3 text-sm text-red-700">{ctx.errors['']}</p>}
            <FieldEditor
              desc={sectionContentForm(section.type, section.variant)}
              value={section.content}
              onChange={(content) => setSections(edit.sections.map((s, i) => (i === selected ? { ...s, content } : s)))}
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
                <input id={`page-${k}`} className={input} value={edit[k]} onChange={(e) => update({ [k]: e.target.value })} />
              </div>
            ))}
            {edit.slug !== '' && (
              <div>
                <label htmlFor="page-slug" className="mb-1 block text-sm font-medium text-gray-700">Address</label>
                <div className="flex items-center gap-1 text-sm text-gray-500">
                  /<input id="page-slug" className={input} value={edit.slug} onChange={(e) => update({ slug: e.target.value })} />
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
          <button type="button" onClick={save} disabled={!dirty || saving || errorCount > 0} className="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50">
            {saving ? 'Saving…' : 'Save page'}
          </button>
          {dirty && (
            <button type="button" className={btn} onClick={() => { const p = data.pages.find((x) => x.id === pageId); if (p) setEdit(toEdit(p)); setDirty(false); }}>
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
          <div className="ml-auto flex gap-1" role="group" aria-label="Preview width">
            {(['desktop', 'mobile'] as const).map((v) => (
              <button key={v} type="button" aria-pressed={viewport === v} onClick={() => setViewport(v)} className={`${btn} ${viewport === v ? 'bg-gray-100 font-medium' : ''}`}>
                {fieldLabel(v)}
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
        <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
          <iframe
            title="Page preview"
            sandbox="allow-same-origin"
            srcDoc={preview}
            className="mx-auto block h-[78vh] border-0"
            style={{ width: viewport === 'mobile' ? 390 : '100%' }}
          />
        </div>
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
