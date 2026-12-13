'use client';

/**
 * BILL-14: one tenant-wide line when billing needs attention:
 * - ⚠️ a payment overdue, inside its grace (with the date for owners and admins);
 * - ⛔ still unpaid after it (paid features off, B13), or no plan at all;
 * - ⏳ a plan ending on a date (cancelled, or an arranged plan that ended, in its grace), or a
 *   plan our team arranged ending within two weeks (owners and admins only);
 * - 🆓 on the Free plan (B14): drafts only, until a plan is chosen.
 * Each says what still works and who can act. Only an owner gets the button, and not on the
 * billing page, where the banner stays (that page's own lines do not repeat it) and is read
 * fresh. Silent when the standing cannot be read.
 */
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { BillingStanding } from '@/lib/billing/summary';

const TTL_MS = 2 * 60_000;
const CACHE_PREFIX = 'billing_standing_';
export const standingCacheKey = (orgId: string) => `${CACHE_PREFIX}${orgId}`;
/** BillingView fires this after reading the account again (back from Stripe). */
export const STANDING_CHANGED = 'billing-standing-changed';

/** On sign-out: the next person in this tab must not see the last one's banner (B7). */
export function clearStandingCaches(): void {
  try {
    for (const k of Object.keys(sessionStorage)) if (k.startsWith(CACHE_PREFIX)) sessionStorage.removeItem(k);
  } catch {
    /* storage blocked: nothing was cached */
  }
}

const dateLabel = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });

function readCache(orgId: string): BillingStanding | null {
  try {
    const raw = sessionStorage.getItem(standingCacheKey(orgId));
    if (!raw) return null;
    const { at, data } = JSON.parse(raw) as { at: number; data: BillingStanding };
    return Date.now() - at < TTL_MS ? data : null;
  } catch {
    return null;
  }
}

type Banner = { emoji: string; title: string; body: string; tone: 'amber' | 'red' | 'blue' };

/** `here`: shown on the billing page itself, where the owner's action is below. */
export function bannerText(s: BillingStanding, here = false): Banner | null {
  const by = s.until ? ` by ${dateLabel(s.until)}` : '';
  const works = s.enforce
    ? 'New builds and AI actions are paused. Your sites, domains and forms stay live.'
    : 'Your sites, domains and forms keep working.';
  const owner = (action: string) =>
    s.canChange ? (here ? `You can ${action} below.` : `Under Settings → Billing, you can ${action}.`) : `An owner of your organization can ${action}.`;

  if (s.billedThrough) {
    if (s.kind === 'free') {
      return {
        emoji: '🆓',
        tone: 'blue',
        title: 'The organization that pays for yours is on the Free plan.',
        body: 'Drafts only: building, writing with AI and publishing need a paid plan, which its owners can choose.',
      };
    }
    if (s.kind === 'past_due') return { emoji: '⚠️', tone: 'amber', title: 'The organization that pays for yours has an overdue payment.', body: 'Its owners need to update the payment details. Nothing has changed for you yet.' };
    if (s.kind === 'unpaid') return { emoji: '⛔', tone: 'red', title: 'The organization that pays for yours hasn’t paid for its plan.', body: `${works} Paid features are off until its owners pay.` };
    if (s.kind === 'ending') return { emoji: '⏳', tone: 'amber', title: 'The plan of the organization that pays for yours is ending.', body: 'Its owners can choose a plan. Nothing has changed for you yet.' };
    if (s.kind === 'lapsed') return { emoji: '⛔', tone: 'red', title: 'The organization that pays for yours has no active plan.', body: `${works} Its owners can choose a plan.` };
    return null;
  }
  switch (s.kind) {
    case 'free':
      return {
        emoji: '🆓',
        tone: 'blue',
        title: 'You’re on the Free plan, for drafts.',
        body: `Edit your site as much as you like. Building it, writing with AI and publishing need a paid plan. ${owner('choose one')}`,
      };
    case 'past_due':
      return {
        emoji: '⚠️',
        tone: 'amber',
        title: 'Your plan’s payment is overdue.',
        body: s.canChange ? `Update the payment details${by} to keep your ${s.planName} plan.` : `An owner of your organization needs to update the payment details${by}.`,
      };
    case 'unpaid':
      return {
        emoji: '⛔',
        tone: 'red',
        title: `Your ${s.planName} plan hasn’t been paid.`,
        body: `${works} Paid features are off and the limits are lower until the open invoice is paid; then everything comes back at once. ${owner('pay it')}`,
      };
    case 'ending':
      return {
        emoji: '⏳',
        tone: 'amber',
        title: s.until ? `Your ${s.planName} plan ends on ${dateLabel(s.until)}.` : `Your ${s.planName} plan is ending.`,
        body: `Nothing changes until then. ${owner('choose a plan to keep paid features')}`,
      };
    case 'lapsed':
      return {
        emoji: '⛔',
        tone: 'red',
        title: s.ended ? `Your ${s.planName} plan has ended.` : 'Your organization has no active plan.',
        body: `${works}${s.ended ? ' Paid features are off and the limits are lower until a plan is chosen.' : ''} ${owner('choose a plan')}`,
      };
    case 'comp_ending':
      if (!s.until) return null;
      return {
        emoji: '⏳',
        tone: 'amber',
        title: `The plan arranged with our team ends on ${dateLabel(s.until)}.`,
        body: s.arranged
          ? `Contact our team to extend it. After ${dateLabel(s.until)}, ${s.canChange ? (here ? 'you can choose a plan below' : 'you can choose a plan under Settings → Billing') : 'an owner of your organization can choose a plan'}.`
          : `${owner('choose a plan to keep your limits and features')}`,
      };
    default:
      return null;
  }
}

export function StandingBanner({ orgId }: { orgId: string }) {
  const path = usePathname();
  const onBillingPage = !!path?.endsWith('/settings/billing');
  const [standing, setStanding] = useState<BillingStanding | null>(null);

  useEffect(() => {
    let active = true;
    const load = (fresh: boolean) => {
      const cached = fresh ? null : readCache(orgId);
      if (cached) {
        setStanding(cached);
        return;
      }
      fetch(`/api/tenant/${orgId}/billing/standing`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data: BillingStanding | null) => {
          if (!active || !data) return;
          setStanding(data);
          try {
            sessionStorage.setItem(standingCacheKey(orgId), JSON.stringify({ at: Date.now(), data }));
          } catch {
            /* storage full or blocked: ask again next page */
          }
        })
        .catch(() => {});
    };
    // The billing page reads it fresh: it may be the return from paying.
    load(onBillingPage);
    const changed = () => load(true);
    window.addEventListener(STANDING_CHANGED, changed);
    return () => {
      active = false;
      window.removeEventListener(STANDING_CHANGED, changed);
    };
  }, [orgId, onBillingPage]);

  if (!standing) return null;
  const text = bannerText(standing, onBillingPage);
  if (!text) return null;
  const tones =
    text.tone === 'red'
      ? 'border-red-200 bg-red-50 text-red-900'
      : text.tone === 'blue'
        ? 'border-brand-200 bg-brand-50 text-brand-900'
        : 'border-amber-200 bg-amber-50 text-amber-900';
  return (
    <section aria-label="Billing" className={`mb-6 flex flex-wrap items-start justify-between gap-3 rounded-xl border p-4 ${tones}`}>
      <div className="flex items-start gap-3">
        <span aria-hidden="true" className="text-xl leading-none">
          {text.emoji}
        </span>
        <div>
          <p className="font-semibold">{text.title}</p>
          <p className="mt-0.5 text-sm">{text.body}</p>
        </div>
      </div>
      {standing.canChange && !onBillingPage && (
        <Link
          href={`/tenant/${orgId}/settings/billing`}
          className="shrink-0 rounded-lg bg-white px-3 py-1.5 text-sm font-medium text-gray-900 shadow-sm ring-1 ring-inset ring-gray-300 hover:bg-gray-50"
        >
          <span aria-hidden="true">💳</span> {standing.kind === 'free' ? 'Choose a plan' : 'Go to billing'}
        </Link>
      )}
    </section>
  );
}
