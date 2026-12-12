'use client';

/**
 * BILL-22 (docs/BILLING_PLAN.md): the launch switch. Shows whether payment is enforced and which
 * plan new organizations start on, the checklist that must pass before either goes live, and
 * (with billing:plans) changes them. Turning enforcement off is always allowed.
 */
import { useCallback, useEffect, useState } from 'react';
import { announceChange, liveJson, useLiveRefresh } from '@/lib/live';
import { useToast } from '@/components/admin/shared/ToastContext';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import type { ChecklistItem } from '@/lib/billing/launch';

interface LaunchData {
  config: { enforce: boolean; defaultPlan: string };
  checklist: ChecklistItem[];
  manualSteps: string[];
  withoutAccount: number;
  legacyDays: number;
}

interface PlanChoice {
  key: string;
  name: string;
  active: boolean;
  selfServe: boolean;
  priceUsdMonthly: number | null;
}

const inputClass = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';
const dateIn = (days: number) => {
  const d = new Date(Date.now() + days * 86_400_000);
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
};

export function LaunchSwitch({ plans, canChange, onChanged }: { plans: PlanChoice[]; canChange: boolean; onChanged: () => void }) {
  const { showToast } = useToast();
  const { confirm } = useConfirm();
  const [data, setData] = useState<LaunchData | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [checked, setChecked] = useState<boolean[]>([]);
  const [nextPlan, setNextPlan] = useState('');

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const res = await fetch('/api/admin/billing/launch', { cache: 'no-store' });
      if (!res.ok) throw new Error();
      const body = (await res.json()) as LaunchData;
      setData(body);
      setNextPlan((p) => p || body.config.defaultPlan);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);
  // Slow: the checklist asks Stripe whether the catalogue is in step.
  useLiveRefresh(
    async (signal) => {
      setData(await liveJson<LaunchData>(await fetch('/api/admin/billing/launch', { cache: 'no-store', signal })));
      setFailed(false);
    },
    { enabled: data !== null || failed, paused: busy, editing: reason !== '', cadence: 'slow', topics: ['admin:billing'] },
  );

  if (failed && !data) {
    return (
      <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 sm:col-span-2">
        <span>
          <span aria-hidden="true">⚠️</span> Couldn’t load the launch checklist.
        </span>
        <button type="button" onClick={load} className="rounded-lg border border-red-300 bg-white px-3 py-1 font-medium text-red-800 hover:bg-red-100">
          Try again
        </button>
      </div>
    );
  }
  if (!data) return <p className="text-sm text-gray-600 sm:col-span-2">Loading the launch checklist…</p>;

  const planName = (key: string) => plans.find((p) => p.key === key)?.name ?? key;
  const choices = plans.filter((p) => p.key === 'legacy' || (p.active && p.selfServe && p.priceUsdMonthly !== null));
  const ready = data.checklist.every((c) => c.ok);
  const confirmed = data.manualSteps.every((_, i) => checked[i]);
  const legacyUntil = dateIn(data.legacyDays);

  const send = async (change: { enforce?: boolean; defaultPlan?: string }, done: string) => {
    setBusy(true);
    try {
      const res = await fetch('/api/admin/billing/launch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...change, reason, confirmManual: confirmed }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast('error', 'Not changed', body.error ?? 'The change was refused');
        await load();
        return;
      }
      showToast('success', done);
      announceChange('admin:billing');
      setReason('');
      await load();
      onChanged();
    } catch {
      showToast('error', 'Not changed', 'Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  const toggleEnforce = async () => {
    if (!reason.trim()) {
      showToast('error', 'Not changed', 'Give a reason first.');
      return;
    }
    const on = !data.config.enforce;
    const ok = await confirm({
      title: on ? 'Enforce payment?' : 'Stop enforcing payment?',
      emoji: on ? '🚦' : '🛑',
      confirmLabel: on ? 'Enforce payment' : 'Stop enforcing',
      destructive: !on,
      body: on ? (
        <p>
          Once any grace ends, an organization without a paid or arranged plan can’t start builds, AI actions, photo cut-outs or addition previews.
          Its sites, domains and forms stay live, and it can still publish. Organizations on Legacy are unaffected until their Legacy ends.
        </p>
      ) : (
        <p>Nothing will be refused for non-payment; refusals are only logged. Plan limits and features still apply.</p>
      ),
    });
    if (ok === null) return;
    await send({ enforce: on }, on ? 'Payment is enforced' : 'Payment is no longer enforced');
  };

  const changeDefault = async () => {
    if (!reason.trim()) {
      showToast('error', 'Not changed', 'Give a reason first.');
      return;
    }
    if (nextPlan === data.config.defaultPlan) return;
    const leavingLegacy = data.config.defaultPlan === 'legacy' && nextPlan !== 'legacy';
    const ok = await confirm({
      title: `New organizations start on ${planName(nextPlan)}?`,
      emoji: '🆕',
      confirmLabel: `Start them on ${planName(nextPlan)}`,
      body: leavingLegacy ? (
        <>
          <p>Organizations created from now on start on {planName(nextPlan)} and pay for it online.</p>
          <p className="mt-2">
            {data.withoutAccount.toLocaleString()} {data.withoutAccount === 1 ? 'organization has' : 'organizations have'} no account yet. Each keeps
            Legacy until {legacyUntil}. Their owners are told over the next few hours, then 14 and 3 days before it ends. If new organizations go back to starting on Legacy, their end date is removed.
          </p>
        </>
      ) : nextPlan === 'legacy' ? (
        <p>
          Organizations created from now on start on Legacy. Organizations whose Legacy was given an end date at launch get Legacy back with no end
          date, even if it has already ended. Other organizations keep their plans.
        </p>
      ) : (
        <p>Organizations created from now on start on {planName(nextPlan)}. Organizations that exist keep their plans.</p>
      ),
    });
    if (ok === null) return;
    await send({ defaultPlan: nextPlan }, `New organizations start on ${planName(nextPlan)}`);
  };

  const goingLive = (!data.config.enforce || nextPlan !== 'legacy') && !(ready && confirmed);
  return (
    <div className="space-y-4 rounded-xl border border-gray-200 bg-white p-4 sm:col-span-2">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <p className="text-sm font-medium text-gray-700">
            <span aria-hidden="true">🚦</span> Payment enforced
          </p>
          <p className="mt-1 text-lg font-semibold text-gray-900">{data.config.enforce ? 'On' : 'Off'}</p>
          <p className="mt-1 text-xs text-gray-600">
            {data.config.enforce
              ? 'An organization without a paid or arranged plan, once any grace period ends, can’t start builds, AI actions, photo cut-outs or addition previews. Its sites stay live.'
              : 'Nothing is refused for non-payment; it is only logged. Plan limits and features apply either way.'}
          </p>
        </div>
        <div>
          <p className="text-sm font-medium text-gray-700">
            <span aria-hidden="true">🆕</span> Plan for new organizations
          </p>
          <p className="mt-1 text-lg font-semibold text-gray-900">{planName(data.config.defaultPlan)}</p>
          <p className="mt-1 text-xs text-gray-600">
            {data.config.defaultPlan === 'legacy'
              ? `They get Legacy, with no charge. ${data.withoutAccount.toLocaleString()} ${data.withoutAccount === 1 ? 'has' : 'have'} no account yet.`
              : 'They choose and pay for a plan on their billing page.'}
          </p>
        </div>
      </div>

      <div>
        <h3 className="text-sm font-semibold text-gray-900">
          <span aria-hidden="true">🧾</span> Before either goes live
        </h3>
        <ul className="mt-2 space-y-1.5" aria-label="Launch checklist">
          {data.checklist.map((c) => (
            <li key={c.key} className="text-sm text-gray-800">
              <span aria-hidden="true">{c.ok ? '✅' : '❌'}</span> <span className="font-medium">{c.label}</span>
              <span className="sr-only">{c.ok ? ': done' : ': not done'}</span>
              <span className="text-gray-600"> · {c.detail}</span>
            </li>
          ))}
        </ul>
        {canChange && (
          <fieldset className="mt-3">
            <legend className="text-sm text-gray-700">Checked by hand in Stripe’s dashboard:</legend>
            {data.manualSteps.map((step, i) => (
              <label key={step} className="mt-1 flex items-start gap-2 text-sm text-gray-800">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={!!checked[i]}
                  onChange={(e) => setChecked((c) => Object.assign([...c], { [i]: e.target.checked }))}
                />
                {step}
              </label>
            ))}
          </fieldset>
        )}
      </div>

      {canChange ? (
        <div className="grid gap-3 border-t border-gray-100 pt-4 sm:grid-cols-[1fr,auto,auto] sm:items-end">
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-gray-700">Reason</span>
            <input className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="Launch of online billing" />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-gray-700">New organizations start on</span>
            <select className={inputClass} value={nextPlan} onChange={(e) => setNextPlan(e.target.value)}>
              {choices.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={changeDefault}
              disabled={busy || nextPlan === data.config.defaultPlan || (nextPlan !== 'legacy' && !(ready && confirmed))}
              className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-800 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span aria-hidden="true">🆕</span> Change
            </button>
            <button
              type="button"
              onClick={toggleEnforce}
              disabled={busy || (!data.config.enforce && !(ready && confirmed))}
              className={`rounded-lg px-3 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50 ${
                data.config.enforce ? 'border border-red-300 bg-white text-red-700 hover:bg-red-50' : 'bg-blue-600 text-white hover:bg-blue-700'
              }`}
            >
              <span aria-hidden="true">🚦</span> {data.config.enforce ? 'Stop enforcing' : 'Enforce payment'}
            </button>
          </div>
          {goingLive && (
            <p className="text-xs text-gray-600 sm:col-span-3">
              <span aria-hidden="true">🔒</span> Enforcing payment, or starting new organizations on a paid plan, waits for every item above to be done
              and checked. Stopping enforcement or going back to Legacy never waits (it is still made on production).
            </p>
          )}
        </div>
      ) : (
        <p className="text-xs text-gray-600">
          <span aria-hidden="true">🔒</span> Changing these needs the billing:plans claim.
        </p>
      )}
    </div>
  );
}
