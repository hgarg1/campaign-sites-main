'use client';

import { useState } from 'react';

/**
 * ADD-12: the fit's brief for a section the catalogue lacks (ai-pipeline
 * ComponentBrief), as builder staff read it: what was asked, what the new
 * section must hold, why nothing offered fits, and the closest sections to
 * start from. Copied as a spec for whoever builds it.
 *
 * The brief is model output stored as JSON: every value is checked for its
 * shape and shown as text, never trusted as markup.
 */

export type BriefField = { name: string; purpose: string };
export type Brief = { asks: string | null; missing: string | null; closest: string[]; fields: BriefField[]; other: Array<[string, unknown]> };

const KNOWN = new Set(['asks', 'missing', 'closest', 'fields']);

/** The brief as stored, read defensively: a field or key of the wrong shape is left out. */
export function readBrief(raw: unknown): Brief | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const b = raw as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const fields = Array.isArray(b.fields)
    ? b.fields.flatMap((f) => {
        const name = text((f as { name?: unknown } | null)?.name);
        return name ? [{ name, purpose: text((f as { purpose?: unknown }).purpose) ?? '' }] : [];
      })
    : [];
  const closest = Array.isArray(b.closest) ? b.closest.filter((k): k is string => typeof k === 'string' && !!k.trim()) : [];
  return { asks: text(b.asks), missing: text(b.missing), closest, fields, other: Object.entries(b).filter(([k]) => !KNOWN.has(k)) };
}

/** `meetingLocation` → "Meeting location"; `signup_form` → "Signup form". */
export function fieldLabel(name: string): string {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** `signup.card` → "Signup · card"; `layout.zigzag` → "Layout · zigzag". */
export function sectionLabel(key: string): string {
  const [type, variant] = key.split('.');
  return variant ? `${fieldLabel(type)} · ${fieldLabel(variant).toLowerCase()}` : fieldLabel(type);
}

/** The brief as a short Markdown spec, for a ticket or a message to whoever builds it. */
export function briefMarkdown(brief: Brief, title?: string): string {
  const lines = [`# New section${title ? `: ${title}` : ''}`, ''];
  if (brief.asks) lines.push('## What was asked', brief.asks, '');
  if (brief.fields.length) {
    lines.push('## What it holds');
    brief.fields.forEach((f) => lines.push(`- \`${f.name}\`: ${f.purpose || '(no purpose given)'}`));
    lines.push('');
  }
  if (brief.missing) lines.push('## Why no section fits', brief.missing, '');
  if (brief.closest.length) lines.push('## Closest sections', ...brief.closest.map((k) => `- \`${k}\``), '');
  return lines.join('\n').trimEnd() + '\n';
}

const Heading = ({ emoji, children }: { emoji: string; children: string }) => (
  <h4 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-violet-900">
    <span aria-hidden="true">{emoji}</span>
    {children}
  </h4>
);

export function ComponentBrief({ brief: raw, title }: { brief: unknown; title?: string }) {
  const brief = readBrief(raw);
  const [copied, setCopied] = useState<'yes' | 'failed' | null>(null);
  if (!brief) return null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(briefMarkdown(brief, title));
      setCopied('yes');
    } catch {
      setCopied('failed');
    }
    window.setTimeout(() => setCopied(null), 2500);
  };

  return (
    <section aria-labelledby="component-brief-title" className="overflow-hidden rounded-xl bg-white ring-1 ring-inset ring-violet-200">
      <div className="flex flex-wrap items-start justify-between gap-2 bg-violet-50 px-4 py-3">
        <div>
          <h3 id="component-brief-title" className="flex items-center gap-2 text-sm font-semibold text-violet-950">
            <span aria-hidden="true">🧩</span>
            Component brief
          </h3>
          <p className="mt-0.5 text-xs text-violet-900">No section the site may use does this, so a new one is needed. The fit wrote this brief for whoever builds it.</p>
        </div>
        <button
          type="button"
          onClick={copy}
          className="shrink-0 rounded-md bg-white px-2.5 py-1.5 text-xs font-medium text-violet-900 ring-1 ring-inset ring-violet-300 hover:bg-violet-100"
        >
          <span aria-hidden="true">📋 </span>
          {copied === 'yes' ? 'Copied' : copied === 'failed' ? 'Couldn’t copy' : 'Copy as a spec'}
        </button>
        <span className="sr-only" role="status">
          {copied === 'yes' ? 'The brief is copied as a spec.' : copied === 'failed' ? 'The brief could not be copied.' : ''}
        </span>
      </div>

      <div className="space-y-4 px-4 py-4 text-sm">
        {brief.asks && (
          <div className="space-y-1.5">
            <Heading emoji="💬">What was asked</Heading>
            <blockquote className="break-words border-l-4 border-violet-300 pl-3 text-gray-800">{brief.asks}</blockquote>
          </div>
        )}

        {brief.fields.length > 0 && (
          <div className="space-y-1.5">
            <Heading emoji="🧱">{`What it holds (${brief.fields.length} ${brief.fields.length === 1 ? 'field' : 'fields'})`}</Heading>
            <ol className="grid gap-2 sm:grid-cols-2">
              {brief.fields.map((f, i) => (
                <li key={`${f.name}-${i}`} className="rounded-lg bg-gray-50 px-3 py-2 ring-1 ring-inset ring-gray-200">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                    <span className="font-medium text-gray-900">{fieldLabel(f.name)}</span>
                    <code className="text-xs text-gray-600">{f.name}</code>
                  </div>
                  {f.purpose && <p className="mt-0.5 break-words text-xs text-gray-700">{f.purpose}</p>}
                </li>
              ))}
            </ol>
          </div>
        )}

        {brief.missing && (
          <div className="space-y-1.5">
            <Heading emoji="🔍">Why no section fits</Heading>
            <p className="break-words text-gray-800">{brief.missing}</p>
          </div>
        )}

        <div className="space-y-1.5">
          <Heading emoji="🧭">Closest sections to start from</Heading>
          {brief.closest.length ? (
            <ul className="flex flex-wrap gap-2">
              {brief.closest.map((k) => (
                <li key={k} className="inline-flex items-center gap-1.5 rounded-full bg-white px-2.5 py-1 text-xs ring-1 ring-inset ring-gray-300">
                  <span className="font-medium text-gray-900">{sectionLabel(k)}</span>
                  <code className="text-gray-600">{k}</code>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-gray-600">None came close.</p>
          )}
        </div>

        {brief.other.length > 0 && (
          <dl className="space-y-1 border-t border-gray-100 pt-3 text-xs">
            {brief.other.map(([k, v]) => (
              <div key={k}>
                <dt className="font-medium text-gray-700">{fieldLabel(k)}</dt>
                <dd className="whitespace-pre-line break-words text-gray-800">{typeof v === 'string' ? v : JSON.stringify(v, null, 2)}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </section>
  );
}
