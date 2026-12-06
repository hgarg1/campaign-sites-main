'use client';

import { useEffect, useRef, useState } from 'react';
import {
  AI_ACTION_LABELS,
  aiActionBlocked,
  LOCALE_NAMES,
  TRANSLATE_LOCALES,
  type SectionAiAction,
  type TranslateLocale,
} from '@campaignsites/site-spec';

/**
 * PW-215: the per-section AI actions. Each rewrites the section's own words
 * (never staff-only content) and comes back as an edit staff can keep, change
 * or undo; nothing is saved or published by it.
 */

export interface AiRun {
  action: SectionAiAction;
  locale?: TranslateLocale;
}

const ACTIONS: Array<{ run: AiRun; label: string; hint: string }> = [
  { run: { action: 'tighten' }, label: AI_ACTION_LABELS.tighten, hint: 'Shorter and sharper, same meaning' },
  { run: { action: 'urgent' }, label: AI_ACTION_LABELS.urgent, hint: 'A clearer reason to act now' },
  { run: { action: 'regenerate' }, label: AI_ACTION_LABELS.regenerate, hint: 'Fresh wording from the campaign facts' },
  ...TRANSLATE_LOCALES.map((locale) => ({ run: { action: 'translate' as const, locale }, label: `Translate to ${LOCALE_NAMES[locale]}`, hint: 'Image descriptions too' })),
];

export function AiActions({
  section,
  siteLocale,
  busy,
  onRun,
  compact = false,
}: {
  section: { type: string; variant: string; content: unknown } | undefined;
  siteLocale: string;
  busy: SectionAiAction | null;
  onRun(run: AiRun): void;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  if (!section) return null;
  const allBlocked = aiActionBlocked(section, 'regenerate') && aiActionBlocked(section, 'tighten');
  const choices = ACTIONS.filter((a) => !(a.run.action === 'translate' && a.run.locale === siteLocale));

  return (
    <div ref={ref} className="relative inline-block text-left">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={busy !== null || !!allBlocked}
        title={allBlocked ?? undefined}
        onClick={() => setOpen(!open)}
        className={`rounded border border-violet-300 bg-violet-50 font-medium text-violet-800 hover:bg-violet-100 disabled:opacity-50 ${compact ? 'px-2 py-1 text-xs' : 'px-3 py-1.5 text-sm'}`}
      >
        {busy ? `${AI_ACTION_LABELS[busy]}…` : 'AI ▾'}
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-20 mt-1 w-60 rounded-lg border border-gray-200 bg-white p-1 shadow-lg">
          {choices.map(({ run, label, hint }) => {
            const blocked = aiActionBlocked(section, run.action);
            return (
              <button
                key={label}
                type="button"
                role="menuitem"
                disabled={!!blocked}
                title={blocked ?? undefined}
                onClick={() => {
                  setOpen(false);
                  onRun(run);
                }}
                className="block w-full rounded px-3 py-2 text-left hover:bg-violet-50 disabled:opacity-40"
              >
                <span className="block text-sm text-gray-900">{label}</span>
                <span className="block text-xs text-gray-500">{hint}</span>
              </button>
            );
          })}
          <p className="border-t border-gray-100 px-3 py-2 text-[11px] leading-snug text-gray-500">
            Counts toward your organization&apos;s monthly AI budget. Staff-written content (quotes, endorsements, stats, events, facts) is never changed.
          </p>
        </div>
      )}
    </div>
  );
}
