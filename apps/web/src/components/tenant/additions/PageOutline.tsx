'use client';

import { sectionName, type SitePage } from './shared';

/**
 * ADD-7: choose where the addition goes by pointing at the page itself. The
 * page's sections are drawn in order, with a slot before, between and after
 * them; the chosen slot shows the new section in place. It is one radio group,
 * so it works from the keyboard (arrow keys) and reads as a list of places.
 */
export function PageOutline({
  name,
  page,
  value,
  onChange,
  newTitle,
  invalid,
  describedBy,
}: {
  name: string;
  page: SitePage | undefined;
  /** 'auto', '-1' (top) or the index of the section it follows. */
  value: string;
  onChange: (v: string) => void;
  newTitle: string;
  invalid?: boolean;
  describedBy?: string;
}) {
  const sections = page?.sections ?? [];
  const label = newTitle.trim() || 'Your addition';

  const slot = (key: string, text: string) => {
    const on = value === key;
    return (
      <li key={`slot-${key}`}>
        <label
          className={`group flex cursor-pointer items-center gap-2 rounded-md border px-3 text-sm transition-colors focus-within:ring-2 focus-within:ring-brand-ring ${
            on ? 'border-brand bg-brand-50 py-3 font-medium text-brand-800' : 'border-dashed border-gray-300 py-1.5 text-gray-500 hover:border-brand-300 hover:text-gray-800'
          }`}
        >
          <input type="radio" name={name} value={key} checked={on} onChange={() => onChange(key)} className="h-3.5 w-3.5 accent-brand" />
          <span className="min-w-0 truncate">{on ? `New: ${label}` : text}</span>
          {on && <span className="sr-only">({text})</span>}
        </label>
      </li>
    );
  };

  return (
    <fieldset aria-invalid={invalid || undefined} aria-describedby={describedBy}>
      <legend className="text-sm font-medium text-gray-900">Where on the page</legend>
      <label
        className={`mt-2 flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm focus-within:ring-2 focus-within:ring-brand-ring ${
          value === 'auto' ? 'border-brand bg-brand-50 font-medium text-brand-800' : 'border-gray-200 text-gray-700 hover:border-brand-300'
        }`}
      >
        <input type="radio" name={name} value="auto" checked={value === 'auto'} onChange={() => onChange('auto')} className="h-3.5 w-3.5 accent-brand" />
        Wherever it fits best <span className="font-normal text-gray-500">(recommended)</span>
      </label>
      <p className="mt-3 text-xs text-gray-500">Or choose a place:</p>
      <ol className="mt-1.5 space-y-1.5 rounded-lg bg-gray-50 p-2" aria-label={`Sections of ${page?.title || 'the page'}`}>
        {slot('-1', sections.length ? 'Put it at the top' : 'Put it on this empty page')}
        {sections.map((s, i) => [
          <li key={`s-${i}`} className="flex items-center gap-2 rounded-md bg-white px-3 py-2 text-sm text-gray-800 shadow-sm ring-1 ring-gray-200">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded bg-gray-100 text-[11px] font-semibold text-gray-500" aria-hidden="true">
              {i + 1}
            </span>
            <span className="min-w-0 flex-1 truncate">{sectionName(s, i)}</span>
            <span className="hidden shrink-0 text-xs text-gray-400 sm:inline">{s.type}</span>
          </li>,
          slot(String(i), `Put it after “${sectionName(s, i)}”`),
        ])}
      </ol>
    </fieldset>
  );
}
