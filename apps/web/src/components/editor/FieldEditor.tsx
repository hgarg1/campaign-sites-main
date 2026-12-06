'use client';

import { useState } from 'react';
import { assetIdOf, fieldLabel, MEDIA_KINDS, placeholderValue, type FieldDesc, type ObjectDesc, type ObjectField } from '@campaignsites/site-spec';
import { MediaPicker, thumbUrl } from './MediaPicker';
import { joinPath, type Errors } from './paths';

/**
 * PW-115: a form generated from a field description (site-spec/editor.ts).
 * Text shows its live length against the variant's limit; errors come from
 * the same schemas the server and the release builder use.
 */

type Obj = Record<string, unknown>;

export interface FieldContext {
  errors: Errors;
  apiBase: string;
  mediaBase: string;
  /** Content paths the current variant does not show (they are kept). */
  hidden: Set<string>;
}

const input = 'w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand';
const btn = 'rounded border border-gray-300 px-2 py-0.5 text-xs text-gray-700 hover:bg-gray-50 disabled:opacity-40';
const idOf = (path: string) => `f-${path.replace(/[^a-zA-Z0-9]+/g, '-')}`;

function ErrorText({ id, error }: { id: string; error?: string }) {
  return error ? <p id={`${id}-err`} className="mt-1 text-xs text-red-700">{error}</p> : null;
}

function TextField({ desc, value, onChange, path, label, ctx }: { desc: Extract<FieldDesc, { kind: 'text' }>; value: unknown; onChange: (v: unknown) => void; path: string; label: string; ctx: FieldContext }) {
  const id = idOf(path);
  const v = typeof value === 'string' ? value : '';
  const over = v.length > desc.max;
  const error = ctx.errors[path];
  const common = {
    id,
    value: v,
    'aria-invalid': !!error || over,
    'aria-describedby': `${id}-count${error ? ` ${id}-err` : ''}`,
    className: `${input} ${error || over ? 'border-red-400' : 'border-gray-300'}`,
  };
  const type = desc.format === 'date' ? 'date' : desc.format === 'datetime' ? 'datetime-local' : desc.format === 'email' ? 'email' : desc.format === 'url' ? 'url' : 'text';
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-sm font-medium text-gray-700">{label}</label>
        {!desc.format && (
          <span id={`${id}-count`} className={`text-xs tabular-nums ${over ? 'font-semibold text-red-700' : 'text-gray-400'}`} aria-live="polite">
            {v.length}/{desc.max}
          </span>
        )}
      </div>
      {desc.multiline ? (
        <textarea {...common} rows={Math.min(8, Math.max(2, Math.ceil(desc.max / 120)))} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input {...common} type={type} onChange={(e) => onChange(e.target.value)} />
      )}
      <ErrorText id={id} error={error} />
    </div>
  );
}

function MediaField({ desc, value, onChange, path, label, ctx }: { desc: Extract<FieldDesc, { kind: 'media' }>; value: unknown; onChange: (v: unknown) => void; path: string; label: string; ctx: FieldContext }) {
  const [picking, setPicking] = useState(false);
  const v = (value as Obj | undefined) ?? {};
  const src = typeof v.src === 'string' ? v.src : '';
  const assetId = assetIdOf(src);
  const id = idOf(path);
  const error = ctx.errors[path] ?? ctx.errors[`${path}.src`];
  return (
    <div className="rounded-lg border border-gray-200 p-3">
      <p className="mb-2 text-sm font-medium text-gray-700">{label}</p>
      <div className="flex items-start gap-3">
        <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded bg-gray-100 text-center text-[10px] text-gray-500">
          {assetId ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={thumbUrl(ctx.mediaBase, assetId)} alt="" className="h-full w-full object-cover" />
          ) : src.startsWith('placeholder:') ? (
            'Placeholder'
          ) : (
            'No image'
          )}
        </div>
        <div className="flex-1 space-y-2">
          <button type="button" className={btn} onClick={() => setPicking(true)}>{assetId ? 'Change image' : 'Choose image'}</button>
          <div>
            <label htmlFor={`${id}-alt`} className="text-xs text-gray-600">Description for screen readers</label>
            <input id={`${id}-alt`} value={typeof v.alt === 'string' ? v.alt : ''} maxLength={200} onChange={(e) => onChange({ ...v, alt: e.target.value })} className={`${input} border-gray-300`} />
          </div>
          <div>
            <label htmlFor={`${id}-kind`} className="text-xs text-gray-600">Kind</label>
            <select id={`${id}-kind`} value={typeof v.kind === 'string' ? v.kind : ''} onChange={(e) => onChange({ ...v, kind: e.target.value || undefined })} className={`${input} border-gray-300`}>
              <option value="">Not set</option>
              {(desc.kinds ?? MEDIA_KINDS).map((k) => (
                <option key={k} value={k}>{k}</option>
              ))}
            </select>
          </div>
        </div>
      </div>
      <ErrorText id={id} error={error ?? ctx.errors[`${path}.kind`] ?? ctx.errors[`${path}.alt`]} />
      {picking && (
        <MediaPicker
          apiBase={ctx.apiBase}
          mediaBase={ctx.mediaBase}
          kinds={desc.kinds}
          onClose={() => setPicking(false)}
          onPick={(a) => {
            onChange({ src: `asset:${a.id}`, alt: a.alt ?? (typeof v.alt === 'string' ? v.alt : ''), kind: a.kind, width: a.width, height: a.height });
            setPicking(false);
          }}
        />
      )}
    </div>
  );
}

function ArrayField({ desc, value, onChange, path, label, ctx }: { desc: Extract<FieldDesc, { kind: 'array' }>; value: unknown; onChange: (v: unknown) => void; path: string; label: string; ctx: FieldContext }) {
  const items = Array.isArray(value) ? value : [];
  const [newKind, setNewKind] = useState(desc.of.kind === 'union' ? Object.keys(desc.of.options)[0] : '');
  const move = (i: number, d: number) => {
    const next = [...items];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    onChange(next);
  };
  const add = () => {
    const item =
      desc.of.kind === 'union'
        ? { [desc.of.discriminator]: newKind, ...(placeholderValue(desc.of.options[newKind], fieldLabel(newKind)) as Obj) }
        : placeholderValue(desc.of, `${label.replace(/s$/, '')} ${items.length + 1}`);
    onChange([...items, item]);
  };
  const error = ctx.errors[path];
  return (
    <fieldset className="rounded-lg border border-gray-200 p-3">
      <legend className="px-1 text-sm font-medium text-gray-700">
        {label} <span className={`text-xs ${items.length < desc.min || items.length > desc.max ? 'text-red-700' : 'text-gray-400'}`}>({items.length}; {desc.min === desc.max ? desc.min : `${desc.min}–${desc.max}`})</span>
      </legend>
      <div className="space-y-3">
        {items.map((item, i) => (
          <div key={i} className="rounded border border-gray-100 bg-gray-50 p-2">
            <div className="mb-2 flex items-center justify-end gap-1">
              <span className="mr-auto text-xs text-gray-500">{desc.of.kind === 'union' ? fieldLabel(String((item as Obj)[desc.of.discriminator])) : `#${i + 1}`}</span>
              <button type="button" className={btn} disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${label} ${i + 1} up`}>↑</button>
              <button type="button" className={btn} disabled={i === items.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${label} ${i + 1} down`}>↓</button>
              <button type="button" className={btn} onClick={() => onChange(items.filter((_, j) => j !== i))} aria-label={`Remove ${label} ${i + 1}`}>Remove</button>
            </div>
            <FieldEditor desc={desc.of} value={item} onChange={(v) => onChange(items.map((x, j) => (j === i ? v : x)))} path={joinPath(path, i)} label={`${label} ${i + 1}`} ctx={ctx} />
          </div>
        ))}
      </div>
      <div className="mt-2 flex items-center gap-2">
        {desc.of.kind === 'union' && (
          <select aria-label="Card type" value={newKind} onChange={(e) => setNewKind(e.target.value)} className="rounded border border-gray-300 px-2 py-1 text-xs">
            {Object.keys(desc.of.options).map((k) => (
              <option key={k} value={k}>{fieldLabel(k)}</option>
            ))}
          </select>
        )}
        <button type="button" className={btn} disabled={items.length >= desc.max} onClick={add}>Add</button>
      </div>
      <ErrorText id={idOf(path)} error={error} />
    </fieldset>
  );
}

function ObjectFields({ desc, value, onChange, path, ctx }: { desc: ObjectDesc; value: unknown; onChange: (v: unknown) => void; path: string; ctx: FieldContext }) {
  const v = (value as Obj | undefined) ?? {};
  const set = (f: ObjectField, x: unknown) => {
    const next = { ...v };
    // An emptied optional value is removed rather than saved blank.
    if (!f.required && (x === '' || x === undefined || (Array.isArray(x) && x.length === 0))) delete next[f.key];
    else next[f.key] = x;
    onChange(next);
  };
  const shown = desc.fields.filter((f) => !ctx.hidden.has(joinPath(path, f.key)) || v[f.key] !== undefined);
  return (
    <div className="space-y-3">
      {shown.map((f) => {
        const p = joinPath(path, f.key);
        const present = v[f.key] !== undefined;
        const optionalGroup = !f.required && (f.desc.kind === 'object' || f.desc.kind === 'media');
        const badges = (
          <>
            {f.staffOnly && <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">Staff only</span>}
            {f.origin === 'fact' && <span className="ml-2 rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-medium text-sky-800" title="Must match the campaign's facts: the brief, the intake form or configuration. Never invented.">From campaign facts</span>}
            {ctx.hidden.has(p) && <span className="ml-2 rounded bg-gray-100 px-1.5 py-0.5 text-[10px] text-gray-600">Not shown in this variant</span>}
          </>
        );
        if (optionalGroup && !present) {
          return (
            <div key={f.key} className="flex items-center gap-2 text-sm text-gray-600">
              <button type="button" className={btn} onClick={() => set(f, placeholderValue(f.desc, f.label))}>Add {f.label.toLowerCase()}</button>
              {badges}
            </div>
          );
        }
        return (
          <div key={f.key}>
            {(f.staffOnly || f.origin === 'fact' || ctx.hidden.has(p) || optionalGroup) && (
              <div className="mb-1 flex items-center">
                {badges}
                {optionalGroup && <button type="button" className={`${btn} ml-auto`} onClick={() => set(f, undefined)}>Remove {f.label.toLowerCase()}</button>}
              </div>
            )}
            <FieldEditor desc={f.desc} value={v[f.key]} onChange={(x) => set(f, x)} path={p} label={f.label + (f.required ? '' : ' (optional)')} ctx={ctx} />
          </div>
        );
      })}
    </div>
  );
}

export function FieldEditor({ desc, value, onChange, path, label, ctx }: { desc: FieldDesc; value: unknown; onChange: (v: unknown) => void; path: string; label: string; ctx: FieldContext }) {
  const id = idOf(path);
  switch (desc.kind) {
    case 'text':
      return <TextField desc={desc} value={value} onChange={onChange} path={path} label={label} ctx={ctx} />;
    case 'media':
      return <MediaField desc={desc} value={value} onChange={onChange} path={path} label={label} ctx={ctx} />;
    case 'array':
      return <ArrayField desc={desc} value={value} onChange={onChange} path={path} label={label} ctx={ctx} />;
    case 'object':
      return (
        <fieldset className={path ? 'rounded-lg border border-gray-200 p-3' : ''}>
          {path && <legend className="px-1 text-sm font-medium text-gray-700">{label}</legend>}
          <ObjectFields desc={desc} value={value} onChange={onChange} path={path} ctx={ctx} />
        </fieldset>
      );
    case 'union': {
      const v = (value as Obj | undefined) ?? {};
      const kind = String(v[desc.discriminator] ?? '');
      const opt = desc.options[kind];
      return opt ? <ObjectFields desc={opt} value={v} onChange={(x) => onChange({ ...(x as Obj), [desc.discriminator]: kind })} path={path} ctx={ctx} /> : null;
    }
    case 'enum':
      return (
        <div>
          <label htmlFor={id} className="mb-1 block text-sm font-medium text-gray-700">{label}</label>
          <select id={id} value={String(value ?? '')} onChange={(e) => onChange(desc.options.find((o) => String(o) === e.target.value))} className={`${input} border-gray-300`}>
            {value === undefined && <option value="">Not set</option>}
            {desc.options.map((o) => (
              <option key={String(o)} value={String(o)}>{typeof o === 'string' ? fieldLabel(o) : o}</option>
            ))}
          </select>
          <ErrorText id={id} error={ctx.errors[path]} />
        </div>
      );
    case 'number':
      return (
        <div>
          <label htmlFor={id} className="mb-1 block text-sm font-medium text-gray-700">{label}</label>
          <input
            id={id}
            type="number"
            min={desc.min}
            max={desc.max}
            step={desc.int ? 1 : 'any'}
            value={typeof value === 'number' ? value : ''}
            onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))}
            className={`${input} ${ctx.errors[path] ? 'border-red-400' : 'border-gray-300'}`}
          />
          <ErrorText id={id} error={ctx.errors[path]} />
        </div>
      );
    case 'boolean':
      return (
        <label className="flex items-center gap-2 text-sm text-gray-700">
          <input type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} />
          {label}
        </label>
      );
  }
}
