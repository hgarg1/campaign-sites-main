'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * LIVE-8: shown above a form with unsaved edits when what it edits was
 * changed elsewhere (a teammate, another tab or device). The edits stay until
 * the person chooses; choosing the latest says so and keeps focus in place.
 */
export function ChangedElsewhere({
  show,
  onLoad,
  what = 'these settings',
  by = 'Someone',
}: {
  show: boolean;
  onLoad: () => void;
  what?: string;
  /** Who changed it, as the sentence starts: "Someone", or "You (in another tab or device)". */
  by?: string;
}) {
  const [loaded, setLoaded] = useState(false);
  const done = useRef<HTMLParagraphElement>(null);

  // The confirmation takes the focus the removed button had, and stays until focus moves on,
  // so a keyboard user is never dropped back to the top of the page.
  useEffect(() => {
    if (!loaded) return;
    done.current?.focus();
    // If focus never reached it (it was elsewhere), it goes after a while; while focused it stays.
    const t = setTimeout(() => {
      if (document.activeElement !== done.current) setLoaded(false);
    }, 8000);
    return () => clearTimeout(t);
  }, [loaded]);
  useEffect(() => {
    if (show) setLoaded(false);
  }, [show]);

  return (
    <>
    <div role="status" aria-live="polite">
      {show && (
        <div className="mb-4 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-inset ring-amber-200">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p>
              <span aria-hidden="true">✏️ </span>
              {by} changed {what} since you started editing. Your edits are kept until you choose.
            </p>
            <button
              type="button"
              onClick={() => {
                onLoad();
                setLoaded(true);
              }}
              className="shrink-0 rounded-md bg-white px-3 py-1.5 font-medium text-amber-900 ring-1 ring-inset ring-amber-300 hover:bg-amber-100"
            >
              Discard my edits and load the latest
            </button>
          </div>
          <p className="mt-1 text-xs text-amber-800">Saving now replaces that change with yours.</p>
        </div>
      )}
    </div>
    {/* Outside the live region: read once, as the focused element. */}
    {!show && loaded && (
      <p ref={done} tabIndex={-1} onBlur={() => setLoaded(false)} className="mb-4 rounded-lg bg-green-50 px-4 py-2 text-sm text-green-800 ring-1 ring-inset ring-green-200 focus:outline-none">
        <span aria-hidden="true">✅ </span>Loaded the latest.
      </p>
    )}
    </>
  );
}
