'use client';

import { useEffect, useRef, type ComponentType, type ReactNode, type SVGProps } from 'react';
import { CheckIcon } from '@heroicons/react/20/solid';
import { MarketingLayout } from '@/components/marketing-layout';

/**
 * The frame for the password reset pages: the form on the left, and on large
 * screens a panel that shows the three steps of a reset and which one the
 * visitor is on. Below `lg` the panel gives way to a compact step bar above
 * the form, so the sense of progress survives on a phone.
 */

export const RESET_STEPS = ['Request a link', 'Check your inbox', 'Choose a new password'] as const;

/** 0, 1, 2 for the steps above; 3 once the password is changed. */
export type ResetStep = 0 | 1 | 2 | 3;

const ASSURANCES = [
  'Your campaign sites stay live while you’re locked out.',
  'We never email passwords, only a link that works once, for 1 hour.',
  'Only the newest link you requested will work.',
];

export function AuthShell({ step, children }: { step: ResetStep; children: ReactNode }) {
  return (
    <MarketingLayout>
      <section className="relative min-h-screen overflow-hidden bg-gradient-to-b from-blue-50 via-white to-purple-50 px-4 pb-16 pt-28 sm:px-6">
        {/* Soft colour behind the card, as on the home page; purely decorative. */}
        <div aria-hidden="true" className="pointer-events-none absolute -left-32 top-24 h-80 w-80 rounded-full bg-blue-200/40 blur-3xl" />
        <div aria-hidden="true" className="pointer-events-none absolute -right-24 bottom-10 h-96 w-96 rounded-full bg-purple-200/40 blur-3xl" />

        <div className="relative mx-auto grid w-full max-w-5xl overflow-hidden rounded-3xl border border-white/70 bg-white shadow-modal lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="p-6 sm:p-10">
            <StepBar step={step} />
            <div key={step} className="motion-safe:animate-fade-in-up">
              {children}
            </div>
          </div>
          <StepPanel step={step} />
        </div>
      </section>
    </MarketingLayout>
  );
}

function StepBar({ step }: { step: ResetStep }) {
  const current = Math.min(step, 2);
  return (
    <div className="mb-8 lg:hidden">
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-blue-700">
        {step === 3 ? 'All done' : `Step ${current + 1} of 3 · ${RESET_STEPS[current]}`}
      </p>
      <ol className="grid grid-cols-3 gap-1.5" aria-hidden="true">
        {RESET_STEPS.map((label, i) => (
          <li
            key={label}
            className={`h-1.5 rounded-full transition-colors duration-base ${
              i <= current || step === 3 ? 'bg-gradient-to-r from-blue-600 to-purple-600' : 'bg-gray-200'
            }`}
          />
        ))}
      </ol>
    </div>
  );
}

function StepPanel({ step }: { step: ResetStep }) {
  return (
    <aside className="relative hidden overflow-hidden bg-gradient-to-br from-blue-600 via-indigo-600 to-purple-700 p-10 text-white lg:flex lg:flex-col">
      <div aria-hidden="true" className="pointer-events-none absolute -right-20 -top-20 h-64 w-64 rounded-full bg-white/10 blur-2xl" />
      <p className="text-xs font-semibold uppercase tracking-wider text-blue-100">Password reset</p>
      <h2 className="mt-2 text-2xl font-bold leading-tight">Back into your campaign in three steps</h2>

      <ol className="mt-8 space-y-1">
        {RESET_STEPS.map((label, i) => {
          const done = i < step;
          const current = i === step;
          return (
            <li key={label} className="flex items-center gap-3 py-2" aria-current={current ? 'step' : undefined}>
              <span
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold transition-colors duration-base ${
                  done
                    ? 'bg-white text-indigo-700'
                    : current
                      ? 'bg-white/15 text-white ring-2 ring-white'
                      : 'bg-white/10 text-blue-100'
                }`}
              >
                {done ? <CheckIcon className="h-4 w-4" aria-hidden="true" /> : i + 1}
              </span>
              <span className={current ? 'font-semibold text-white' : done ? 'text-white/90' : 'text-blue-100/80'}>
                {label}
                <span className="sr-only">{done ? ' (done)' : current ? ' (current step)' : ''}</span>
              </span>
            </li>
          );
        })}
      </ol>

      <ul className="mt-auto space-y-3 border-t border-white/20 pt-6 text-sm text-blue-50">
        {ASSURANCES.map((text) => (
          <li key={text} className="flex gap-2.5">
            <CheckIcon className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" aria-hidden="true" />
            <span>{text}</span>
          </li>
        ))}
      </ul>
    </aside>
  );
}

type Icon = ComponentType<SVGProps<SVGSVGElement>>;

const TONES = {
  brand: 'bg-gradient-to-br from-blue-600 to-purple-600 text-white shadow-floating',
  success: 'bg-emerald-100 text-emerald-700 ring-8 ring-emerald-50',
  warning: 'bg-amber-100 text-amber-700 ring-8 ring-amber-50',
} as const;

/**
 * The icon tile and heading block every state of these pages opens with.
 * `focusOnMount` is for states reached by an action (link sent, password
 * changed): the page scrolls back to the top and focus moves to the heading,
 * so the new state is seen, and announced by screen readers.
 */
export function AuthHeader({
  icon: Icon,
  tone = 'brand',
  title,
  focusOnMount = false,
  children,
}: {
  icon: Icon;
  tone?: keyof typeof TONES;
  title: string;
  focusOnMount?: boolean;
  children?: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!focusOnMount) return;
    window.scrollTo({ top: 0 });
    heading.current?.focus({ preventScroll: true });
  }, [focusOnMount]);

  return (
    <header className="mb-8">
      <span className={`mb-5 inline-flex h-12 w-12 items-center justify-center rounded-2xl ${TONES[tone]}`}>
        <Icon className="h-6 w-6" aria-hidden="true" />
      </span>
      <h1 ref={heading} tabIndex={-1} className="text-3xl font-bold tracking-tight text-gray-900 focus:outline-none sm:text-4xl">
        {title}
      </h1>
      {children && <div className="mt-3 text-pretty text-md leading-relaxed text-gray-600">{children}</div>}
    </header>
  );
}

const BUTTON_BASE =
  'inline-flex w-full items-center justify-center gap-2 rounded-full px-6 py-3 font-semibold transition duration-fast ease-enter focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-60';

export const primaryButtonClass = `${BUTTON_BASE} bg-gradient-to-r from-blue-600 to-purple-600 text-white shadow-raised hover:shadow-floating hover:from-blue-700 hover:to-purple-700`;
export const secondaryButtonClass = `${BUTTON_BASE} border border-gray-300 bg-white text-gray-800 hover:border-blue-300 hover:bg-blue-50/50`;

export function Spinner() {
  return (
    <span
      aria-hidden="true"
      className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-none"
    />
  );
}
