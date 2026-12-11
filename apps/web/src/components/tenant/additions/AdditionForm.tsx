'use client';

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { reservedPageSlug } from '@campaignsites/site-spec';
import { MediaPicker, thumbUrl } from '@/components/editor/MediaPicker';
import { PageOutline } from './PageOutline';
import { UpgradePrompt } from '@/components/tenant/billing/UpgradePrompt';
import type { PlanRefusal } from '@/lib/billing/refusal-client';
import { readJson, type Addition, type Limits, type NewPage, type Placement, type SiteMenu, type SitePage, type TextBlock } from './shared';

/**
 * ADD-7: ask for something new on the site, with a prompt, the requester's
 * own words and their photos. Saved as a draft; submitting starts the preview.
 * ADD-19: laid out as guided steps in the portal's own colours, with a summary
 * of what will be sent; ADD-17: the addition can go on a page the site has, or
 * on a new page of its own.
 */

interface Props {
  apiBase: string;
  pages: SitePage[];
  /** The live menu (ADD-17); missing from an older index, then treated as empty. */
  menu?: SiteMenu;
  limits: Limits;
  initial?: Addition;
  onSaved: (a: Addition, submitted: boolean) => void;
  onCancel: () => void;
}

const PROMPT_EXAMPLES = [
  { emoji: '🏫', text: 'A section about my plan for public schools, with the three photos from the town hall and the quote below.' },
  { emoji: '🤝', text: 'An endorsements strip using the logos I uploaded, in the order listed.' },
  { emoji: '🗓️', text: 'A page about our volunteer weekends: what we do, where we meet, and how to sign up.' },
];

const DEFAULT_MENU: SiteMenu = { items: [], max: 6 };
/** A new page's address, as the server checks it (lib/additions NEW_SLUG). */
const NEW_SLUG = /^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){0,39}$/;

function placementKey(p: Placement): string {
  return 'auto' in p ? 'auto' : String(p.after);
}

/** A page address from words: lowercase letters, numbers and single hyphens, up to 40. */
export function slugify(words: string): string {
  return words
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
}

/** Focuses a control after React has drawn the change that put it there. */
function focusLater(find: () => HTMLElement | null | undefined) {
  requestAnimationFrame(() => find()?.focus());
}

/** One step of the form: an emoji badge, a heading, a hint, then its fields. */
function Step({ emoji, n, title, hint, optional, id, children }: { emoji: string; n: number; title: string; hint?: ReactNode; optional?: boolean; id: string; children: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-h`} className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm sm:p-6">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-xl ring-1 ring-inset ring-brand-100" aria-hidden="true">
          {emoji}
        </span>
        <div className="min-w-0 flex-1">
          <h3 id={`${id}-h`} className="flex flex-wrap items-center gap-x-2 text-base font-semibold text-gray-900">
            <span className="text-xs font-medium uppercase tracking-wide text-brand-800">Step {n}</span>
            <span>{title}</span>
            {optional && <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-700">Optional</span>}
          </h3>
          {hint && <p className="mt-0.5 text-sm text-gray-600">{hint}</p>}
        </div>
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

export function AdditionForm({ apiBase, pages, menu = DEFAULT_MENU, limits, initial, onSaved, onCancel }: Props) {
  const ids = useId();
  const mediaBase = `${apiBase}/media/file`;
  const pageLimit = limits.pagesPerSite ?? 12;
  const canAddPage = pages.length < pageLimit;
  const menuFull = menu.items.length >= menu.max;
  const navMax = limits.navLabel ?? 24;

  const [title, setTitle] = useState(initial?.title ?? '');
  const [target, setTarget] = useState<'existing' | 'new'>(initial?.newPage ? 'new' : 'existing');
  const [pageSlug, setPageSlug] = useState(initial && !initial.newPage ? initial.pageSlug : (pages[0]?.slug ?? ''));
  const [placement, setPlacement] = useState<string>(initial && !initial.newPage ? placementKey(initial.placement) : 'auto');
  const [newTitle, setNewTitle] = useState(initial?.newPage?.title ?? '');
  const [newSlug, setNewSlug] = useState(initial?.newPage ? initial.pageSlug : '');
  /** The address follows the page title until the person types one of their own; emptying it hands it back. */
  const [slugTouched, setSlugTouched] = useState(!!initial?.newPage);
  const [inMenu, setInMenu] = useState(initial?.newPage ? initial.newPage.inMenu : !menuFull);
  const [navLabel, setNavLabel] = useState(initial?.newPage?.navLabel ?? '');
  const [intro, setIntro] = useState(initial?.newPage?.intro ?? '');
  const [prompt, setPrompt] = useState(initial?.prompt ?? '');
  const [blocks, setBlocks] = useState<TextBlock[]>(initial?.providedText ?? []);
  const [assetIds, setAssetIds] = useState<string[]>(initial?.assetIds ?? []);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState<'save' | 'submit' | null>(null);
  const [error, setError] = useState<{ message: string; field?: string; refusal?: PlanRefusal | null } | null>(null);
  const orgId = apiBase.match(/^\/api\/tenant\/([^/]+)\//)?.[1] ?? null;
  /** Why the last click on a button could not do its work yet, said next to the buttons. */
  const [blocked, setBlocked] = useState<string | null>(null);
  /** Set once the first save lands, so a retry after a failed submit updates it instead of making another. */
  const [savedId, setSavedId] = useState<string | null>(initial?.id ?? null);
  const formRef = useRef<HTMLFormElement>(null);
  const bannerRef = useRef<HTMLParagraphElement>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const addTextRef = useRef<HTMLButtonElement>(null);
  const addPhotoRef = useRef<HTMLButtonElement>(null);

  const isNew = target === 'new';
  const slug = isNew ? (slugTouched ? newSlug : slugify(newTitle)) : pageSlug;
  const page = pages.find((p) => p.slug === pageSlug);
  const full = !isNew && (page?.sections.length ?? 0) >= limits.sectionsPerPage;
  const textTotal = useMemo(() => blocks.reduce((n, b) => n + b.text.length, 0), [blocks]);
  const promptShort = prompt.trim().length < limits.promptMin;
  const showInMenu = inMenu && !menuFull;
  /** A menu label is asked for only when the title is too long for the menu; otherwise the title is the label. */
  const wantsNavLabel = isNew && showInMenu && newTitle.trim().length > navMax;
  const slugProblem = !isNew
    ? null
    : !slug
      ? 'Give the page an address.'
      : !NEW_SLUG.test(slug)
        ? 'Use lowercase letters, numbers and single hyphens, starting and ending with a letter or number.'
        : reservedPageSlug(slug)
          ? `/${slug} is an address the site uses for itself. Choose another.`
          : pages.some((p) => p.slug === slug)
            ? `The site already has a page at /${slug}. Choose another, or add to that page.`
            : null;

  /** What still stands between this form and a preview, in the order the steps ask for it. */
  const whereProblem: { field: string; text: string } | null = isNew
    ? !canAddPage
      ? { field: 'target', text: `The site has ${pageLimit} pages, the most it can. Choose a page it has.` }
      : !newTitle.trim()
        ? { field: 'newPage.title', text: 'Give the new page a title.' }
        : slugProblem
          ? { field: 'pageSlug', text: slugProblem }
          : wantsNavLabel && !navLabel.trim()
            ? { field: 'newPage.navLabel', text: 'Give the page a shorter label for the menu.' }
            : null
    : !page
      ? { field: 'pageSlug', text: 'Choose a page.' }
      : full
        ? { field: 'pageSlug', text: 'That page is full. Choose another page, or a new one.' }
        : null;
  const problems = [
    !title.trim() ? { field: 'title', text: 'Give the request a name.' } : null,
    whereProblem,
    promptShort ? { field: 'prompt', text: `Describe it in at least ${limits.promptMin} characters (${limits.promptMin - prompt.trim().length} more).` } : null,
    textTotal > limits.textTotal ? { field: 'providedText', text: `Your own words are ${textTotal - limits.textTotal} characters over the limit.` } : null,
  ].filter((p): p is { field: string; text: string } => p !== null);

  const move = (i: number, by: -1 | 1) => {
    setAssetIds((cur) => {
      const next = [...cur];
      [next[i], next[i + by]] = [next[i + by], next[i]];
      return next;
    });
    // Focus follows the photo; at an end, to the button that still works.
    const to = i + by;
    focusLater(() => {
      const scope = formRef.current;
      const same = scope?.querySelector<HTMLButtonElement>(`[data-move="${to}:${by}"]`);
      return same && !same.disabled ? same : scope?.querySelector<HTMLButtonElement>(`[data-move="${to}:${-by}"]`);
    });
  };

  const changePage = (s: string) => {
    setPageSlug(s);
    setPlacement('auto');
  };

  const body = () => ({
    title,
    pageSlug: slug,
    placement: isNew || placement === 'auto' ? { auto: true } : { after: Number(placement) },
    prompt,
    providedText: blocks,
    assetIds,
    newPage: isNew ? ({ title: newTitle, navLabel: wantsNavLabel && navLabel.trim() ? navLabel : null, inMenu: showInMenu, intro: intro.trim() ? intro : null } satisfies NewPage) : null,
  });

  const bodyKey = JSON.stringify(body());
  const snapshot = useRef(bodyKey);
  const dirty = bodyKey !== snapshot.current;

  // Leaving with unsaved changes asks first.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  // A change answers the last refusal: its message goes, so it never describes something already fixed.
  useEffect(() => {
    setError((e) => (e?.field ? null : e));
    setBlocked(null);
  }, [bodyKey]);

  function focusField(field: string) {
    const el = formRef.current?.querySelector<HTMLElement>(`[data-field="${field}"]`);
    const control = el?.matches('input, select, textarea') ? el : el?.querySelector<HTMLElement>('input:checked, input:not(:disabled), select, textarea, button');
    (control ?? el)?.focus();
  }

  // The field the server named gets focus, so the fix starts where the problem is; a general error is shown where it is read.
  useEffect(() => {
    if (!error) return;
    if (error.field) return focusField(error.field);
    bannerRef.current?.focus();
    bannerRef.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  }, [error]);

  const save = async (submit: boolean) => {
    setBusy(submit ? 'submit' : 'save');
    setError(null);
    try {
      const saved = await readJson<{ addition: Addition }>(
        await fetch(savedId ? `${apiBase}/additions/${savedId}` : `${apiBase}/additions`, {
          method: savedId ? 'PATCH' : 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body()),
        }),
      );
      setSavedId(saved.addition.id);
      snapshot.current = JSON.stringify(body());
      if (!submit) return onSaved(saved.addition, false);
      const sent = await readJson<{ addition: Addition }>(await fetch(`${apiBase}/additions/${saved.addition.id}/submit`, { method: 'POST' }));
      onSaved(sent.addition, true);
    } catch (e) {
      const err = e as Error & { field?: string; refusal?: PlanRefusal | null };
      setError({ message: err.message || 'Could not save the request', field: err.field, refusal: err.refusal });
    } finally {
      setBusy(null);
    }
  };

  // Buttons stay reachable (aria-disabled); a click on one that cannot act yet says why and goes to the fix.
  const trySubmit = () => {
    if (busy) return;
    if (problems.length) {
      setBlocked(problems[0].text);
      focusField(problems[0].field);
      return;
    }
    save(true);
  };
  const trySave = () => {
    if (busy) return;
    if (!title.trim()) {
      setBlocked('Give the request a name to save it as a draft.');
      focusField('title');
      return;
    }
    save(false);
  };

  const fieldError = (field: string) => (error?.field === field ? error.message : null);
  const errorId = (field: string) => `${ids}-${field.replace('.', '-')}-error`;
  const describedBy = (field: string, hint?: string) => [hint, fieldError(field) ? errorId(field) : null].filter(Boolean).join(' ') || undefined;
  const errorText = (field: string) =>
    fieldError(field) ? (
      <p id={errorId(field)} className="mt-1.5 flex items-start gap-1.5 text-sm text-red-700">
        <span aria-hidden="true">⚠️</span>
        {fieldError(field)}
      </p>
    ) : null;

  const input =
    'mt-1 block w-full rounded-xl border border-gray-300 bg-white px-3.5 py-2.5 text-sm text-gray-900 shadow-sm transition placeholder:text-gray-500 focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand aria-[invalid=true]:border-red-500';
  const fieldLabel = 'text-sm font-medium text-gray-900';
  const counter = (n: number, max: number) => (
    <span className={`text-xs tabular-nums ${n > max ? 'text-red-700' : n > max * 0.9 ? 'text-amber-800' : 'text-gray-600'}`}>
      {n} / {max}
    </span>
  );
  const secondaryButton =
    'inline-flex items-center gap-1.5 rounded-xl border border-gray-300 px-3 py-2 text-sm font-medium text-gray-700 transition hover:border-brand-300 hover:bg-brand-50 disabled:opacity-50';

  const where = whereProblem ? whereProblem.text : isNew ? `New page “${newTitle.trim()}” at /${slug}` : `On ${page!.title || 'Home'}${placement === 'auto' ? ', wherever it fits best' : ''}`;
  const checklist: Array<{ key: string; done: boolean; text: string }> = [
    { key: 'name', done: !!title.trim(), text: title.trim() ? `Named “${title.trim()}”` : 'Give it a name' },
    { key: 'where', done: !whereProblem, text: where },
    { key: 'describe', done: !promptShort, text: promptShort ? `Describe it (${Math.max(0, limits.promptMin - prompt.trim().length)} more characters)` : 'Described' },
    ...(textTotal > limits.textTotal ? [{ key: 'words', done: false, text: `Your own words are ${textTotal - limits.textTotal} characters over the limit` }] : []),
  ];

  return (
    <>
      {/* Enter in a field never sends the request: only the buttons do. */}
      <form ref={formRef} onSubmit={(e) => e.preventDefault()} aria-busy={busy !== null} noValidate>
        {error?.refusal && orgId ? (
          // BILL-7: the plan refused it; the request stays a draft.
          <div className="mb-4">
            <UpgradePrompt refusal={error.refusal} orgId={orgId} />
            <p className="mt-2 text-sm text-gray-600">Your request is saved as a draft.</p>
          </div>
        ) : error && !error.field ? (
          <p ref={bannerRef} tabIndex={-1} className="mb-4 flex items-start gap-2 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-800 ring-1 ring-inset ring-red-200" role="alert">
            <span aria-hidden="true">⚠️</span>
            {error.message}
          </p>
        ) : null}

        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_18rem]">
          <div className="space-y-5">
            <Step id={`${ids}-s1`} n={1} emoji="✏️" title="Name your request" hint="A short name your team will recognize. It is not shown on the site.">
              <label htmlFor={`${ids}-title`} className="sr-only">
                Name
              </label>
              <input
                id={`${ids}-title`}
                data-field="title"
                value={title}
                maxLength={limits.title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Schools plan section"
                className={input}
                aria-invalid={!!fieldError('title')}
                aria-describedby={describedBy('title')}
                aria-required="true"
              />
              {errorText('title')}
            </Step>

            <Step id={`${ids}-s2`} n={2} emoji="📍" title="Where should it go?" hint="Add it to a page the site has, or ask for a page of its own.">
              <fieldset data-field="target">
                <legend className="sr-only">Where it goes</legend>
                <div className="grid gap-3 sm:grid-cols-2">
                  {(
                    [
                      { key: 'existing', emoji: '📄', name: 'On a page the site has', note: `${pages.length} ${pages.length === 1 ? 'page' : 'pages'} to choose from`, disabled: false },
                      {
                        key: 'new',
                        emoji: '✨',
                        name: 'On a new page',
                        note: canAddPage ? 'Its own address, with a big title at the top and your addition below' : `The site has ${pageLimit} pages, the most it can`,
                        disabled: !canAddPage && target !== 'new',
                      },
                    ] as const
                  ).map((o) => (
                    <label
                      key={o.key}
                      className={`relative flex items-start gap-3 rounded-xl border-2 p-4 transition has-[:checked]:border-brand has-[:checked]:bg-brand-50 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand has-[:focus-visible]:ring-offset-2 ${
                        o.disabled ? 'cursor-not-allowed border-gray-200 bg-gray-50' : 'cursor-pointer border-gray-200 hover:border-brand-300'
                      }`}
                    >
                      <input
                        type="radio"
                        name={`${ids}-target`}
                        value={o.key}
                        checked={target === o.key}
                        disabled={o.disabled}
                        onChange={() => setTarget(o.key)}
                        className="mt-1 h-4 w-4 accent-brand disabled:opacity-60"
                        aria-describedby={`${ids}-target-${o.key}`}
                      />
                      <span className="min-w-0">
                        <span className={`flex items-center gap-2 font-medium text-gray-900 ${o.disabled ? 'opacity-60' : ''}`}>
                          <span aria-hidden="true" className="text-lg">
                            {o.emoji}
                          </span>
                          {o.name}
                        </span>
                        <span id={`${ids}-target-${o.key}`} className="mt-0.5 block text-sm text-gray-700">
                          {o.note}
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>

              {!isNew && (
                <div className="mt-5 space-y-4">
                  <div>
                    <label htmlFor={`${ids}-page`} className={fieldLabel}>
                      Page
                    </label>
                    <select
                      id={`${ids}-page`}
                      data-field="pageSlug"
                      value={pageSlug}
                      onChange={(e) => changePage(e.target.value)}
                      className={input}
                      aria-invalid={!!fieldError('pageSlug')}
                      aria-describedby={describedBy('pageSlug', full ? `${ids}-page-full` : undefined)}
                    >
                      {pages.map((p) => (
                        <option key={p.slug} value={p.slug}>
                          {p.title || 'Home'}
                          {p.slug ? ` (/${p.slug})` : ' (/)'}
                        </option>
                      ))}
                    </select>
                    {full && (
                      <p id={`${ids}-page-full`} className="mt-1.5 flex items-start gap-1.5 text-sm text-amber-800">
                        <span aria-hidden="true">🧱</span>
                        This page already holds {limits.sectionsPerPage} sections, the most a page can. Choose another page, or a new one.
                      </p>
                    )}
                    {errorText('pageSlug')}
                  </div>
                  <div data-field="placement">
                    <PageOutline
                      name={`${ids}-placement`}
                      page={page}
                      value={placement}
                      onChange={setPlacement}
                      newTitle={title}
                      invalid={!!fieldError('placement')}
                      describedBy={describedBy('placement')}
                    />
                    {errorText('placement')}
                  </div>
                </div>
              )}

              {isNew && (
                <div className="mt-5 space-y-4">
                  <div>
                    <div className="flex items-baseline justify-between gap-2">
                      <label htmlFor={`${ids}-ptitle`} className={fieldLabel}>
                        Page title
                      </label>
                      {counter(newTitle.length, limits.pageTitle ?? 70)}
                    </div>
                    <input
                      id={`${ids}-ptitle`}
                      data-field="newPage.title"
                      value={newTitle}
                      maxLength={limits.pageTitle ?? 70}
                      onChange={(e) => setNewTitle(e.target.value)}
                      placeholder="e.g. Water for Arizona"
                      className={input}
                      aria-invalid={!!fieldError('newPage.title')}
                      aria-describedby={describedBy('newPage.title', `${ids}-ptitle-hint`)}
                    />
                    <p id={`${ids}-ptitle-hint`} className="mt-1 text-xs text-gray-600">
                      The big title at the top of the page, exactly as you write it.
                    </p>
                    {errorText('newPage.title')}
                  </div>

                  <div>
                    <label htmlFor={`${ids}-slug`} className={fieldLabel}>
                      Address
                    </label>
                    <div className="mt-1 flex rounded-xl shadow-sm focus-within:ring-1 focus-within:ring-brand">
                      <span className="inline-flex items-center rounded-l-xl border border-r-0 border-gray-300 bg-gray-50 px-3 text-sm text-gray-600" aria-hidden="true">
                        /
                      </span>
                      <input
                        id={`${ids}-slug`}
                        data-field="pageSlug"
                        value={slug}
                        maxLength={40}
                        onChange={(e) => {
                          const v = e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-');
                          // Emptied: the address follows the title again.
                          setSlugTouched(v !== '');
                          setNewSlug(v);
                        }}
                        placeholder="water-for-arizona"
                        className="block w-full min-w-0 rounded-r-xl border border-gray-300 bg-white px-3 py-2.5 text-sm text-gray-900 placeholder:text-gray-500 focus:border-brand focus:outline-none aria-[invalid=true]:border-red-500"
                        aria-invalid={!!fieldError('pageSlug') || (!!slugProblem && !!slug)}
                        aria-describedby={describedBy('pageSlug', `${ids}-slug-hint`)}
                        spellCheck={false}
                        autoCapitalize="off"
                      />
                    </div>
                    <p id={`${ids}-slug-hint`} className={`mt-1 text-xs ${slugProblem && slug ? 'text-amber-800' : 'text-gray-600'}`}>
                      {slugProblem && slug ? slugProblem : slugTouched ? 'Lowercase letters, numbers and hyphens. Empty it to make it from the title again.' : 'Made from the title; change it if you like.'}
                    </p>
                    {errorText('pageSlug')}
                  </div>

                  <div data-field="newPage.inMenu" className="rounded-xl bg-gray-50 p-4 ring-1 ring-inset ring-gray-200">
                    <label className={`flex items-start gap-3 ${menuFull ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
                      <input
                        type="checkbox"
                        checked={showInMenu}
                        disabled={menuFull}
                        onChange={(e) => setInMenu(e.target.checked)}
                        className="mt-0.5 h-4 w-4 accent-brand"
                        aria-describedby={`${ids}-menu-hint`}
                      />
                      <span>
                        <span className="flex items-center gap-2 text-sm font-medium text-gray-900">
                          <span aria-hidden="true">🧭</span>
                          Show it in the site’s menu
                        </span>
                        <span id={`${ids}-menu-hint`} className="mt-0.5 block text-xs text-gray-700">
                          {menuFull
                            ? `The menu already holds ${menu.max} links, the most it can. Link to the page from another page instead.`
                            : `${menu.items.length} of ${menu.max} menu places are used.`}
                        </span>
                      </span>
                    </label>
                    {(menu.items.length > 0 || showInMenu) && (
                      <ul className="mt-3 flex flex-wrap gap-1.5" aria-label={showInMenu ? 'The menu with the new page' : 'The menu now'}>
                        {menu.items.map((m) => (
                          <li key={m.href} className="rounded-full bg-white px-2.5 py-1 text-xs text-gray-700 ring-1 ring-gray-200">
                            {m.label}
                          </li>
                        ))}
                        {showInMenu && (
                          <li className="rounded-full bg-brand px-2.5 py-1 text-xs font-medium text-white">
                            <span className="sr-only">New: </span>
                            {(wantsNavLabel && navLabel.trim() ? navLabel.trim() : newTitle.trim() || 'New page').slice(0, navMax)}
                          </li>
                        )}
                      </ul>
                    )}
                    {wantsNavLabel && (
                      <div className="mt-3">
                        <div className="flex items-baseline justify-between gap-2">
                          <label htmlFor={`${ids}-nav`} className="text-xs font-medium text-gray-800">
                            Menu label (the title is too long for the menu)
                          </label>
                          {counter(navLabel.length, navMax)}
                        </div>
                        <input
                          id={`${ids}-nav`}
                          data-field="newPage.navLabel"
                          value={navLabel}
                          maxLength={navMax}
                          onChange={(e) => setNavLabel(e.target.value)}
                          placeholder="e.g. Water"
                          className={input}
                          aria-invalid={!!fieldError('newPage.navLabel')}
                          aria-describedby={describedBy('newPage.navLabel')}
                        />
                        {errorText('newPage.navLabel')}
                      </div>
                    )}
                    {errorText('newPage.inMenu')}
                  </div>

                  <div>
                    <div className="flex items-baseline justify-between gap-2">
                      <label htmlFor={`${ids}-intro`} className={fieldLabel}>
                        A line under the title <span className="font-normal text-gray-600">(optional)</span>
                      </label>
                      {counter(intro.length, limits.intro ?? 160)}
                    </div>
                    <input
                      id={`${ids}-intro`}
                      data-field="newPage.intro"
                      value={intro}
                      maxLength={limits.intro ?? 160}
                      onChange={(e) => setIntro(e.target.value)}
                      placeholder="e.g. Clean, affordable water for every family in the state."
                      className={input}
                      aria-invalid={!!fieldError('newPage.intro')}
                      aria-describedby={describedBy('newPage.intro', `${ids}-intro-hint`)}
                    />
                    <p id={`${ids}-intro-hint`} className="mt-1 text-xs text-gray-600">
                      Used as written, and as the page’s description in search results.
                    </p>
                    {errorText('newPage.intro')}
                  </div>
                </div>
              )}
            </Step>

            <Step id={`${ids}-s3`} n={3} emoji="💬" title="Describe what you want" hint="In plain words: what it is for, what it shows, and anything it must say. The preview is made from this.">
              <label htmlFor={`${ids}-prompt`} className="sr-only">
                What should be added
              </label>
              <textarea
                ref={promptRef}
                id={`${ids}-prompt`}
                data-field="prompt"
                value={prompt}
                maxLength={limits.prompt}
                rows={6}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder={PROMPT_EXAMPLES[isNew ? 2 : 0].text}
                className={input}
                aria-invalid={!!fieldError('prompt')}
                aria-describedby={describedBy('prompt', `${ids}-prompt-count`)}
                aria-required="true"
              />
              <p id={`${ids}-prompt-count`} className={`mt-1.5 text-xs ${promptShort && prompt ? 'text-amber-800' : 'text-gray-600'}`}>
                {promptShort ? `At least ${limits.promptMin} characters. ` : ''}
                <span className="tabular-nums">
                  {prompt.length} / {limits.prompt}
                </span>
              </p>
              {/* Said once, when it becomes true, not with every key. */}
              <span className="sr-only" role="status">
                {promptShort ? '' : 'Long enough to submit.'}
              </span>
              {!prompt.trim() && (
                <div className="mt-3">
                  <p className="text-xs font-medium text-gray-700">Need a start? Choose an example, then make it yours:</p>
                  <ul className="mt-2 flex flex-col gap-2">
                    {PROMPT_EXAMPLES.map((ex) => (
                      <li key={ex.text}>
                        <button
                          type="button"
                          onClick={() => {
                            setPrompt(ex.text);
                            focusLater(() => promptRef.current);
                          }}
                          className="flex w-full items-start gap-2 rounded-xl border border-dashed border-gray-300 px-3 py-2 text-left text-sm text-gray-700 transition hover:border-brand-300 hover:bg-brand-50"
                        >
                          <span aria-hidden="true">{ex.emoji}</span>
                          <span>{ex.text}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {errorText('prompt')}
            </Step>

            <Step id={`${ids}-s4`} n={4} emoji="📝" title="Your own words" optional hint="Text that must appear exactly as you wrote it: a quote, a pledge, a list. It is used word for word, never rewritten.">
              <fieldset data-field="providedText">
                <legend className="sr-only">Your own words</legend>
                {blocks.length > 0 && (
                  <ul className="space-y-3">
                    {blocks.map((b, i) => (
                      <li key={i} className="rounded-xl border border-gray-200 bg-gray-50/60 p-3">
                        <div className="flex items-start gap-3">
                          <div className="flex-1 space-y-2">
                            <label className="block text-xs font-medium text-gray-700">
                              Label
                              <input
                                value={b.label}
                                maxLength={limits.textLabel}
                                onChange={(e) => setBlocks(blocks.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
                                placeholder="e.g. Quote from a supporter"
                                className={input}
                              />
                            </label>
                            <div>
                              <label htmlFor={`${ids}-text-${i}`} className="block text-xs font-medium text-gray-700">
                                Text
                              </label>
                              <textarea
                                id={`${ids}-text-${i}`}
                                value={b.text}
                                maxLength={limits.text}
                                rows={3}
                                onChange={(e) => setBlocks(blocks.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))}
                                className={input}
                              />
                              <span className="mt-0.5 flex justify-end">{counter(b.text.length, limits.text)}</span>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setBlocks(blocks.filter((_, j) => j !== i));
                              focusLater(() => addTextRef.current);
                            }}
                            className="rounded-lg px-2 py-1 text-sm text-gray-600 hover:bg-white hover:text-red-700"
                            aria-label={`Remove text block ${i + 1}`}
                          >
                            <span aria-hidden="true">🗑️</span>
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                <div className={`${blocks.length ? 'mt-3' : ''} flex items-center justify-between`}>
                  <button ref={addTextRef} type="button" disabled={blocks.length >= limits.textBlocks} onClick={() => setBlocks([...blocks, { label: '', text: '' }])} className={secondaryButton}>
                    <span aria-hidden="true">➕</span>
                    Add text
                  </button>
                  {blocks.length > 0 && counter(textTotal, limits.textTotal)}
                </div>
                {errorText('providedText')}
              </fieldset>
            </Step>

            <Step id={`${ids}-s5`} n={5} emoji="🖼️" title="Photos" optional hint={`Choose from the site’s photos, or upload new ones. Up to ${limits.photos}, used in this order.`}>
              <fieldset data-field="assetIds">
                <legend className="sr-only">Photos</legend>
                {assetIds.length > 0 && (
                  <ul className="grid grid-cols-3 gap-3 sm:grid-cols-5">
                    {assetIds.map((id, i) => (
                      <li key={id} className="relative">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={thumbUrl(mediaBase, id)} alt={`Photo ${i + 1}`} className="aspect-square w-full rounded-xl border border-gray-200 object-cover" />
                        <span className="absolute left-1.5 top-1.5 rounded-md bg-white/90 px-1.5 text-[11px] font-semibold text-gray-800 shadow-sm" aria-hidden="true">
                          {i + 1}
                        </span>
                        <div className="mt-1 flex items-center justify-between gap-1 text-xs">
                          <span className="flex gap-1">
                            <button
                              type="button"
                              data-move={`${i}:-1`}
                              disabled={i === 0}
                              onClick={() => move(i, -1)}
                              className="rounded px-1.5 py-0.5 text-gray-700 hover:bg-gray-100 disabled:opacity-30"
                              aria-label={`Move photo ${i + 1} earlier`}
                            >
                              ←
                            </button>
                            <button
                              type="button"
                              data-move={`${i}:1`}
                              disabled={i === assetIds.length - 1}
                              onClick={() => move(i, 1)}
                              className="rounded px-1.5 py-0.5 text-gray-700 hover:bg-gray-100 disabled:opacity-30"
                              aria-label={`Move photo ${i + 1} later`}
                            >
                              →
                            </button>
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setAssetIds(assetIds.filter((x) => x !== id));
                              focusLater(() => addPhotoRef.current);
                            }}
                            className="rounded px-1.5 py-0.5 text-gray-700 hover:bg-gray-100 hover:text-red-700"
                            aria-label={`Remove photo ${i + 1}`}
                          >
                            <span aria-hidden="true">🗑️</span>
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                <button ref={addPhotoRef} type="button" disabled={assetIds.length >= limits.photos} onClick={() => setPicking(true)} className={`${assetIds.length ? 'mt-3' : ''} ${secondaryButton}`}>
                  <span aria-hidden="true">📷</span>
                  Add a photo
                </button>
                {errorText('assetIds')}
              </fieldset>
            </Step>
          </div>

          <aside className="xl:sticky xl:top-4 xl:self-start" aria-labelledby={`${ids}-sum`}>
            <div className="rounded-2xl border border-brand-100 bg-gradient-to-b from-brand-50 to-white p-5 shadow-sm">
              <h3 id={`${ids}-sum`} className="text-sm font-semibold text-gray-900">
                Ready to submit?
              </h3>
              <ul className="mt-3 space-y-2 text-sm">
                {checklist.map((c) => (
                  <li key={c.key} className="flex items-start gap-2">
                    <span
                      aria-hidden="true"
                      className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] ${c.done ? 'bg-brand text-white' : 'bg-white text-gray-500 ring-1 ring-gray-300'}`}
                    >
                      {c.done ? '✓' : ''}
                    </span>
                    <span className={`min-w-0 break-words ${c.done ? 'text-gray-800' : 'text-gray-700'}`}>
                      <span className="sr-only">{c.done ? 'Done: ' : 'To do: '}</span>
                      {c.text}
                    </span>
                  </li>
                ))}
                <li className="flex items-center gap-2 text-gray-700">
                  <span aria-hidden="true" className="flex h-5 w-5 items-center justify-center">
                    📝
                  </span>
                  {blocks.length ? `${blocks.length} block${blocks.length === 1 ? '' : 's'} of your words` : 'No words of your own'}
                </li>
                <li className="flex items-center gap-2 text-gray-700">
                  <span aria-hidden="true" className="flex h-5 w-5 items-center justify-center">
                    🖼️
                  </span>
                  {assetIds.length ? `${assetIds.length} photo${assetIds.length === 1 ? '' : 's'}` : 'No photos'}
                </li>
              </ul>
              <div className="mt-4 border-t border-brand-100 pt-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-gray-600">What happens next</p>
                <ol className="mt-2 space-y-1.5 text-xs text-gray-700">
                  <li>
                    <span aria-hidden="true">👀 </span>A preview is made from the site’s building blocks.
                  </li>
                  <li>
                    <span aria-hidden="true">✅ </span>An approver in your organization decides.
                  </li>
                  <li>
                    <span aria-hidden="true">🌐 </span>It goes live. Nothing changes before that.
                  </li>
                </ol>
              </div>
            </div>
          </aside>
        </div>

        <div className="sticky bottom-0 z-10 mt-6 flex flex-wrap items-center justify-end gap-2 rounded-2xl border border-gray-200 bg-white/95 p-3 shadow-lg backdrop-blur">
          <p className="basis-full text-xs sm:mr-auto sm:basis-auto" role="status">
            {blocked ? <span className="text-amber-800">{blocked}</span> : dirty && busy === null ? <span className="text-gray-600">Unsaved changes</span> : null}
          </p>
          <button
            type="button"
            onClick={() => {
              if (!dirty || window.confirm('Leave without saving your changes?')) onCancel();
            }}
            className="rounded-xl px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-100"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={trySave}
            aria-disabled={busy !== null || !title.trim()}
            className="rounded-xl border border-gray-300 px-4 py-2 text-sm font-medium text-gray-800 hover:bg-gray-50 aria-disabled:opacity-50"
          >
            {busy === 'save' ? 'Saving…' : 'Save draft'}
          </button>
          <button
            type="button"
            data-submit
            onClick={trySubmit}
            aria-disabled={busy !== null || problems.length > 0}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-700 aria-disabled:opacity-50"
          >
            <span aria-hidden="true">🚀</span>
            {busy === 'submit' ? 'Submitting…' : 'Submit for a preview'}
          </button>
        </div>
      </form>

      {picking && (
        <MediaPicker
          apiBase={apiBase}
          mediaBase={mediaBase}
          onClose={() => {
            setPicking(false);
            focusLater(() => addPhotoRef.current);
          }}
          onPick={(a) => {
            setAssetIds((cur) => (cur.includes(a.id) ? cur : [...cur, a.id].slice(0, limits.photos)));
            setPicking(false);
            focusLater(() => addPhotoRef.current);
          }}
        />
      )}
    </>
  );
}
