'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { MediaPicker, thumbUrl } from '@/components/editor/MediaPicker';
import { PageOutline } from './PageOutline';
import { UpgradePrompt } from '@/components/tenant/billing/UpgradePrompt';
import type { PlanRefusal } from '@/lib/billing/refusal-client';
import { readJson, type Addition, type Limits, type Placement, type SitePage, type TextBlock } from './shared';

/**
 * ADD-7: ask for something new on the site, with a prompt, the requester's
 * own words and their photos. Saved as a draft; submitting starts the preview.
 */

interface Props {
  apiBase: string;
  pages: SitePage[];
  limits: Limits;
  initial?: Addition;
  onSaved: (a: Addition, submitted: boolean) => void;
  onCancel: () => void;
}

const PROMPT_EXAMPLES = [
  'A section about my plan for public schools, with the three photos from the town hall and the quote below.',
  'An endorsements strip under the hero, using the logos I uploaded, in the order listed.',
];

function placementKey(p: Placement): string {
  return 'auto' in p ? 'auto' : String(p.after);
}

export function AdditionForm({ apiBase, pages, limits, initial, onSaved, onCancel }: Props) {
  const ids = useId();
  const mediaBase = `${apiBase}/media/file`;
  const [title, setTitle] = useState(initial?.title ?? '');
  const [pageSlug, setPageSlug] = useState(initial?.pageSlug ?? pages[0]?.slug ?? '');
  const [placement, setPlacement] = useState<string>(initial ? placementKey(initial.placement) : 'auto');
  const [prompt, setPrompt] = useState(initial?.prompt ?? '');
  const [blocks, setBlocks] = useState<TextBlock[]>(initial?.providedText ?? []);
  const [assetIds, setAssetIds] = useState<string[]>(initial?.assetIds ?? []);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState<'save' | 'submit' | null>(null);
  const [error, setError] = useState<{ message: string; field?: string; refusal?: PlanRefusal | null } | null>(null);
  const orgId = apiBase.match(/^\/api\/tenant\/([^/]+)\//)?.[1] ?? null;
  /** Set once the first save lands, so a retry after a failed submit updates it instead of making another. */
  const [savedId, setSavedId] = useState<string | null>(initial?.id ?? null);
  const formRef = useRef<HTMLFormElement>(null);

  const page = pages.find((p) => p.slug === pageSlug);
  const full = (page?.sections.length ?? 0) >= limits.sectionsPerPage;
  const textTotal = useMemo(() => blocks.reduce((n, b) => n + b.text.length, 0), [blocks]);
  const promptShort = prompt.trim().length < limits.promptMin;

  const move = (i: number, by: -1 | 1) =>
    setAssetIds((cur) => {
      const next = [...cur];
      [next[i], next[i + by]] = [next[i + by], next[i]];
      return next;
    });

  const changePage = (slug: string) => {
    setPageSlug(slug);
    setPlacement('auto');
  };

  const body = () => ({
    title,
    pageSlug,
    placement: placement === 'auto' ? { auto: true } : { after: Number(placement) },
    prompt,
    providedText: blocks,
    assetIds,
  });

  const snapshot = useRef(JSON.stringify(body()));
  const dirty = JSON.stringify(body()) !== snapshot.current;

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

  // The field the server named gets focus, so the fix starts where the problem is.
  useEffect(() => {
    if (!error?.field) return;
    const target = formRef.current?.querySelector<HTMLElement>(`[data-field="${error.field}"]`);
    const control = target?.matches('input, select, textarea') ? target : target?.querySelector<HTMLElement>('input:checked, input, select, textarea, button');
    (control ?? target)?.focus();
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

  const fieldError = (field: string) => (error?.field === field ? error.message : null);
  const describedBy = (field: string, hint?: string) => [hint, fieldError(field) ? `${ids}-${field}-error` : null].filter(Boolean).join(' ') || undefined;
  const errorText = (field: string) =>
    fieldError(field) ? (
      <p id={`${ids}-${field}-error`} className="mt-1 text-sm text-red-700">
        {fieldError(field)}
      </p>
    ) : null;

  const input = 'mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm shadow-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand-ring';

  return (
    <form
      ref={formRef}
      className="space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        save(true);
      }}
      aria-busy={busy !== null}
    >
      {error?.refusal && orgId ? (
        <div>
          <UpgradePrompt refusal={error.refusal} orgId={orgId} />
          <p className="mt-2 text-sm text-gray-600">Your request is saved as a draft.</p>
        </div>
      ) : error && !error.field && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">
          {error.message}
        </p>
      )}

      <div>
        <label htmlFor={`${ids}-title`} className="text-sm font-medium text-gray-900">
          Name it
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
          required
        />
        {errorText('title')}
      </div>

      <div>
        <label htmlFor={`${ids}-page`} className="text-sm font-medium text-gray-900">
          Page
        </label>
        <select
          id={`${ids}-page`}
          data-field="pageSlug"
          value={pageSlug}
          onChange={(e) => changePage(e.target.value)}
          className={input}
          aria-invalid={!!fieldError('pageSlug')}
          aria-describedby={describedBy('pageSlug')}
        >
          {pages.map((p) => (
            <option key={p.slug} value={p.slug}>
              {p.title || 'Home'}
              {p.slug ? ` (/${p.slug})` : ' (/)'}
            </option>
          ))}
        </select>
        {full && <p className="mt-1 text-sm text-amber-800">This page already holds {limits.sectionsPerPage} sections, the most a page can. Choose another page.</p>}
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

      <div>
        <label htmlFor={`${ids}-prompt`} className="text-sm font-medium text-gray-900">
          What should be added?
        </label>
        <p id={`${ids}-prompt-hint`} className="mt-0.5 text-sm text-gray-600">
          Describe it in plain words: what it is for, what it shows, and anything it must say. For example: “{PROMPT_EXAMPLES[0]}”
        </p>
        <textarea
          id={`${ids}-prompt`}
          data-field="prompt"
          value={prompt}
          maxLength={limits.prompt}
          rows={5}
          onChange={(e) => setPrompt(e.target.value)}
          className={input}
          aria-invalid={!!fieldError('prompt')}
          aria-describedby={describedBy('prompt', `${ids}-prompt-hint ${ids}-prompt-count`)}
          required
        />
        <p id={`${ids}-prompt-count`} className={`mt-1 text-xs ${promptShort && prompt ? 'text-amber-800' : 'text-gray-500'}`} aria-live="polite">
          {promptShort ? `At least ${limits.promptMin} characters. ` : ''}
          {prompt.length} / {limits.prompt}
        </p>
        {errorText('prompt')}
      </div>

      <fieldset data-field="providedText">
        <legend className="text-sm font-medium text-gray-900">Your words (optional)</legend>
        <p className="mt-0.5 text-sm text-gray-600">Text that must appear exactly as you wrote it: a quote, a pledge, a list. It is used word for word, never rewritten.</p>
        <ul className="mt-3 space-y-3">
          {blocks.map((b, i) => (
            <li key={i} className="rounded-lg border border-gray-200 p-3">
              <div className="flex items-start gap-3">
                <div className="flex-1 space-y-2">
                  <label className="block text-xs font-medium text-gray-700">
                    Label
                    <input
                      value={b.label}
                      maxLength={limits.textLabel}
                      onChange={(e) => setBlocks(blocks.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
                      placeholder={`e.g. Quote from a supporter`}
                      className={input}
                    />
                  </label>
                  <label className="block text-xs font-medium text-gray-700">
                    Text
                    <textarea
                      value={b.text}
                      maxLength={limits.text}
                      rows={3}
                      onChange={(e) => setBlocks(blocks.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))}
                      className={input}
                    />
                    <span className="mt-0.5 block text-right font-normal text-gray-500">
                      {b.text.length} / {limits.text}
                    </span>
                  </label>
                </div>
                <button
                  type="button"
                  onClick={() => setBlocks(blocks.filter((_, j) => j !== i))}
                  className="rounded-md px-2 py-1 text-sm text-gray-600 hover:bg-gray-100 hover:text-gray-900"
                  aria-label={`Remove text block ${i + 1}`}
                >
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ul>
        <div className="mt-2 flex items-center justify-between">
          <button
            type="button"
            disabled={blocks.length >= limits.textBlocks}
            onClick={() => setBlocks([...blocks, { label: '', text: '' }])}
            className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
          >
            Add text
          </button>
          {blocks.length > 0 && (
            <span className={`text-xs ${textTotal > limits.textTotal ? 'text-red-700' : 'text-gray-500'}`}>
              {textTotal} / {limits.textTotal} characters
            </span>
          )}
        </div>
        {errorText('providedText')}
      </fieldset>

      <fieldset data-field="assetIds">
        <legend className="text-sm font-medium text-gray-900">Photos (optional)</legend>
        <p className="mt-0.5 text-sm text-gray-600">Choose from the site’s photos, or upload new ones. Up to {limits.photos}, used in this order.</p>
        {assetIds.length > 0 && (
          <ul className="mt-3 grid grid-cols-3 gap-3 sm:grid-cols-5">
            {assetIds.map((id, i) => (
              <li key={id} className="group relative">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={thumbUrl(mediaBase, id)} alt={`Photo ${i + 1}`} className="aspect-square w-full rounded-lg border border-gray-200 object-cover" />
                <span className="absolute left-1 top-1 rounded bg-white/90 px-1.5 text-[11px] font-semibold text-gray-700 shadow-sm" aria-hidden="true">
                  {i + 1}
                </span>
                <div className="mt-1 flex items-center justify-between gap-1 text-xs">
                  <span className="flex gap-1">
                    <button type="button" disabled={i === 0} onClick={() => move(i, -1)} className="rounded px-1.5 py-0.5 text-gray-600 hover:bg-gray-100 disabled:opacity-30" aria-label={`Move photo ${i + 1} earlier`}>
                      ←
                    </button>
                    <button type="button" disabled={i === assetIds.length - 1} onClick={() => move(i, 1)} className="rounded px-1.5 py-0.5 text-gray-600 hover:bg-gray-100 disabled:opacity-30" aria-label={`Move photo ${i + 1} later`}>
                      →
                    </button>
                  </span>
                  <button type="button" onClick={() => setAssetIds(assetIds.filter((x) => x !== id))} className="rounded px-1.5 py-0.5 text-gray-600 hover:bg-gray-100 hover:text-gray-900" aria-label={`Remove photo ${i + 1}`}>
                    Remove
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <button
          type="button"
          disabled={assetIds.length >= limits.photos}
          onClick={() => setPicking(true)}
          className="mt-3 rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
        >
          Add a photo
        </button>
        {errorText('assetIds')}
      </fieldset>

      <div className="flex flex-col-reverse gap-2 border-t border-gray-100 pt-4 sm:flex-row sm:items-center sm:justify-end">
        {dirty && busy === null && <span className="text-xs text-gray-500 sm:mr-auto">Unsaved changes</span>}
        <button
          type="button"
          onClick={() => {
            if (!dirty || window.confirm('Leave without saving your changes?')) onCancel();
          }}
          className="rounded-lg px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-100"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => save(false)}
          disabled={busy !== null || !title.trim()}
          className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-50"
        >
          {busy === 'save' ? 'Saving…' : 'Save draft'}
        </button>
        <button type="submit" disabled={busy !== null || promptShort || full || !title.trim()} className="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50">
          {busy === 'submit' ? 'Submitting…' : 'Submit for a preview'}
        </button>
      </div>

      {picking && (
        <MediaPicker
          apiBase={apiBase}
          mediaBase={mediaBase}
          onClose={() => setPicking(false)}
          onPick={(a) => {
            setAssetIds((cur) => (cur.includes(a.id) ? cur : [...cur, a.id].slice(0, limits.photos)));
            setPicking(false);
          }}
        />
      )}
    </form>
  );
}
