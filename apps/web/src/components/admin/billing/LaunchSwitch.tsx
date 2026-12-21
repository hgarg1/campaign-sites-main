'use client';

/**
 * BILL-22 (docs/BILLING_PLAN.md): the launch switch. Shows whether payment is enforced, the
 * checklist that must pass before it goes on, and (with billing:plans) turns it on or off.
 * Turning enforcement off is always allowed. B14: new organizations always start on Free.
 */
import { useCallback, useEffect, useState } from 'react';
import { announceChange, liveJson, useLiveRefresh } from '@/lib/live';
import { useToast } from '@/components/admin/shared/ToastContext';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import type { ChecklistItem } from '@/lib/billing/launch';
import { topics } from '@/lib/live-topics';

interface LaunchData {
  config: { enforce: boolean };
  checklist: ChecklistItem[];
  manualSteps: string[];
}

const inputClass = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';
export function LaunchSwitch({ canChange, onChanged }: { canChange: boolean; onChanged: () => void }) {
  const { showToast } = useToast();
  const { confirm } = useConfirm();
  const [data, setData] = useState<LaunchData | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [checked, setChecked] = useState<boolean[]>([]);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const res = await fetch('/api/admin/billing/launch', { cache: 'no-store' });
      if (!res.ok) throw new Error();
      const body = (await res.json()) as LaunchData;
      setData(body);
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
    { enabled: data !== null || failed, paused: busy, editing: reason !== '', cadence: 'slow', topics: [topics.admin.billing] },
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

  const ready = data.checklist.every((c) => c.ok);
  const confirmed = data.manualSteps.every((_, i) => checked[i]);

  const send = async (change: { enforce: boolean }, done: string) => {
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
      announceChange(topics.admin.billing);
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
          Once any grace ends, an organization whose paid or arranged plan has ended can’t start builds, AI actions, photo cut-outs or addition
          previews. Its sites, domains and forms stay live, and it can still publish. Free never builds or publishes, enforced or not.
        </p>
      ) : (
        <p>Nothing will be refused for non-payment; refusals are only logged. Plan limits and features still apply, and Free stays drafts only.</p>
      ),
    });
    if (ok === null) return;
    await send({ enforce: on }, on ? 'Payment is enforced' : 'Payment is no longer enforced');
  };

  const goingLive = !data.config.enforce && !(ready && confirmed);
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
              ? 'An organization whose paid or arranged plan has ended, once any grace period ends, can’t start builds, AI actions, photo cut-outs or addition previews. Its sites stay live.'
              : 'Nothing is refused for non-payment; it is only logged. Plan limits and features apply either way, and Free stays drafts only.'}
          </p>
        </div>
        <div>
          <p className="text-sm font-medium text-gray-700">
            <span aria-hidden="true">🆓</span> New organizations
          </p>
          <p className="mt-1 text-sm text-gray-800">
            New organizations start on Free (drafts only). Enforcement decides whether plans that have ended still build.
          </p>
        </div>
      </div>

      <div>
        <h3 className="text-sm font-semibold text-gray-900">
          <span aria-hidden="true">🧾</span> Before payment is enforced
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
        <div className="grid gap-3 border-t border-gray-100 pt-4 sm:grid-cols-[1fr,auto] sm:items-end">
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-gray-700">Reason</span>
            <input className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="Launch of online billing" />
          </label>
          <div className="flex flex-wrap gap-2">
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
            <p className="text-xs text-gray-600 sm:col-span-2">
              <span aria-hidden="true">🔒</span> Enforcing payment waits for every item above to be done and checked. Stopping enforcement never waits
              (it is still made on production).
            </p>
          )}
        </div>
      ) : (
        <p className="text-xs text-gray-600">
          <span aria-hidden="true">🔒</span> Changing this needs the billing:plans claim.
        </p>
      )}
    </div>
  );
}
