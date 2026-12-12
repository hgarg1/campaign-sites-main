'use client';

import { useEffect, useState } from 'react';
import { useLiveStatus, type LiveState } from '@/lib/live';

/**
 * LIVE-3: whether the page is following changes on its own. Nothing is shown
 * on a page with no live loaders. A change of state (not every refresh) is
 * announced once.
 */
const SHOWN: Record<LiveState, { emoji: string; label: string; short: string; detail: string; tone: string }> = {
  live: { emoji: '🟢', label: 'Live', short: 'Live', detail: 'This page updates on its own.', tone: 'bg-emerald-50 text-emerald-800 ring-emerald-200' },
  paused: { emoji: '⏸️', label: 'Paused while you edit', short: 'Paused', detail: 'Updates resume when you save or cancel.', tone: 'bg-gray-100 text-gray-700 ring-gray-200' },
  retrying: { emoji: '⚠️', label: 'Couldn’t refresh — retrying', short: 'Retrying', detail: 'What is shown may be out of date. It will try again shortly.', tone: 'bg-amber-50 text-amber-900 ring-amber-200' },
  forbidden: { emoji: '🔒', label: 'Access changed', short: 'Access changed', detail: 'Your access to this page changed, so what it shows may be out of date. It checks again every minute and updates if your access comes back. Reload to see what you can still open.', tone: 'bg-red-50 text-red-800 ring-red-200' },
  'signed-out': { emoji: '🔒', label: 'Signed out', short: 'Signed out', detail: 'Your session ended. Sign in again to keep this page current.', tone: 'bg-red-50 text-red-800 ring-red-200' },
};

const ago = (at: number, now: number) => {
  const s = Math.max(0, Math.round((now - at) / 1000));
  return s < 5 ? 'just now' : s < 60 ? `${s} seconds ago` : `${Math.round(s / 60)} min ago`;
};

export function LiveIndicator() {
  const { state, at } = useLiveStatus();
  const [now, setNow] = useState(() => Date.now());
  // Only so the tooltip's "checked … ago" is right when it is read.
  useEffect(() => setNow(Date.now()), [at, state]);
  if (!state) return null;
  const s = SHOWN[state];
  const checked = at ? ` Last checked ${ago(at, now)}.` : '';
  const quiet = state === 'live';
  // The visible words are for sight; the one sentence below is what is spoken.
  const body = (
    <span aria-hidden="true" className="inline-flex items-center gap-1.5">
      <span>{s.emoji}</span>
      {quiet ? (
        <span className="hidden lg:inline">{s.label}</span>
      ) : (
        <>
          <span className="sm:hidden">{s.short}</span>
          <span className="hidden sm:inline">{s.label}</span>
        </>
      )}
    </span>
  );
  const className = `inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset ${s.tone}`;
  return (
    <span role="status" aria-live="polite" className="inline-flex" onMouseEnter={() => setNow(Date.now())} onFocus={() => setNow(Date.now())}>
      {state === 'signed-out' ? (
        <a href="/login" className={`${className} hover:underline`} title={`${s.detail}${checked}`}>
          {body}
          <span className="sr-only">{`${s.label}. ${s.detail}`}</span>
        </a>
      ) : (
        <span className={className} title={`${s.detail}${checked}`}>
          {body}
          <span className="sr-only">{quiet ? 'Live: this page updates on its own.' : `${s.label}. ${s.detail}`}</span>
        </span>
      )}
    </span>
  );
}
