'use client';

/**
 * BILL-8: what a tenant sees when the plan refuses something: what happened, in
 * the server's words, which plan would allow it, and where to go next. Used
 * wherever a gate can refuse: a new site, domains, integrations, cut-outs, child
 * organizations, uploads, builds and AI.
 *
 * BILL-13: a plan is chosen on the billing page ("See plans"), which also says when
 * that has to go through our team (a plan we arranged, or before online billing is on).
 */
import Link from 'next/link';
import { useEffect, useRef } from 'react';
import type { PlanRefusal } from '@/lib/billing/refusal-client';

const PLAN_NAMES: Record<string, string> = { free: 'Free', starter: 'Starter', growth: 'Growth', enterprise: 'Enterprise' };
const planName = (key: string) => PLAN_NAMES[key] ?? key.charAt(0).toUpperCase() + key.slice(1);

function look(r: PlanRefusal): { emoji: string; title: string } {
  switch (r.reason) {
    case 'plan_feature':
      return { emoji: '🔒', title: 'Not included in your plan' };
    case 'plan_limit':
      return { emoji: '🚀', title: 'You’ve reached your plan’s limit' };
    case 'billing_lapsed':
      return { emoji: '⏸️', title: 'Paused until the plan is renewed' };
    case 'free_plan':
      return { emoji: '🆓', title: 'The Free plan is for drafts' };
    case 'build_quota_exceeded':
      return { emoji: '🏗️', title: 'This month’s builds are used' };
    case 'llm_budget_exceeded':
      return { emoji: '🤖', title: 'This month’s AI budget is used' };
  }
}

/** The sentence after the server's own: which plan helps, who can act, or when the month resets. */
export function nextStep(r: PlanRefusal): string {
  switch (r.reason) {
    case 'plan_feature':
    case 'plan_limit': {
      const which = r.upgrade?.needs
        ? `The ${planName(r.upgrade.needs)} plan includes ${r.reason === 'plan_feature' ? 'it' : 'more'}.`
        : r.reason === 'plan_feature'
          ? 'Our team can set up a plan that includes it.'
          : 'A larger plan allows more.';
      const who = r.billedThrough
        ? 'The organization that pays for yours would need a different plan.'
        : 'An owner of your organization can change the plan under See plans.';
      return `${which} ${who}`;
    }
    case 'billing_lapsed':
      return r.billedThrough
        ? 'Your live sites, domains and forms keep working, and you can still publish.'
        : 'Your live sites, domains and forms keep working, and you can still publish. An owner of your organization can choose a plan under See plans.';
    case 'free_plan': {
      const which = r.upgrade?.needs ? `Plans start with ${planName(r.upgrade.needs)}.` : '';
      const who = r.billedThrough
        ? 'Your drafts are saved. The organization that pays for yours would need a paid plan.'
        : 'Your drafts are saved. An owner of your organization can choose a plan under See plans.';
      return which ? `${which} ${who}` : who;
    }
    case 'build_quota_exceeded':
    case 'llm_budget_exceeded':
      return 'It starts again on the 1st of the month (UTC). A larger plan allows more.';
  }
}

export interface UpgradePromptProps {
  refusal: PlanRefusal;
  orgId: string;
  /** Shows a Dismiss button; focus goes back to where it was before the prompt took it. */
  onDismiss?: () => void;
  /** Inside a dialog: no border, the dialog is the frame. */
  bare?: boolean;
  /** Open the links in a new tab, where leaving the page would lose unsaved work (the editor). */
  newTab?: boolean;
  /**
   * Scroll to the prompt and move focus to it when it appears, so the person who
   * clicked sees it even when the button was far down the page. Off for a heads-up
   * shown on page load.
   */
  focusOnShow?: boolean;
  /** 'alert' for a refusal of what the person just did; 'status' for a heads-up. */
  role?: 'alert' | 'status';
  className?: string;
}

export function UpgradePrompt({
  refusal,
  orgId,
  onDismiss,
  bare = false,
  newTab = false,
  focusOnShow = true,
  role = 'alert',
  className = '',
}: UpgradePromptProps) {
  const { emoji, title } = look(refusal);
  const monthly = refusal.reason === 'build_quota_exceeded' || refusal.reason === 'llm_budget_exceeded';
  const box = useRef<HTMLDivElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!focusOnShow || !box.current) return;
    const active = document.activeElement;
    returnTo.current = active instanceof HTMLElement && active !== document.body ? active : null;
    box.current.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    box.current.focus({ preventScroll: true });
  }, [focusOnShow, refusal]);

  const dismiss = () => {
    const back = returnTo.current;
    onDismiss?.();
    if (back && back.isConnected) back.focus();
  };

  const external = newTab ? { target: '_blank', rel: 'noopener noreferrer' } : {};
  const opensNewTab = newTab ? <span className="sr-only"> (opens in a new tab)</span> : null;

  return (
    <div
      ref={box}
      role={role}
      tabIndex={-1}
      className={`${bare ? '' : 'rounded-lg border border-brand-200 bg-brand-50 p-4'} text-left outline-none ${className}`}
      data-testid="upgrade-prompt"
    >
      <p className="flex items-center gap-2 font-semibold text-brand-900">
        <span aria-hidden="true">{emoji}</span>
        {title}
      </p>
      <p className="mt-1 text-sm text-brand-800">
        {refusal.error.replace(/\.?$/, '.')} {nextStep(refusal)}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Link
          href={`/tenant/${orgId}/settings/billing`}
          {...external}
          className="inline-flex items-center gap-1 rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2"
        >
          <span aria-hidden="true">💳</span> See plans{opensNewTab}
        </Link>
        <Link
          href={`/tenant/${orgId}/usage`}
          {...external}
          className="inline-flex items-center gap-1 rounded-lg border border-brand-300 bg-white px-3 py-1.5 text-sm font-medium text-brand-800 hover:bg-brand-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2"
        >
          <span aria-hidden="true">📊</span> {monthly ? 'See this month’s usage' : 'See usage'}
          {opensNewTab}
        </Link>
        {onDismiss && (
          <button
            type="button"
            onClick={dismiss}
            className="rounded-lg px-3 py-1.5 text-sm font-medium text-brand-800 hover:bg-brand-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          >
            Dismiss
          </button>
        )}
      </div>
    </div>
  );
}
