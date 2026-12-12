'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';

/**
 * LIVE-17: what an admin detail page shows once the thing it was showing is
 * gone (deleted in another tab, by another admin, or from the app). The page's
 * live refresh has stopped (a 404); this says why instead of leaving the old
 * details up as if they were current.
 *
 * It replaces the page, perhaps under the person's focus: focus moves to its
 * heading (as on the tenant's "This website was deleted"), so a screen reader
 * reads it and the keyboard is not dropped back to the top of the page.
 */
export function GonePanel({ what, backHref, backLabel }: { what: string; backHref: string; backLabel: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <div role="status" className="rounded-xl border border-gray-200 bg-white p-8 text-center">
      <span className="mb-3 block text-4xl" aria-hidden="true">
        🗑️
      </span>
      <h2 ref={heading} tabIndex={-1} className="mb-2 text-xl font-semibold text-gray-900 focus:outline-none">
        This {what} was deleted
      </h2>
      <p className="mb-4 text-sm text-gray-600">It was removed while you had it open, so nothing here is current any more.</p>
      <Link href={backHref} className="font-medium text-blue-600 hover:text-blue-700">
        ← {backLabel}
      </Link>
    </div>
  );
}
