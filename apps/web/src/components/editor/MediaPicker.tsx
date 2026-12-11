'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { MEDIA_KINDS, mediaInventory, mediaPath, photoGuide, type PhotoSuggestion } from '@campaignsites/site-spec';
import { UpgradePrompt } from '@/components/tenant/billing/UpgradePrompt';
import { refusalOf, responseError, type PlanRefusal } from '@/lib/billing/refusal-client';

/** PW-115: choose an uploaded image for a field, or upload one (PW-114 routes). */

export interface PickedAsset {
  id: string;
  kind: string;
  alt: string | null;
  width: number;
  height: number;
}

/** PW-244: what to upload, in words. */
function suggestion(s: PhotoSuggestion): string {
  if (s.add === 'portrait') return 'A portrait of the candidate (taller than wide)';
  if (s.add === 'landscape') return 'A wide photo (a rally, a town hall, the district)';
  return `${s.count} more photo${s.count === 1 ? '' : 's'} of any kind`;
}

/** PW-244: what the site's photos make possible, and what to upload next. */
export function PhotoGuidePanel({ assets, canCut }: { assets: ReadonlyArray<{ kind: string }>; canCut: boolean }) {
  const guide = photoGuide(mediaInventory(assets));
  if (!guide.open.length && !guide.next.length) return null;
  return (
    <section className="mt-5 rounded-lg bg-gray-50 p-3 text-sm text-gray-700" aria-labelledby="photo-guide-title">
      <h3 id="photo-guide-title" className="font-semibold text-gray-900">What your photos make possible</h3>
      {guide.open.length > 0 && <p className="mt-1">Already: {guide.open.join('; ')}.</p>}
      {guide.next.length > 0 && (
        <ul className="mt-2 list-disc space-y-1 pl-5">
          {guide.next.map((s) => (
            <li key={s.add}>
              {suggestion(s)} would add {s.unlocks.join('; ')}.
            </li>
          ))}
        </ul>
      )}
      {canCut && <p className="mt-2">A cut-out of a portrait sets the candidate over a shape in the campaign&apos;s colors.</p>}
      <p className="mt-2 text-xs text-gray-500">The next build of the site chooses among these.</p>
    </section>
  );
}

export function thumbUrl(mediaBase: string, id: string) {
  return mediaPath(mediaBase, { id, ratio: '1x1', fx: 50, fy: 50, width: 320, format: 'webp' });
}

export function MediaPicker({
  apiBase,
  mediaBase,
  kinds,
  onPick,
  onClose,
}: {
  apiBase: string;
  mediaBase: string;
  kinds?: string[];
  onPick: (a: PickedAsset) => void;
  onClose: () => void;
}) {
  const [assets, setAssets] = useState<PickedAsset[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [kind, setKind] = useState(kinds?.[0] ?? 'landscape');
  const [alt, setAlt] = useState('');
  const [attest, setAttest] = useState(false);
  const [uploading, setUploading] = useState(false);
  /** PW-242: whether background removal is set up, and the photo being cut out. */
  const [canCut, setCanCut] = useState(false);
  const [cutting, setCutting] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<PlanRefusal | null>(null);
  /** The org, read from the API base (/api/tenant/:org/websites/:site), for the upgrade prompt. */
  const orgId = /^\/api\/tenant\/([^/]+)\//.exec(apiBase)?.[1] ?? null;
  const closeRef = useRef<HTMLButtonElement>(null);
  const closeWith = useRef(onClose);
  closeWith.current = onClose;

  // ADD-19: a dialog takes focus when it opens and closes on Escape; the caller puts focus back.
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeWith.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const load = useCallback(() => {
    fetch(`${apiBase}/media`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d) => {
        setAssets(d.assets);
        setCanCut(d.cutout === true);
      })
      .catch(() => setError('Could not load images'));
  }, [apiBase]);
  useEffect(load, [load]);

  const upload = async () => {
    if (!file) return;
    setUploading(true);
    setError(null);
    setRefusal(null);
    const form = new FormData();
    form.set('file', file);
    form.set('kind', kind);
    form.set('alt', alt);
    form.set('attestNotAi', String(attest));
    try {
      const res = await fetch(`${apiBase}/media`, { method: 'POST', body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw responseError(data, res.status, 'The upload failed. Try again.');
      onPick(data.asset);
    } catch (e) {
      showError(e, 'The upload failed. Try again.');
    } finally {
      setUploading(false);
    }
  };

  const cutOut = async (a: PickedAsset) => {
    setCutting(a.id);
    setError(null);
    setNotice(null);
    setRefusal(null);
    try {
      const res = await fetch(`${apiBase}/media/${a.id}/cutout`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw responseError(data, res.status, 'The cut-out failed. Try again.');
      setNotice('Cut-out added: the background is removed, the original photo is kept.');
      load();
    } catch (e) {
      showError(e, 'The cut-out failed. Try again.');
    } finally {
      setCutting(null);
    }
  };

  const usable = (a: PickedAsset) => !kinds || kinds.includes(a.kind);

  // BILL-8: the plan's storage is full, cut-outs aren't on the plan, or it has lapsed.
  function showError(e: unknown, fallback: string) {
    const refused = refusalOf(e);
    if (refused && orgId) setRefusal(refused);
    else setError(e instanceof Error && e.message !== 'Failed to fetch' ? e.message || fallback : 'Check your connection and try again.');
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-labelledby="media-picker-title">
      <div className="max-h-[90vh] w-full max-w-3xl overflow-auto rounded-xl bg-white p-6 shadow-xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 id="media-picker-title" className="text-lg font-semibold text-gray-900">Choose an image</h2>
          <button ref={closeRef} type="button" onClick={onClose} className="text-sm text-gray-600 hover:text-gray-900">Close</button>
        </div>
        {kinds && <p className="mb-3 text-xs text-gray-500">This spot crops {kinds.join(' or ')} images well.</p>}
        {error && <p className="mb-3 text-sm text-red-700" role="alert">{error}</p>}
        {refusal && orgId && <UpgradePrompt refusal={refusal} orgId={orgId} className="mb-3" onDismiss={() => setRefusal(null)} newTab />}
        {notice && <p className="mb-3 text-sm text-green-800" role="status">{notice}</p>}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {assets?.map((a) => (
            <div key={a.id} className="flex flex-col">
              <button
                type="button"
                disabled={!usable(a)}
                onClick={() => onPick(a)}
                aria-label={`${a.alt?.trim() || 'Untitled image'} (${a.kind})`}
                className="overflow-hidden rounded-lg border border-gray-200 text-left hover:border-brand disabled:cursor-not-allowed disabled:opacity-40"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={thumbUrl(mediaBase, a.id)} alt={a.alt ?? ''} className="aspect-square w-full object-cover" loading="lazy" />
                <span className="block px-2 py-1 text-xs text-gray-600">{a.kind}</span>
              </button>
              {canCut && a.kind === 'portrait' && (
                <button
                  type="button"
                  onClick={() => cutOut(a)}
                  disabled={cutting !== null}
                  className="mt-1 rounded-md border border-gray-200 px-2 py-1 text-xs text-gray-700 hover:border-brand disabled:opacity-50"
                >
                  {cutting === a.id ? 'Removing background…' : 'Cut out (remove background)'}
                </button>
              )}
            </div>
          ))}
          {assets?.length === 0 && <p className="col-span-2 text-sm sm:col-span-4 text-gray-500">No images yet. Upload one below.</p>}
        </div>

        {assets && <PhotoGuidePanel assets={assets} canCut={canCut} />}

        <fieldset className="mt-6 space-y-3 border-t border-gray-100 pt-4">
          <legend className="text-sm font-semibold text-gray-900">Upload</legend>
          <input aria-label="Image file" type="file" accept="image/jpeg,image/png,image/webp,image/avif" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-sm" />
          <div className="grid grid-cols-2 gap-3">
            <label className="text-sm text-gray-700">
              Kind
              <select value={kind} onChange={(e) => setKind(e.target.value)} className="mt-1 block w-full rounded-lg border border-gray-300 px-2 py-1.5 text-sm">
                {MEDIA_KINDS.map((k) => (
                  <option key={k} value={k}>{k}</option>
                ))}
              </select>
            </label>
            <label className="text-sm text-gray-700">
              Description (alt text)
              <input value={alt} maxLength={200} onChange={(e) => setAlt(e.target.value)} className="mt-1 block w-full rounded-lg border border-gray-300 px-2 py-1.5 text-sm" />
            </label>
          </div>
          {kind !== 'logo' && (
            <label className="flex items-center gap-2 text-sm text-gray-700">
              <input type="checkbox" checked={attest} onChange={(e) => setAttest(e.target.checked)} />
              This is a real photo, not AI-generated.
            </label>
          )}
          <button type="button" onClick={upload} disabled={!file || uploading} className="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50">
            {uploading ? 'Uploading…' : 'Upload and use'}
          </button>
        </fieldset>
      </div>
    </div>
  );
}
