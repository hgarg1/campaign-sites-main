'use client';

/**
 * BILL-13: the tenant billing page. The plan, its standing and usage; the plans on offer, from
 * billing_plans, with checkout for an owner; the Stripe portal for a subscription; recent
 * invoices for owners and admins; and the return from checkout or the portal's plan switch
 * (?checkout=done|cancelled|switched).
 *
 * Who sees what (B7): every member sees the plan and usage; owners and admins of an org that
 * pays for itself see the account and invoices; only an owner gets the buttons that change it.
 */
import { liveJson, useLiveRefresh } from '@/lib/live';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '@/components/ui/toast';
import { PlanMeters } from '@/components/tenant/billing/PlanMeters';
import { STANDING_CHANGED, standingCacheKey } from '@/components/tenant/billing/StandingBanner';
import { PLAN_SUMMARIES } from '@/lib/plans';
import { formatUsd } from '@/lib/usage-format';
import type { BillingInvoice, BillingPlanCard, BillingSummary } from '@/lib/billing/summary';
import { topics } from '@/lib/live-topics';

type Note = { tone: 'green' | 'amber' | 'blue' | 'red'; emoji: string; text: string };

const dateLabel = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

const NOTE_TONES: Record<Note['tone'], string> = {
  green: 'border-green-200 bg-green-50 text-green-900',
  amber: 'border-amber-200 bg-amber-50 text-amber-900',
  blue: 'border-brand-200 bg-brand-50 text-brand-900',
  red: 'border-red-200 bg-red-50 text-red-900',
};

function NoteBox({ note }: { note: Note }) {
  return (
    <p role="status" className={`mb-6 flex items-start gap-2 rounded-xl border p-4 text-sm font-medium ${NOTE_TONES[note.tone]}`}>
      <span aria-hidden="true">{note.emoji}</span>
      {note.text}
    </p>
  );
}

/** The account may have changed (back from Stripe): read it again, banner included. */
const refreshAll = (orgId: string, reload: () => void) => {
  try {
    sessionStorage.removeItem(standingCacheKey(orgId));
  } catch {
    /* nothing cached */
  }
  reload();
  window.dispatchEvent(new Event(STANDING_CHANGED));
};

async function post(url: string, body?: unknown): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: r.ok, data };
}

/** The return from Stripe Checkout, read once and then dropped from the address bar. */
function useCheckoutReturn(orgId: string, reload: () => void): Note | null {
  const [note, setNote] = useState<Note | null>(null);
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    const params = new URLSearchParams(window.location.search);
    const result = params.get('checkout');
    if (!result) return;
    window.history.replaceState(null, '', window.location.pathname);
    if (result === 'cancelled') {
      setNote({ tone: 'blue', emoji: '↩️', text: 'Checkout was cancelled. No change was made and nothing was charged.' });
      return;
    }
    if (result === 'switched') {
      // Back from the portal's plan switch: Stripe tells us by webhook, usually within seconds.
      setNote({ tone: 'green', emoji: '🔁', text: 'Your plan change is saved. If it isn’t shown below yet, it will be within a few minutes.' });
      // Not cleared on unmount: the guard above runs this once, and a late reload is harmless.
      for (const ms of [4000, 20000]) window.setTimeout(() => refreshAll(orgId, reload), ms);
      return;
    }
    if (result !== 'done') return;
    const sessionId = params.get('session_id');
    setNote({ tone: 'blue', emoji: '⏳', text: 'Confirming your payment…' });
    post(`/api/tenant/${orgId}/billing/checkout/sync`, { sessionId })
      .then(({ ok, data }) => {
        if (!ok) {
          setNote({ tone: 'amber', emoji: '⚠️', text: typeof data.error === 'string' ? data.error : 'We couldn’t confirm the payment yet. It will show here shortly.' });
        } else if (data.synced) {
          setNote({ tone: 'green', emoji: '✅', text: 'Payment received. Your new plan is active.' });
        } else {
          setNote({ tone: 'amber', emoji: '⏳', text: 'Your payment is still being confirmed. Your plan will update here within a few minutes.' });
        }
      })
      .catch(() => setNote({ tone: 'amber', emoji: '⚠️', text: 'We couldn’t confirm the payment yet. It will show here shortly.' }))
      .finally(() => refreshAll(orgId, reload));
  }, [orgId, reload]);
  return note;
}

/**
 * Whether the org holds this plan, so it is "Your plan" with nothing to buy. Free is held while the
 * org is on it. A paid plan is held while it is paid for, arranged, or unpaid on a subscription
 * (paid or cancelled in the portal first). A cancelled plan, even in its grace, an ended one, and
 * one never paid for (`NONE`, e.g. kept from a payer that stopped paying) are chosen afresh.
 */
export function heldPlan(s: Pick<BillingSummary, 'usage' | 'account'>, key: string): boolean {
  if (s.usage.plan.key !== key) return false;
  if (key === FREE) return true;
  if (s.usage.account?.status === 'NONE') return false;
  return (!s.usage.ended || s.usage.overdue) && !s.account?.cancelled;
}

const price = (p: BillingPlanCard) => (p.priceUsdMonthly === null ? 'Custom' : `$${p.priceUsdMonthly.toLocaleString('en-US')}`);
/** B14: the Free plan, where organizations start; never bought, and not gone back to here. */
const FREE = 'free';

/**
 * Why an org cannot choose a plan here, in one line; null when an owner can. The link carries the
 * action. `offerOk`: the Enterprise price our team set (BILL-18) can still be started.
 */
function plansNote(s: BillingSummary): { emoji: string; text: string; contact?: boolean; offerOk?: boolean } | null {
  if (s.usage.billedThrough) return { emoji: '🏛️', text: 'The organization that pays for yours chooses the plan.' };
  if (s.role !== 'OWNER' && s.role !== 'ADMIN') return { emoji: '🔒', text: 'Billing is managed by your organization’s owners.' };
  if (!s.canChange) return { emoji: '🔒', text: 'Only an owner of your organization can choose or change the plan.' };
  if (s.account?.arranged) {
    return s.account.enterpriseOffer && s.online === 'on'
      ? { emoji: '🤝', text: 'Your plan was arranged with our team, who set the Enterprise price below for you.', offerOk: true }
      : { emoji: '🤝', text: 'Your plan was arranged with our team.', contact: true };
  }
  // Its own price, negotiated: changed with our team, never switched here.
  if (s.account?.subscribed && s.usage.plan.key === 'enterprise') return { emoji: '🏢', text: 'Your Enterprise plan changes with our team.', contact: true };
  if (s.online === 'unknown') return { emoji: '⚠️', text: 'We couldn’t reach online billing just now. Try again in a minute.' };
  if (s.online === 'off') return { emoji: '📞', text: 'Plans can’t be bought online yet.', contact: true };
  // Stripe will not switch a subscription with an unpaid invoice; paying it comes first.
  if (s.account?.subscribed && s.usage.overdue) return { emoji: '⛔', text: 'Pay the open invoice under Manage plan, card and invoices first; then you can switch plans.' };
  return null;
}

function PlanCards({ s, busy, onChoose }: { s: BillingSummary; busy: string | null; onChoose: (p: BillingPlanCard) => void }) {
  const note = plansNote(s);
  const current = (p: BillingPlanCard) => heldPlan(s, p.key);
  return (
    <>
      {note && (
        <p className="mb-4 flex flex-wrap items-center gap-2 text-sm text-gray-700">
          <span aria-hidden="true">{note.emoji}</span>
          {note.text}
          {note.contact && (
            <Link href="/contact" className="font-medium text-brand-700 hover:text-brand-900">
              Contact our team →
            </Link>
          )}
        </p>
      )}
      <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-4" aria-label="Plans">
        {s.plans.map((p) => {
          const copy = PLAN_SUMMARIES.find((c) => c.name === p.name);
          const mine = current(p);
          const canBuy = !note && p.selfServe && !mine && p.key !== FREE;
          // BILL-18: Enterprise at the price our team set for this organization; on an Enterprise plan our
          // team arranged too, to start paying for it (never offered to an org paying through Stripe).
          const offer = p.key === 'enterprise' ? s.account?.enterpriseOffer ?? null : null;
          const canStart = !!offer && (!note || note.offerOk === true);
          return (
            <li
              key={p.key}
              className={`flex flex-col rounded-xl border p-5 ${mine ? 'border-brand-400 bg-brand-50' : copy?.popular ? 'border-brand-200 bg-white' : 'border-gray-200 bg-white'}`}
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 font-bold text-gray-900">
                  <span aria-hidden="true">{copy?.emoji ?? '📦'}</span>
                  {p.name}
                </h3>
                {mine ? (
                  <span className="rounded-full bg-brand px-2 py-0.5 text-xs font-medium text-white">
                    <span aria-hidden="true">📍</span> Your plan
                  </span>
                ) : (
                  copy?.popular && (
                    <span className="rounded-full border border-brand-300 px-2 py-0.5 text-xs font-medium text-brand-800">
                      <span aria-hidden="true">⭐</span> Most popular
                    </span>
                  )
                )}
              </div>
              <p className="text-2xl font-bold text-gray-900">
                {offer ? `$${offer.amountUsd.toLocaleString('en-US')}` : p.key === FREE ? 'Free' : price(p)}
                {(offer || !!p.priceUsdMonthly) && (
                  <span className="text-sm font-normal text-gray-600">/{offer?.interval === 'year' ? 'year' : 'month'}</span>
                )}
              </p>
              {offer && (
                <p className="mt-1 flex items-center gap-1.5 text-sm font-medium text-brand-800">
                  <span aria-hidden="true">🤝</span> Your price, set with our team
                </p>
              )}
              {copy && <p className="mt-1 text-sm text-gray-600">{copy.tagline}</p>}
              {copy && (
                <ul className="mt-4 flex-1 space-y-1.5">
                  {copy.highlights.map((h) => (
                    <li key={h} className="flex items-start gap-2 text-sm text-gray-700">
                      <span aria-hidden="true">✅</span>
                      {h}
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-5">
                {canStart ? (
                  <button
                    type="button"
                    onClick={() => onChoose(p)}
                    disabled={busy !== null}
                    aria-busy={busy === p.key}
                    className="rounded-lg bg-brand px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <span aria-hidden="true">{busy === p.key ? '⏳' : '🏢'}</span> {busy === p.key ? 'Opening…' : mine ? `Start paying for ${p.name}` : `Start ${p.name}`}
                  </button>
                ) : p.key === FREE ? (
                  mine ? (
                    <p className="text-sm text-gray-600">
                      <span aria-hidden="true">✏️</span> Drafts only. Choose a plan to build and publish.
                    </p>
                  ) : null
                ) : !p.selfServe ? (
                  <Link href="/contact" className="inline-block rounded-lg border border-brand-300 bg-white px-3 py-1.5 text-sm font-medium text-brand-700 hover:bg-brand-50">
                    <span aria-hidden="true">✉️</span> Talk to us
                  </Link>
                ) : canBuy ? (
                  <button
                    type="button"
                    onClick={() => onChoose(p)}
                    disabled={busy !== null}
                    aria-busy={busy === p.key}
                    className="rounded-lg bg-brand px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <span aria-hidden="true">{busy === p.key ? '⏳' : s.account?.subscribed ? '🔁' : '🛒'}</span>{' '}
                    {busy === p.key ? 'Opening…' : s.account?.subscribed ? `Switch to ${p.name}` : `Choose ${p.name}`}
                  </button>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
      <p className="mt-4 text-xs text-gray-600">
        Prices are in US dollars a month{s.account?.enterpriseOffer?.interval === 'year' ? ' (your Enterprise price is yearly)' : ''} and exclude applicable tax. An upgrade is charged the difference straight away; a downgrade or cancellation
        takes effect at the end of the period already paid for. Sites and domains you already have keep working after a downgrade.{' '}
        <Link href="/pricing" className="font-medium text-brand-700 hover:text-brand-900">
          Compare plans in detail →
        </Link>
      </p>
    </>
  );
}

const INVOICE_STATUS: Record<string, { emoji: string; label: string }> = {
  paid: { emoji: '✅', label: 'Paid' },
  open: { emoji: '⏳', label: 'Due' },
  void: { emoji: '⚪', label: 'Void' },
  uncollectible: { emoji: '⚠️', label: 'Unpaid' },
};

function Invoices({ s }: { s: BillingSummary }) {
  if (!s.account) {
    return (
      <p className="text-sm text-gray-600">
        {s.usage.billedThrough ? 'Invoices go to the organization that pays for yours.' : 'Invoices are shown to your organization’s owners and admins.'}
      </p>
    );
  }
  if (s.invoicesFailed) {
    return (
      <p className="flex items-center gap-2 text-sm text-gray-700">
        <span aria-hidden="true">⚠️</span> Invoices couldn’t be loaded just now. Try again in a minute.
      </p>
    );
  }
  if (!s.invoices || s.invoices.length === 0) {
    return (
      <p className="text-sm text-gray-600">
        {s.account.hasCustomer
          ? 'No invoices yet.'
          : 'Invoices for a plan arranged with our team are sent to you directly. Invoices for a plan bought here will be listed here.'}
      </p>
    );
  }
  return (
    <ul className="divide-y divide-gray-100" aria-label="Recent invoices">
      {s.invoices.map((i: BillingInvoice) => {
        const st = INVOICE_STATUS[i.status ?? ''] ?? { emoji: '🧾', label: i.status ?? 'Unknown' };
        return (
          <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
            <span className="text-gray-900">
              {dateLabel(i.created)}
              {i.number && <span className="ml-2 text-gray-600">{i.number}</span>}
            </span>
            <span className="flex items-center gap-3">
              <span className="font-medium text-gray-900">{formatUsd(i.totalUsd)}</span>
              <span className="rounded-full border border-gray-200 px-2 py-0.5 text-xs text-gray-700">
                <span aria-hidden="true">{st.emoji}</span> {st.label}
              </span>
              {i.url && (
                <a href={i.url} target="_blank" rel="noopener noreferrer" className="font-medium text-brand-700 hover:text-brand-900">
                  View<span className="sr-only"> invoice {i.number ?? dateLabel(i.created)} (opens in a new tab)</span>
                  <span aria-hidden="true"> ↗</span>
                </a>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Renewal, or a scheduled change or cancellation, while the plan is in good standing. Anything
 * wrong (overdue, unpaid, ending, ended) is the banner's, shown above on this page too.
 */
function AccountLines({ s }: { s: BillingSummary }) {
  const a = s.usage.account;
  const lines: Array<{ emoji: string; text: string }> = [];
  if (s.usage.standing === 'good' && a && s.account?.subscribed && a.currentPeriodEnd) {
    if (a.cancelAtPeriodEnd) {
      lines.push({ emoji: '🛑', text: `Cancelled: the plan ends on ${dateLabel(a.currentPeriodEnd)}. Until then nothing changes, and it can be resumed in the billing portal.` });
    } else {
      const next = a.pendingPlanKey ? s.plans.find((p) => p.key === a.pendingPlanKey)?.name ?? a.pendingPlanKey : null;
      lines.push({ emoji: '🔄', text: next ? `Changes to ${next} on ${dateLabel(a.currentPeriodEnd)}.` : `Renews on ${dateLabel(a.currentPeriodEnd)}.` });
    }
  }
  if (lines.length === 0) return null;
  return (
    <div className="mt-4 space-y-1">
      {lines.map((l) => (
        <p key={l.text} className="flex items-start gap-2 text-sm text-gray-700">
          <span aria-hidden="true">{l.emoji}</span>
          {l.text}
        </p>
      ))}
    </div>
  );
}

export function BillingView({ orgId }: { orgId: string }) {
  const toast = useToast();
  const [summary, setSummary] = useState<BillingSummary | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    setFailed(false);
    fetch(`/api/tenant/${orgId}/billing`)
      .then((r) => (r.ok ? (r.json() as Promise<BillingSummary>) : Promise.reject(new Error(String(r.status)))))
      .then(setSummary)
      .catch(() => setFailed(true));
  }, [orgId]);

  useEffect(() => {
    load();
  }, [load]);
  // LIVE-8: a plan change, payment or invoice made elsewhere (another owner, the billing provider) shows here.
  useLiveRefresh(
    async (signal) => {
      setSummary(await liveJson<BillingSummary>(await fetch(`/api/tenant/${orgId}/billing`, { cache: 'no-store', signal })));
      setFailed(false);
    },
    // Slow: the summary asks the payment provider for invoices (LIVE-12).
    // PUSH-12: not relaxed. Pooled usage is written by any pooled org's builds, editor and section AI and fits, and the domains meter by domain moves; not all publish this org's usage.
    { enabled: summary !== null || failed, paused: busy !== null, cadence: 'slow', topics: [topics.org(orgId).billing, topics.org(orgId).usage], relax: false },
  );
  const returnNote = useCheckoutReturn(orgId, load);

  const go = async (key: string, url: string, body: unknown, failTitle: string) => {
    setBusy(key);
    try {
      const { ok, data } = await post(url, body);
      if (ok && typeof data.url === 'string') {
        window.location.assign(data.url);
        return;
      }
      toast.error(failTitle, typeof data.error === 'string' ? data.error : 'Try again.');
    } catch {
      toast.error(failTitle, 'Check your connection and try again.');
    }
    setBusy(null);
  };

  const choose = async (p: BillingPlanCard) => {
    if (!summary) return;
    await go(p.key, `/api/tenant/${orgId}/billing/checkout`, { plan: p.key }, 'Checkout didn’t start');
  };

  const openPortal = () => go('portal', `/api/tenant/${orgId}/billing/portal`, undefined, 'The billing portal didn’t open');

  if (failed && !summary) {
    return (
      <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 sm:p-6 text-red-900">
        <p className="flex items-center gap-2 font-semibold">
          <span aria-hidden="true">⚠️</span> Billing couldn’t be loaded.
        </p>
        <button type="button" onClick={load} className="mt-3 rounded-lg bg-white px-3 py-1.5 text-sm font-medium text-gray-900 ring-1 ring-inset ring-gray-300 hover:bg-gray-50">
          <span aria-hidden="true">🔄</span> Try again
        </button>
      </div>
    );
  }

  const s = summary;
  const manage = s?.canChange && s.online !== 'off' && s.account && !s.account.arranged && (s.account.subscribed || s.account.hasCustomer);

  return (
    <div className="space-y-8">
      {returnNote && <NoteBox note={returnNote} />}

      <section aria-labelledby="billing-plan" aria-busy={!s} className="rounded-xl border border-gray-200 bg-white p-4 sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 id="billing-plan" className="flex items-center gap-2 text-lg font-bold text-gray-900">
            <span aria-hidden="true">💳</span> Your billing
          </h2>
          {manage && (
            <button
              type="button"
              onClick={openPortal}
              disabled={busy !== null}
              aria-busy={busy === 'portal'}
              className="rounded-lg border border-brand-300 bg-white px-3 py-1.5 text-sm font-medium text-brand-700 hover:bg-brand-50 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <span aria-hidden="true">{busy === 'portal' ? '⏳' : '⚙️'}</span>{' '}
              {busy === 'portal' ? 'Opening…' : s?.account?.subscribed ? 'Manage plan, card and invoices' : 'Past invoices and card'}
            </button>
          )}
        </div>
        {!s ? (
          <p className="text-sm text-gray-600">Loading your plan…</p>
        ) : (
          <>
            {s.online === 'off' && !s.paying && !s.usage.billedThrough && (
              <p className="mb-4 rounded-lg border border-brand-200 bg-brand-50 p-4 text-sm text-brand-900">
                <span aria-hidden="true">📦</span> Online billing isn’t connected yet, so nothing is charged here. Any plan you arranged with our team is
                unchanged and invoiced directly.
              </p>
            )}
            <PlanMeters usage={s.usage} billingHref={null} renewHint={false} headingLevel={3} />
            <AccountLines s={s} />
          </>
        )}
      </section>

      <section aria-labelledby="billing-plans" className="rounded-xl border border-gray-200 bg-white p-4 sm:p-6">
        <h2 id="billing-plans" className="mb-4 flex items-center gap-2 text-lg font-bold text-gray-900">
          <span aria-hidden="true">🧭</span> Plans
        </h2>
        {s ? <PlanCards s={s} busy={busy} onChoose={choose} /> : <p className="text-sm text-gray-600">Loading plans…</p>}
      </section>

      <section aria-labelledby="billing-invoices" className="rounded-xl border border-gray-200 bg-white p-4 sm:p-6">
        <h2 id="billing-invoices" className="mb-2 flex items-center gap-2 text-lg font-bold text-gray-900">
          <span aria-hidden="true">🧾</span> Invoices
        </h2>
        {s ? <Invoices s={s} /> : <p className="text-sm text-gray-600">Loading invoices…</p>}
      </section>
    </div>
  );
}
