'use client';

import { forwardRef, useState, type InputHTMLAttributes, type KeyboardEvent, type ReactNode } from 'react';
import { CheckCircleIcon, ExclamationTriangleIcon, EyeIcon, EyeSlashIcon, LockClosedIcon } from '@heroicons/react/20/solid';
import { type PasswordPolicy, validatePasswordAgainstPolicy } from '@/lib/password-policy';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'className'> & {
  id: string;
  label: string;
  /** Rendered under the input (requirements, match state); its id goes in aria-describedby. */
  below?: ReactNode;
  describedBy?: string;
  invalid?: boolean;
  valid?: boolean;
};

/** A password input with a show/hide toggle and a caps-lock warning. */
export const PasswordInput = forwardRef<HTMLInputElement, Props>(function PasswordInput(
  { id, label, below, describedBy, invalid, valid, onKeyDown, onKeyUp, onBlur, ...rest },
  ref,
) {
  const [visible, setVisible] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const capsId = `${id}-caps`;
  const track = (event: KeyboardEvent<HTMLInputElement>) => setCapsLock(event.getModifierState('CapsLock'));

  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-gray-700">
        {label}
      </label>
      <div className="relative">
        <LockClosedIcon className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-400" aria-hidden="true" />
        <input
          {...rest}
          ref={ref}
          id={id}
          type={visible ? 'text' : 'password'}
          aria-invalid={invalid || undefined}
          aria-describedby={[describedBy, capsLock ? capsId : null].filter(Boolean).join(' ') || undefined}
          onKeyDown={(e) => {
            track(e);
            onKeyDown?.(e);
          }}
          onKeyUp={(e) => {
            track(e);
            onKeyUp?.(e);
          }}
          onBlur={(e) => {
            setCapsLock(false);
            onBlur?.(e);
          }}
          className={`w-full rounded-xl border bg-white py-3 pl-11 pr-20 text-gray-900 shadow-raised transition-colors duration-fast placeholder:text-gray-400 focus:outline-none focus:ring-4 ${
            invalid
              ? 'border-red-400 focus:border-red-500 focus:ring-red-100'
              : valid
                ? 'border-emerald-400 focus:border-emerald-500 focus:ring-emerald-100'
                : 'border-gray-300 focus:border-blue-500 focus:ring-blue-100'
          }`}
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-pressed={visible}
          aria-controls={id}
          className="absolute right-2 top-1/2 inline-flex -translate-y-1/2 items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-gray-600 transition-colors duration-fast hover:bg-gray-100 hover:text-gray-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"
        >
          {visible ? <EyeSlashIcon className="h-4 w-4" aria-hidden="true" /> : <EyeIcon className="h-4 w-4" aria-hidden="true" />}
          {visible ? 'Hide' : 'Show'}
          <span className="sr-only"> password</span>
        </button>
      </div>
      {capsLock && (
        <p id={capsId} className="mt-1.5 flex items-center gap-1.5 text-sm text-amber-700" aria-live="polite">
          <ExclamationTriangleIcon className="h-4 w-4" aria-hidden="true" />
          Caps Lock is on.
        </p>
      )}
      {below}
    </div>
  );
});

const CHECK_KEYS = ['minLength', 'uppercase', 'lowercase', 'number', 'special'] as const;

const RULES: Record<(typeof CHECK_KEYS)[number], { required: (p: PasswordPolicy) => boolean; label: (p: PasswordPolicy) => string }> = {
  minLength: { required: () => true, label: (p) => `${p.minLength}+ characters` },
  uppercase: { required: (p) => p.requireUppercase, label: () => 'An uppercase letter' },
  lowercase: { required: (p) => p.requireLowercase, label: () => 'A lowercase letter' },
  number: { required: (p) => p.requireNumber, label: () => 'A number' },
  special: { required: (p) => p.requireSpecial, label: () => 'A symbol, like ! or #' },
};

function requirementList(policy: PasswordPolicy) {
  return CHECK_KEYS.filter((key) => RULES[key].required(policy)).map((key) => ({ key, label: RULES[key].label(policy) }));
}

const STRENGTH = [
  { label: 'Too weak', bar: 'bg-red-500', text: 'text-red-700' },
  { label: 'Weak', bar: 'bg-orange-500', text: 'text-orange-700' },
  { label: 'Fair', bar: 'bg-amber-500', text: 'text-amber-700' },
  { label: 'Good', bar: 'bg-lime-500', text: 'text-lime-700' },
  { label: 'Strong', bar: 'bg-emerald-500', text: 'text-emerald-700' },
];

/**
 * Strength as a 0-4 score. Meeting the policy earns "Good"; length beyond it
 * earns "Strong". Below the policy the score tracks how much of it is met, so
 * the meter moves as the person types rather than jumping at the end.
 */
export function passwordStrength(password: string, policy: PasswordPolicy): number {
  if (!password) return 0;
  const reqs = requirementList(policy);
  const { checks, valid } = validatePasswordAgainstPolicy(password, policy);
  if (!valid) {
    const met = reqs.filter((r) => checks[r.key]).length;
    return Math.min(2, Math.floor((met / reqs.length) * 3));
  }
  return password.length >= Math.max(policy.minLength + 4, 14) ? 4 : 3;
}

/** The meter and the live checklist under a new-password field. */
export function PasswordRequirements({ id, password, policy }: { id: string; password: string; policy: PasswordPolicy }) {
  const { checks } = validatePasswordAgainstPolicy(password, policy);
  const score = passwordStrength(password, policy);
  const tone = STRENGTH[score];
  // Something typed always lights the first segment, so "Too weak" is visible.
  const filled = password ? Math.max(score, 1) : 0;

  return (
    <div id={id} className="mt-3 rounded-xl border border-gray-200 bg-gray-50/70 p-4">
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">Password strength</span>
        <span className={`text-xs font-semibold ${password ? tone.text : 'text-gray-400'}`} aria-live="polite">
          {password ? tone.label : 'Start typing'}
        </span>
      </div>
      <div className="mt-2 grid grid-cols-4 gap-1.5" aria-hidden="true">
        {[1, 2, 3, 4].map((n) => (
          <span
            key={n}
            className={`h-1.5 rounded-full transition-colors duration-base ${n <= filled ? tone.bar : 'bg-gray-200'}`}
          />
        ))}
      </div>
      <ul className="mt-4 grid gap-2 sm:grid-cols-2">
        {requirementList(policy).map((req) => {
          const met = checks[req.key];
          return (
            <li key={req.key} className={`flex items-center gap-2 text-sm transition-colors duration-fast ${met ? 'text-emerald-700' : 'text-gray-600'}`}>
              {met ? (
                <CheckCircleIcon className="h-5 w-5 shrink-0 text-emerald-500" aria-hidden="true" />
              ) : (
                <span aria-hidden="true" className="flex h-5 w-5 shrink-0 items-center justify-center">
                  <span className="h-3.5 w-3.5 rounded-full border-2 border-gray-300" />
                </span>
              )}
              {req.label}
              <span className="sr-only">{met ? ' (met)' : ' (not met yet)'}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
