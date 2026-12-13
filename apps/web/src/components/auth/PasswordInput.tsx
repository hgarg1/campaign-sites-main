'use client';

import { forwardRef, useState, type InputHTMLAttributes, type KeyboardEvent, type ReactNode } from 'react';
import { ExclamationTriangleIcon, EyeIcon, EyeSlashIcon, LockClosedIcon } from '@heroicons/react/20/solid';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { EASE_EMPHASIS, EASE_ENTER } from '@/lib/motion';
import { type PasswordPolicy, validatePasswordAgainstPolicy } from '@/lib/password-policy';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'className'> & {
  id: string;
  label: ReactNode;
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
  { label: 'Too weak', emoji: '😬', color: '#ef4444', pill: 'bg-red-50 text-red-700 ring-red-200' },
  { label: 'Weak', emoji: '😕', color: '#f97316', pill: 'bg-orange-50 text-orange-700 ring-orange-200' },
  { label: 'Fair', emoji: '🙂', color: '#f59e0b', pill: 'bg-amber-50 text-amber-800 ring-amber-200' },
  { label: 'Good', emoji: '👍', color: '#65a30d', pill: 'bg-lime-50 text-lime-800 ring-lime-200' },
  { label: 'Strong', emoji: '💪', color: '#10b981', pill: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
];
const EMPTY_SEGMENT = '#e5e7eb';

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

/** A ring that fills and draws a tick when its rule is met. */
function RuleMark({ met }: { met: boolean }) {
  return (
    <svg viewBox="0 0 20 20" className="h-5 w-5 shrink-0" aria-hidden="true">
      <motion.circle
        cx="10"
        cy="10"
        r="8"
        strokeWidth="2"
        initial={false}
        animate={{ fill: met ? '#10b981' : 'rgba(255,255,255,0)', stroke: met ? '#10b981' : '#d1d5db', scale: met ? [1, 1.18, 1] : 1 }}
        transition={{ duration: 0.3, ease: EASE_EMPHASIS }}
        style={{ transformOrigin: '10px 10px' }}
      />
      <motion.path
        d="M6 10.4l2.6 2.6L14 7.6"
        fill="none"
        stroke="#ffffff"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        initial={false}
        animate={{ pathLength: met ? 1 : 0, opacity: met ? 1 : 0 }}
        transition={{ duration: 0.28, delay: met ? 0.08 : 0, ease: 'easeOut' }}
      />
    </svg>
  );
}

/**
 * The meter and the live checklist under a new-password field.
 *
 * The meter's segments fill one after another in the strength's colour, the
 * verdict swaps in with its emoji, and each rule draws its tick as it is met.
 * Motion is decoration only: every state is also in the text, and the whole
 * block honours reduced motion (framer skips the movement, colours still change).
 */
export function PasswordRequirements({ id, password, policy }: { id: string; password: string; policy: PasswordPolicy }) {
  const { checks } = validatePasswordAgainstPolicy(password, policy);
  const score = passwordStrength(password, policy);
  const tone = STRENGTH[score];
  // Something typed always lights the first segment, so "Too weak" is visible.
  const filled = password ? Math.max(score, 1) : 0;
  const reqs = requirementList(policy);
  const metCount = reqs.filter((r) => checks[r.key]).length;
  const allMet = metCount === reqs.length;

  return (
    <MotionConfig reducedMotion="user">
      <div id={id} className="mt-3 overflow-hidden rounded-2xl border border-gray-200 bg-gradient-to-br from-white to-slate-50 p-4 shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-1.5 text-sm font-semibold text-gray-800">
            <span aria-hidden="true">🔐</span>
            Password strength
          </span>
          <span className="relative inline-flex h-7 items-center" aria-live="polite">
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.span
                key={password ? tone.label : 'empty'}
                initial={{ opacity: 0, y: 8, scale: 0.9 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -8, scale: 0.9, transition: { duration: 0.12 } }}
                transition={{ duration: 0.22, ease: EASE_EMPHASIS }}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${
                  password ? tone.pill : 'bg-gray-100 text-gray-600 ring-gray-200'
                }`}
              >
                <span aria-hidden="true">{password ? tone.emoji : '⌨️'}</span>
                {password ? tone.label : 'Start typing'}
              </motion.span>
            </AnimatePresence>
          </span>
        </div>

        <div className="mt-3 grid grid-cols-4 gap-1.5" aria-hidden="true">
          {[1, 2, 3, 4].map((n) => (
            <span key={n} className="relative h-2 overflow-hidden rounded-full bg-gray-200">
              <motion.span
                className="absolute inset-0 origin-left rounded-full"
                initial={false}
                animate={{ scaleX: n <= filled ? 1 : 0, backgroundColor: n <= filled ? tone.color : EMPTY_SEGMENT }}
                transition={{ scaleX: { duration: 0.32, delay: (n - 1) * 0.06, ease: EASE_ENTER }, backgroundColor: { duration: 0.25 } }}
              />
            </span>
          ))}
        </div>

        <div className="mt-4 flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">Requirements</span>
          <span className="text-xs font-medium tabular-nums text-gray-500">
            {metCount} of {reqs.length} met
          </span>
        </div>
        <ul className="mt-2 grid gap-2 sm:grid-cols-2">
          {reqs.map((req) => {
            const met = checks[req.key];
            return (
              <motion.li
                key={req.key}
                initial={false}
                animate={{ scale: met ? [1, 1.03, 1] : 1 }}
                transition={{ duration: 0.3, ease: EASE_EMPHASIS }}
                className={`flex items-center gap-2.5 rounded-xl border px-3 py-2 text-sm transition-colors duration-base ${
                  met ? 'border-emerald-200 bg-emerald-50/80 text-emerald-800' : 'border-gray-200 bg-white text-gray-600'
                }`}
              >
                <RuleMark met={met} />
                <span className={met ? 'font-medium' : ''}>{req.label}</span>
                <span className="sr-only">{met ? ' (met)' : ' (not met yet)'}</span>
              </motion.li>
            );
          })}
        </ul>

        <AnimatePresence initial={false}>
          {allMet && (
            <motion.p
              key={score === 4 ? 'strong' : 'ok'}
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0, transition: { duration: 0.15 } }}
              className="overflow-hidden text-sm font-medium text-emerald-700"
            >
              <motion.span
                initial={{ y: 6 }}
                animate={{ y: 0 }}
                transition={{ duration: 0.25, ease: EASE_EMPHASIS }}
                className="mt-3 flex items-center gap-1.5"
              >
                <span aria-hidden="true">{score === 4 ? '🎉' : '✅'}</span>
                {score === 4 ? 'Great password. It meets every requirement.' : 'Meets every requirement. A few more characters makes it stronger.'}
              </motion.span>
            </motion.p>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}
