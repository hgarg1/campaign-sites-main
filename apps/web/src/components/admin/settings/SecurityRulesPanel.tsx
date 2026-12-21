'use client';

import { useEffect, useMemo, useState } from 'react';
import type { SecurityConfigValues, SecuritySettingsView } from '@/hooks/useSettings';
import { SectionLoading } from '@/components/ui/Skeleton';
import { useDialogs } from '@/components/ui/Dialogs';
import { passwordPolicyRequirementText } from '@/lib/password-policy';
import { useToast } from '../shared/ToastContext';

interface SecurityRulesPanelProps {
  settings: SecuritySettingsView | null;
  loading: boolean;
  error: Error | null;
  onSave: (config: SecurityConfigValues, justification: string) => Promise<string | null>;
  /** Whether the draft differs from the saved rules. */
  onDirtyChange?: (dirty: boolean) => void;
}

type Group = keyof SecurityConfigValues;
type NumberField = {
  group: Group;
  key: string;
  label: string;
  unit: (n: number) => string;
  hint: (n: number) => string;
  step?: number;
};

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const duration = (minutes: number) =>
  minutes % 1440 === 0 ? plural(minutes / 1440, 'day') : minutes % 60 === 0 ? plural(minutes / 60, 'hour') : plural(minutes, 'minute');

const NUMBERS: Record<string, NumberField> = {
  minLength: { group: 'password', key: 'minLength', label: 'Minimum length', unit: (n) => plural(n, 'character'), hint: () => 'Longer beats complex: 12 or more is a good floor.' },
  expiryDays: {
    group: 'password',
    key: 'expiryDays',
    label: 'Expires after',
    unit: (n) => (n === 0 ? 'Never' : plural(n, 'day')),
    hint: (n) => (n === 0 ? 'Passwords never expire. 0 turns expiry off.' : `After ${plural(n, 'day')}, the next sign-in asks for a new password.`),
    step: 30,
  },
  historyCount: {
    group: 'password',
    key: 'historyCount',
    label: 'Remember earlier passwords',
    unit: (n) => (n === 0 ? 'None' : plural(n, 'password')),
    hint: (n) => (n === 0 ? 'Any earlier password may be used again.' : `A new password cannot match the last ${plural(n, 'one', 'ones')}.`),
  },
  maxAgeDays: {
    group: 'session',
    key: 'maxAgeDays',
    label: 'A sign-in lasts',
    unit: (n) => plural(n, 'day'),
    hint: (n) => `After ${plural(n, 'day')}, the user signs in again. Sessions already open keep their own end date until then.`,
  },
  windowMinutes: {
    group: 'attempts',
    key: 'windowMinutes',
    label: 'Counting window',
    unit: duration,
    hint: (n) => `Failures older than ${duration(n)} stop counting; a user at a limit is told when to try again.`,
    step: 5,
  },
  loginPerEmailAndIp: {
    group: 'attempts',
    key: 'loginPerEmailAndIp',
    label: 'Sign-in, from one address',
    unit: (n) => plural(n, 'failure'),
    hint: () => 'Failed sign-ins for one email from one IP address.',
  },
  loginPerEmail: {
    group: 'attempts',
    key: 'loginPerEmail',
    label: 'Sign-in, from anywhere',
    unit: (n) => plural(n, 'failure'),
    hint: () => 'Failed sign-ins for one email from every address together. Never below the one-address limit.',
    step: 5,
  },
  changePasswordPerAccount: {
    group: 'attempts',
    key: 'changePasswordPerAccount',
    label: 'Password change',
    unit: (n) => plural(n, 'wrong password'),
    hint: () => 'Wrong current passwords per account when changing it.',
  },
};

const TOGGLES = [
  { key: 'requireUppercase', label: 'An uppercase letter', sample: 'A' },
  { key: 'requireLowercase', label: 'A lowercase letter', sample: 'a' },
  { key: 'requireNumber', label: 'A number', sample: '7' },
  { key: 'requireSpecial', label: 'A special character', sample: '#' },
] as const;

const FIELD_LABELS: Record<string, string> = {
  ...Object.fromEntries(Object.values(NUMBERS).map((f) => [`${f.group}.${f.key}`, f.label])),
  ...Object.fromEntries(TOGGLES.map((t) => [`password.${t.key}`, `Requires ${t.label.toLowerCase()}`])),
};

const clone = (c: SecurityConfigValues): SecurityConfigValues => JSON.parse(JSON.stringify(c));

/** Every field that differs between two configs, as "group.key". */
function differences(a: SecurityConfigValues, b: SecurityConfigValues): string[] {
  const out: string[] = [];
  for (const group of ['password', 'session', 'attempts'] as const) {
    for (const [key, value] of Object.entries(a[group])) {
      if ((b[group] as Record<string, unknown>)[key] !== value) out.push(`${group}.${key}`);
    }
  }
  return out;
}

const valueOf = (c: SecurityConfigValues, path: string) => {
  const [group, key] = path.split('.') as [Group, string];
  return (c[group] as Record<string, number | boolean>)[key];
};

function show(path: string, value: number | boolean) {
  if (typeof value === 'boolean') return value ? 'required' : 'not required';
  const key = path.split('.')[1];
  return NUMBERS[key]?.unit(value) ?? String(value);
}

function Section({ emoji, title, subtitle, children }: { emoji: string; title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <section className="bg-white rounded-2xl border border-gray-200 shadow-sm">
      <header className="flex items-start gap-3 border-b border-gray-100 px-4 py-4 sm:px-6">
        <span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gray-50 text-xl ring-1 ring-gray-100">
          {emoji}
        </span>
        <div>
          <h3 className="text-base font-semibold text-gray-900">{title}</h3>
          <p className="text-sm text-gray-500">{subtitle}</p>
        </div>
      </header>
      <div className="divide-y divide-gray-100">{children}</div>
    </section>
  );
}

function NumberRow({
  field,
  value,
  bounds,
  base,
  disabled,
  onChange,
}: {
  field: NumberField;
  value: number;
  bounds: [number, number];
  base: number;
  disabled: boolean;
  onChange: (n: number) => void;
}) {
  const [min, max] = bounds;
  const step = field.step ?? 1;
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const id = `sec-${field.group}-${field.key}`;
  const commit = (raw: string) => {
    const n = Math.round(Number(raw));
    const next = Number.isFinite(n) && raw.trim() !== '' ? Math.min(max, Math.max(min, n)) : value;
    setDraft(String(next));
    if (next !== value) onChange(next);
  };
  const changed = value !== base;
  return (
    <div className="grid grid-cols-1 gap-3 px-4 py-4 sm:grid-cols-[1fr_auto] sm:items-center sm:px-6">
      <div className="min-w-0">
        <label htmlFor={id} className="flex items-center gap-2 text-sm font-medium text-gray-900">
          {field.label}
          {changed && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700 ring-1 ring-amber-200">Unsaved</span>}
        </label>
        <p className="mt-0.5 text-xs text-gray-500">{field.hint(value)}</p>
      </div>
      <div className="flex items-center gap-3 sm:justify-end">
        <div className={`inline-flex items-stretch overflow-hidden rounded-lg border ${disabled ? 'border-gray-200 bg-gray-50' : 'border-gray-300 bg-white focus-within:ring-2 focus-within:ring-blue-500'}`}>
          {!disabled && (
            <button
              type="button"
              aria-label={`Decrease ${field.label.toLowerCase()}`}
              disabled={value <= min}
              onClick={() => onChange(Math.max(min, value - step))}
              className="min-w-11 px-2.5 text-gray-500 hover:bg-gray-50 hover:text-gray-900 disabled:opacity-30 sm:min-w-0"
            >
              −
            </button>
          )}
          <input
            id={id}
            type="number"
            inputMode="numeric"
            min={min}
            max={max}
            step={step}
            value={draft}
            disabled={disabled}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={(e) => commit(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && commit((e.target as HTMLInputElement).value)}
            className="min-h-11 w-20 border-0 bg-transparent py-1.5 text-center sm:min-h-0 text-sm font-semibold tabular-nums text-gray-900 focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
          />
          {!disabled && (
            <button
              type="button"
              aria-label={`Increase ${field.label.toLowerCase()}`}
              disabled={value >= max}
              onClick={() => onChange(Math.min(max, value + step))}
              className="min-w-11 px-2.5 text-gray-500 hover:bg-gray-50 hover:text-gray-900 disabled:opacity-30 sm:min-w-0"
            >
              +
            </button>
          )}
        </div>
        <span className="min-w-0 text-sm text-gray-600 sm:w-32">{field.unit(value)}</span>
      </div>
      <p className="text-[11px] text-gray-400 sm:col-span-2 -mt-2">
        Allowed: {min.toLocaleString()}–{max.toLocaleString()}
      </p>
    </div>
  );
}

function Toggle({ checked, label, sample, disabled, changed, onChange }: { checked: boolean; label: string; sample: string; disabled: boolean; changed: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 transition-colors ${checked ? 'border-blue-200 bg-blue-50/60' : 'border-gray-200 bg-white'} ${disabled ? 'cursor-default' : 'cursor-pointer hover:border-blue-300'}`}>
      <span aria-hidden className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg font-mono text-sm font-bold ${checked ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-400'}`}>
        {sample}
      </span>
      <span className="flex-1 text-sm text-gray-800">
        {label}
        {changed && <span className="ml-2 text-[11px] font-semibold text-amber-700">• unsaved</span>}
      </span>
      <span className="relative inline-flex">
        <input type="checkbox" role="switch" className="peer sr-only" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
        <span className="h-5 w-9 rounded-full bg-gray-300 transition-colors peer-checked:bg-blue-600 peer-focus-visible:ring-2 peer-focus-visible:ring-blue-500 peer-focus-visible:ring-offset-2 peer-disabled:opacity-60" />
        <span className="pointer-events-none absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform peer-checked:translate-x-4" />
      </span>
    </label>
  );
}

/**
 * The sign-in and password rules (lib/security-config): each one shown with its
 * bounds and editable by an admin with the settings and security write
 * permissions. Saving asks why, and the change is audited.
 */
export function SecurityRulesPanel({ settings, loading, error, onSave, onDirtyChange }: SecurityRulesPanelProps) {
  const dialogs = useDialogs();
  const { showToast } = useToast();
  const [draft, setDraft] = useState<SecurityConfigValues | null>(null);
  const [saving, setSaving] = useState(false);

  // Reseeded only when the rules themselves change (a save, or the latest taken), not when the
  // live refresh brings back the same rules: edits under way are never replaced.
  const configKey = settings ? JSON.stringify(settings.config) : '';
  useEffect(() => {
    if (settings) setDraft(clone(settings.config));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [configKey]);

  const changed = useMemo(() => (settings && draft ? differences(draft, settings.config) : []), [draft, settings]);
  const differsFromDefaults = useMemo(() => (settings && draft ? differences(draft, settings.defaults).length > 0 : false), [draft, settings]);
  const requirements = useMemo(() => (draft ? [...passwordPolicyRequirementText(draft.password), ...(settings?.always.password ?? [])] : []), [draft, settings]);

  // The page holds a change made elsewhere aside while there are edits (LIVE-13).
  useEffect(() => {
    onDirtyChange?.(changed.length > 0);
  }, [changed.length, onDirtyChange]);

  // Leaving with unsaved changes asks first.
  useEffect(() => {
    if (changed.length === 0) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [changed.length]);

  if (loading && !settings) {
    return (
      <div className="bg-white rounded-2xl border border-gray-200 p-8">
        <SectionLoading />
      </div>
    );
  }
  if (error || !settings || !draft) {
    return (
      <div className="rounded-2xl border border-red-200 bg-red-50 p-4 sm:p-6 text-sm text-red-700">
        Could not load the security rules{error ? ` (${error.message})` : ''}.
      </div>
    );
  }

  const readOnly = !settings.canEdit;
  const set = (group: Group, key: string, value: number | boolean) =>
    setDraft((d) => {
      if (!d) return d;
      const next = clone(d);
      (next[group] as Record<string, number | boolean>)[key] = value;
      // Keep the limit from anywhere at or above the one-address limit.
      if (next.attempts.loginPerEmail < next.attempts.loginPerEmailAndIp) {
        if (key === 'loginPerEmailAndIp') next.attempts.loginPerEmail = next.attempts.loginPerEmailAndIp;
        else next.attempts.loginPerEmailAndIp = next.attempts.loginPerEmail;
      }
      return next;
    });

  const row = (key: string) => {
    const field = NUMBERS[key];
    const value = (draft[field.group] as Record<string, number>)[key];
    const base = (settings.config[field.group] as Record<string, number>)[key];
    return <NumberRow key={key} field={field} value={value} base={base} bounds={settings.bounds[key]} disabled={readOnly || saving} onChange={(n) => set(field.group, key, n)} />;
  };

  const save = async () => {
    const tightening = changed.some((p) => {
      const before = valueOf(settings.config, p);
      const after = valueOf(draft, p);
      return (p === 'session.maxAgeDays' && (after as number) < (before as number)) || (p === 'password.expiryDays' && after !== 0 && (before === 0 || (after as number) < (before as number)));
    });
    const justification = await dialogs.prompt({
      title: `Save ${plural(changed.length, 'change')} to the security rules?`,
      emoji: '🔐',
      tone: tightening ? 'warning' : 'info',
      body: (
        <div className="space-y-3">
          <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200 text-sm">
            {changed.map((p) => (
              <li key={p} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <span className="text-gray-700">{FIELD_LABELS[p] ?? p}</span>
                <span className="flex items-center gap-1.5 tabular-nums">
                  <span className="text-gray-400 line-through">{show(p, valueOf(settings.config, p))}</span>
                  <span aria-hidden className="text-gray-400">→</span>
                  <span className="font-semibold text-gray-900">{show(p, valueOf(draft, p))}</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-gray-500">
            Takes effect on every server within about 30 seconds.
            {tightening && ' Shorter sign-ins and new expiry apply at each user’s next check, so some people will be asked to sign in again or choose a new password.'}
          </p>
        </div>
      ),
      label: 'Why are the rules changing? (kept in the audit log)',
      placeholder: 'e.g. Aligning with the campaign’s security review',
      multiline: true,
      required: true,
      confirmLabel: 'Save rules',
    });
    if (justification === null) return;
    setSaving(true);
    try {
      const problem = await onSave(draft, justification);
      if (problem) {
        await dialogs.alert({ title: 'The rules were not saved', body: problem, emoji: '🚫', tone: 'danger' });
      } else {
        showToast('success', 'Security rules saved', `${plural(changed.length, 'change')}, recorded in the audit log.`);
      }
    } catch (e) {
      await dialogs.alert({ title: 'The rules were not saved', body: e instanceof Error ? e.message : 'The server could not be reached.', emoji: '📡', tone: 'danger' });
    } finally {
      setSaving(false);
    }
  };

  const updated = settings.updatedAt ? new Date(settings.updatedAt) : null;

  return (
    <div className="space-y-6 pb-24">
      <div className="flex flex-col gap-3 rounded-2xl border border-gray-200 bg-gradient-to-br from-slate-50 to-white p-4 sm:p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <span aria-hidden className="text-2xl">🛡️</span>
          <div>
            <p className="text-sm font-medium text-gray-900">
              {readOnly ? 'The rules in force. You can view them; changing them needs the settings and security write permissions.' : 'The rules in force. Change any of them within its allowed range; every save is audited.'}
            </p>
            <p className="mt-0.5 text-xs text-gray-500">
              {updated
                ? `Last changed ${updated.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}${settings.updatedBy ? ` by ${settings.updatedBy}` : ''}.`
                : 'Never changed here: these are the built-in defaults.'}
            </p>
          </div>
        </div>
        {!readOnly && differsFromDefaults && (
          <button
            type="button"
            onClick={() => setDraft(clone(settings.defaults))}
            disabled={saving}
            className="min-h-11 self-start rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 sm:min-h-0 sm:self-auto"
          >
            ↺ Use the defaults
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="space-y-6">
          <Section emoji="🔑" title="Passwords" subtitle="What a new password must contain, how long it lasts, and whether old ones may return">
            {row('minLength')}
            <div className="px-4 py-4 sm:px-6">
              <p className="text-sm font-medium text-gray-900">Must include</p>
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {TOGGLES.map((t) => (
                  <Toggle
                    key={t.key}
                    label={t.label}
                    sample={t.sample}
                    checked={draft.password[t.key]}
                    changed={draft.password[t.key] !== settings.config.password[t.key]}
                    disabled={readOnly || saving}
                    onChange={(v) => set('password', t.key, v)}
                  />
                ))}
              </div>
            </div>
            {row('expiryDays')}
            {row('historyCount')}
          </Section>

          <Section emoji="⏳" title="Sessions" subtitle="How long a sign-in lasts before the user signs in again">
            {row('maxAgeDays')}
            <div className="px-4 py-4 sm:px-6">
              <p className="text-sm font-medium text-gray-900">Always ends sooner when</p>
              <ul className="mt-2 flex flex-wrap gap-2">
                {settings.always.sessionEndsWhen.map((e) => (
                  <li key={e} className="rounded-full bg-gray-100 px-3 py-1 text-xs text-gray-700">
                    {e}
                  </li>
                ))}
              </ul>
            </div>
          </Section>

          <Section emoji="🚦" title="Attempt limits" subtitle="Failed attempts allowed before someone has to wait">
            {row('windowMinutes')}
            {row('loginPerEmailAndIp')}
            {row('loginPerEmail')}
            {row('changePasswordPerAccount')}
          </Section>
        </div>

        <aside className="space-y-4 xl:sticky xl:top-6 xl:self-start">
          <div className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-gray-500">What users will see</h4>
            <p className="mt-3 text-sm font-medium text-gray-900">A password needs</p>
            <ul className="mt-2 space-y-1.5">
              {requirements.map((r) => (
                <li key={r} className="flex items-start gap-2 text-sm text-gray-700">
                  <span aria-hidden className="mt-0.5 text-emerald-600">✓</span>
                  {r}
                </li>
              ))}
            </ul>
            <dl className="mt-4 space-y-2 border-t border-gray-100 pt-4 text-sm">
              <div className="flex justify-between gap-3">
                <dt className="text-gray-500">Expires</dt>
                <dd className="font-medium text-gray-900">{draft.password.expiryDays === 0 ? 'Never' : `every ${plural(draft.password.expiryDays, 'day')}`}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-gray-500">Reuse blocked</dt>
                <dd className="font-medium text-gray-900">{draft.password.historyCount === 0 ? 'No' : `last ${draft.password.historyCount}`}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-gray-500">Signed in for</dt>
                <dd className="font-medium text-gray-900">{plural(draft.session.maxAgeDays, 'day')}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-gray-500">Lockout after</dt>
                <dd className="text-right font-medium text-gray-900">
                  {draft.attempts.loginPerEmailAndIp} / {duration(draft.attempts.windowMinutes)}
                </dd>
              </div>
            </dl>
          </div>
        </aside>
      </div>

      {!readOnly && changed.length > 0 && (
        <div className="fixed inset-x-0 bottom-4 z-30 flex justify-center px-4">
          <div role="region" aria-label="Unsaved security changes" className="flex w-full max-w-xl items-center gap-3 rounded-2xl bg-gray-900 px-4 py-3 text-white shadow-2xl ring-1 ring-black/10">
            <span aria-hidden>✏️</span>
            <p className="flex-1 text-sm">{plural(changed.length, 'unsaved change')}</p>
            <button
              type="button"
              onClick={() => setDraft(clone(settings.config))}
              disabled={saving}
              className="rounded-lg px-3 py-1.5 text-sm text-gray-300 hover:bg-white/10 hover:text-white"
            >
              Discard
            </button>
            <button
              type="button"
              onClick={save}
              disabled={saving}
              className="rounded-lg bg-blue-500 px-4 py-1.5 text-sm font-semibold text-white hover:bg-blue-400 disabled:opacity-60"
            >
              {saving ? 'Saving…' : 'Review & save'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
