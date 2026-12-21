'use client';

import { useState } from 'react';
import { sectionName, type Addition, type SitePage } from './shared';

/**
 * ADD-9: the preview of a request. "Open preview" mints a fresh signed link
 * each time (PW-109: two hours), so an expired link is never the only way in;
 * the page outline shows the page as it is and with the addition, side by side.
 */
export function PreviewCard({ apiBase, addition, page }: { apiBase: string; addition: Addition; page: SitePage | undefined }) {
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = async () => {
    setOpening(true);
    setError(null);
    // Opened now, while the click still counts, so the browser does not block it as a pop-up.
    const tab = window.open('about:blank', '_blank');
    try {
      // ADD-18: it opens on the page the addition is on, so the change is the first thing seen.
      const res = await fetch(`${apiBase}/releases/${addition.previewReleaseId}/preview?page=${encodeURIComponent(addition.pageSlug)}`, { method: 'POST' });
      const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!res.ok || !data.url) throw new Error(data.error || 'The preview link could not be made');
      if (tab) {
        tab.opener = null;
        tab.location.href = data.url;
      } else {
        window.location.href = data.url;
      }
    } catch (e) {
      tab?.close();
      setError(e instanceof Error ? e.message : 'The preview link could not be made');
    } finally {
      setOpening(false);
    }
  };

  const sections = page?.sections ?? [];
  const at = addition.placedAt ?? sections.length;

  return (
    <section className="rounded-xl border border-gray-200 bg-white p-4 sm:p-6" aria-labelledby="preview-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="preview-title" className="text-sm font-semibold text-gray-900">
            Preview
          </h2>
          <p className="mt-1 text-sm text-gray-600">
            The whole site as it would be with this addition{addition.newPage ? `, opened on the new page /${addition.pageSlug}` : ''}. Nothing on the live site changes until it is approved.
          </p>
        </div>
        <button
          type="button"
          onClick={open}
          disabled={opening || !addition.previewReleaseId}
          className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
        >
          {opening ? 'Opening…' : 'Open preview'}
          <span aria-hidden="true">↗</span>
          <span className="sr-only">(opens in a new tab)</span>
        </button>
      </div>
      {error && (
        <p className="mt-3 text-sm text-red-700" role="alert">
          {error}
        </p>
      )}
      {addition.newPage && (
        <div className="mt-5 rounded-lg bg-gray-50 p-3 text-sm">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">
            <span aria-hidden="true">✨ </span>The new page <span className="font-normal normal-case text-gray-500">· /{addition.pageSlug}</span>
          </h3>
          <ol className="space-y-1.5">
            <li className="truncate rounded-md bg-white px-3 py-1.5 text-gray-700 ring-1 ring-gray-200">Big title: {addition.newPage.title}</li>
            <li className="truncate rounded-md border-2 border-brand bg-brand-50 px-3 py-1.5 font-medium text-brand-800">
              <span className="sr-only">Added: </span>New: {addition.title}
            </li>
          </ol>
          <p className="mt-2 text-xs text-gray-600">
            <span aria-hidden="true">🧭 </span>
            {(addition.inMenu ?? addition.newPage.inMenu) ? `In the menu as “${addition.newPage.navLabel || addition.newPage.title}”.` : 'Not in the menu. Link to it from another page.'}
          </p>
        </div>
      )}
      {page && !addition.newPage && (
        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          {(['Now', 'With this addition'] as const).map((label, col) => (
            <div key={label}>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">
                {label} <span className="font-normal normal-case text-gray-500">· {page.title || 'Home'}</span>
              </h3>
              <ol className="space-y-1.5 rounded-lg bg-gray-50 p-2 text-sm">
                {col === 1 && at <= 0 && (
                  <li className="truncate rounded-md border-2 border-brand bg-brand-50 px-3 py-1.5 font-medium text-brand-800">
                    <span className="sr-only">Added: </span>New: {addition.title}
                  </li>
                )}
                {sections.flatMap((s, i) => {
                  const row = (
                    <li key={i} className="truncate rounded-md bg-white px-3 py-1.5 text-gray-700 ring-1 ring-gray-200">
                      {sectionName(s, i)}
                    </li>
                  );
                  const added =
                    col === 1 && i === at - 1 ? (
                      <li key="new" className="truncate rounded-md border-2 border-brand bg-brand-50 px-3 py-1.5 font-medium text-brand-800">
                        <span className="sr-only">Added: </span>New: {addition.title}
                      </li>
                    ) : null;
                  return added ? [row, added] : [row];
                })}
              </ol>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
