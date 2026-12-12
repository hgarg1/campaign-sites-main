'use client';

/**
 * BILL-6 (docs/BILLING_PLAN.md): the plan catalogue. Anyone with billing:read sees
 * each plan's limits and features and how many organizations are on it; with
 * billing:plans an admin may change limits, features or whether new organizations
 * can be put on it. Prices are on /pricing and in Stripe, and change by deploy.
 * One organization's billing is on its page, under 💳 Billing.
 */
import { announceChange, liveJson, useLiveRefresh } from '@/lib/live';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AdminLayout } from '@/components/admin/shared';
import { PermissionGate } from '@/components/admin/rbac/PermissionGate';
import { useToast } from '@/components/admin/shared/ToastContext';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { useSystemAdminPermissions } from '@/hooks/use-system-admin-permissions';
import { PageLoading } from '@/components/ui/Skeleton';
import { formatBytes } from '@/lib/usage-format';

const READ = 'system_admin_portal:billing:read';
const PLANS = 'system_admin_portal:billing:plans';
const GB = 1024 ** 3;

const LIMITS = [
  { key: 'sites', label: 'Campaign websites', emoji: '🌐' },
  { key: 'customDomains', label: 'Custom domains', emoji: '🔗' },
  { key: 'buildsPerMonth', label: 'Builds a month', emoji: '🏗️' },
  { key: 'llmBudgetUsdPerMonth', label: 'AI budget a month ($)', emoji: '🤖' },
  { key: 'storageBytes', label: 'Media storage (GB)', emoji: '🖼️' },
] as const;
const FEATURES = [
  { key: 'crmSync', label: 'Salesforce and HubSpot sync' },
  { key: 'photoCutouts', label: 'Photo cut-outs' },
  { key: 'whiteLabel', label: 'White label' },
  { key: 'childOrgs', label: 'Organizations under it' },
  { key: 'customComponents', label: 'New components built' },
] as const;

type LimitKey = (typeof LIMITS)[number]['key'];
type FeatureKey = (typeof FEATURES)[number]['key'];

interface Plan {
  key: string;
  name: string;
  priceUsdMonthly: number | null;
  limits: Record<LimitKey, number | null>;
  features: Record<FeatureKey, boolean>;
  selfServe: boolean;
  active: boolean;
  orgCount: number;
}

interface PlansData {
  plans: Plan[];
  config: { enforce: boolean; defaultPlan: string };
}

function show(key: LimitKey, v: number | null): string {
  if (v === null) return 'Unlimited';
  if (v === 0) return 'Not included';
  if (key === 'storageBytes') return formatBytes(v);
  if (key === 'llmBudgetUsdPerMonth') return `$${v.toLocaleString()}`;
  return v.toLocaleString();
}

/** A limit as typed into the form: GB for storage, "unlimited" for null. */
const toInput = (key: LimitKey, v: number | null) => (v === null ? 'unlimited' : key === 'storageBytes' ? String(Math.round((v / GB) * 100) / 100) : String(v));

/** "unlimited", or a number of 0 or more (whole, except the AI budget and storage in GB). */
function fromInput(key: LimitKey, raw: string): number | 'unlimited' | 'bad' {
  const t = raw.trim().toLowerCase();
  if (t === 'unlimited') return 'unlimited';
  if (!/^\d+(\.\d+)?$/.test(t)) return 'bad';
  const n = Number(t);
  if (key === 'storageBytes') return Math.round(n * GB);
  if (key !== 'llmBudgetUsdPerMonth' && !Number.isInteger(n)) return 'bad';
  return n;
}

function PlanEditor({ plan, onSaved }: { plan: Plan; onSaved: () => void }) {
  const { showToast } = useToast();
  const [limits, setLimits] = useState<Record<string, string>>(() => Object.fromEntries(LIMITS.map((l) => [l.key, toInput(l.key, plan.limits[l.key])])));
  const [features, setFeatures] = useState<Record<string, boolean>>(() => ({ ...plan.features }));
  const [active, setActive] = useState(plan.active);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const parsed: Record<string, number | 'unlimited'> = {};
    for (const l of LIMITS) {
      const v = fromInput(l.key, limits[l.key] ?? '');
      if (v === 'bad') {
        showToast('error', 'Not saved', `${l.label}: type a ${l.key === 'llmBudgetUsdPerMonth' || l.key === 'storageBytes' ? '' : 'whole '}number of 0 or more, or "unlimited"`);
        return;
      }
      parsed[l.key] = v;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/billing/plans/${encodeURIComponent(plan.key)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ limits: parsed, features, active, reason }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast('error', 'Not saved', body.error ?? 'The change was refused');
        return;
      }
      showToast('success', `${plan.name} saved`);
      announceChange('admin:billing');
      setReason('');
      onSaved();
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="mt-4 space-y-3 border-t border-gray-100 pt-4" aria-label={`Change the ${plan.name} plan`}>
      <p className="text-sm text-gray-700">
        <span aria-hidden="true">⚠️</span> A change applies within a minute to the {plan.orgCount.toLocaleString()}{' '}
        {plan.orgCount === 1 ? 'organization' : 'organizations'} that get this plan, including those billed through a payer on it. Type a
        number, 0 for not included, or &quot;unlimited&quot;.
      </p>
      <p className="text-sm text-gray-700">
        Today only builds a month and the AI budget are applied; the other limits and the features take effect with the plan gates. The
        prices and what /pricing says do not change here.
      </p>
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {LIMITS.map((l) => (
          <label key={l.key} className="block text-sm">
            <span className="mb-1 block font-medium text-gray-700">{l.label}</span>
            <input
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              inputMode="decimal"
              value={limits[l.key] ?? ''}
              onChange={(e) => setLimits((s) => ({ ...s, [l.key]: e.target.value }))}
            />
          </label>
        ))}
      </div>
      <fieldset className="flex flex-wrap gap-x-6 gap-y-2">
        <legend className="mb-1 text-sm font-medium text-gray-700">Features</legend>
        {FEATURES.map((f) => (
          <label key={f.key} className="flex items-center gap-2 text-sm text-gray-800">
            <input type="checkbox" checked={!!features[f.key]} onChange={(e) => setFeatures((s) => ({ ...s, [f.key]: e.target.checked }))} />
            {f.label}
          </label>
        ))}
      </fieldset>
      <label className="flex items-center gap-2 text-sm text-gray-800">
        <input type="checkbox" checked={active} disabled={plan.key === 'legacy'} onChange={(e) => setActive(e.target.checked)} />
        Available for new arrangements and sign-ups
        {plan.key === 'legacy' && <span className="text-xs text-gray-600">(Legacy can&apos;t be retired here: existing organizations are on it.)</span>}
      </label>
      <label className="block text-sm">
        <span className="mb-1 block font-medium text-gray-700">Reason</span>
        <input
          className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          required
          maxLength={500}
        />
      </label>
      <button type="submit" disabled={busy} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">
        Save {plan.name}
      </button>
    </form>
  );
}

interface StripeState {
  connected: boolean;
  mode: 'live' | 'test' | null;
  problem: 'no_key' | 'not_a_secret_key' | 'live_key_outside_production' | 'test_key_on_production_database' | null;
  webhookSecret: boolean;
  taxActive: boolean | null;
  environment: string;
}

const WHY_NOT_CONNECTED: Record<NonNullable<StripeState['problem']>, string> = {
  no_key: 'No Stripe secret key is set for this deployment in Vercel.',
  not_a_secret_key: 'The key set in Vercel is not a Stripe secret key (sk_ or rk_).',
  live_key_outside_production: 'A live key is only ever used in production.',
  test_key_on_production_database: 'A test key is not used here, because this deployment shares production’s database (see docs/DEVELOPMENT.md).',
};
const ENVIRONMENT: Record<string, string> = { production: 'Production', preview: 'Preview', development: 'Development', local: 'Local' };

/** BILL-10: this deployment's Stripe account, and making it sell what the plans say. */
function StripeCard({ canEdit, planName }: { canEdit: boolean; planName: (key: string) => string }) {
  const { showToast } = useToast();
  const { confirm } = useConfirm();
  const [state, setState] = useState<StripeState | null>(null);
  const [failed, setFailed] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const check = useCallback(async () => {
    setFailed(false);
    setState(null);
    try {
      const res = await fetch('/api/admin/billing/stripe', { cache: 'no-store' });
      if (!res.ok) throw new Error();
      setState(await res.json());
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    check();
  }, [check]);
  // LIVE-13: the connection and catalogue sync follow changes made elsewhere (another admin, the webhook). Slow: it asks Stripe.
  useLiveRefresh(
    async (signal) => {
      setState(await liveJson<NonNullable<typeof state>>(await fetch('/api/admin/billing/stripe', { cache: 'no-store', signal })));
      setFailed(false);
    },
    { enabled: state !== null || failed, paused: syncing, cadence: 'slow', topics: ['admin:billing'] },
  );

  const sync = async () => {
    if (syncing || !state) return;
    if (state.mode === 'live') {
      const ok = await confirm({
        title: 'Sync plans to live Stripe?',
        body: 'Products, monthly prices and the customer portal in the live account change to match the plans above. Existing subscriptions keep their price.',
        confirmLabel: 'Sync to live Stripe',
        emoji: '💳',
      });
      if (ok === null) return;
    }
    setSyncing(true);
    try {
      const res = await fetch('/api/admin/billing/stripe', { method: 'POST' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast('error', 'Not synced', body.error ?? 'Stripe refused the plans');
        return;
      }
      announceChange('admin:billing');
      const made = (body.plans as { planKey: string; created: string[] }[]).filter((p) => p.created.length).map((p) => planName(p.planKey));
      showToast('success', 'Plans synced to Stripe', made.length ? `New or changed in Stripe: ${made.join(', ')}.` : 'Stripe already matched every plan.');
    } catch {
      showToast('error', 'Not synced', 'Check your connection and try again.');
    } finally {
      setSyncing(false);
    }
  };

  if (failed) {
    return (
      <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 sm:col-span-2">
        <span>
          <span aria-hidden="true">⚠️</span> Couldn’t check Stripe on this deployment.
        </span>
        <button type="button" onClick={check} className="rounded-lg border border-red-300 bg-white px-3 py-1 font-medium text-red-800 hover:bg-red-100">
          Try again
        </button>
      </div>
    );
  }

  const mode = !state ? 'Checking…' : !state.connected ? 'Not connected' : state.mode === 'live' ? 'Live' : 'Test (sandbox)';
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4 sm:col-span-2">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-gray-700"><span aria-hidden="true">💳</span> Stripe on this deployment</p>
          <p className="mt-1 text-lg font-semibold text-gray-900">
            {mode}
            {state && <span className="ml-2 text-sm font-normal text-gray-600">{ENVIRONMENT[state.environment] ?? state.environment}</span>}
          </p>
          {state && !state.connected && state.problem && <p className="mt-1 text-xs text-gray-600">{WHY_NOT_CONNECTED[state.problem]}</p>}
          {state?.connected && (
            <p className="mt-1 text-xs text-gray-600">
              <span aria-hidden="true">{state.webhookSecret ? '✅' : '⚠️'}</span>{' '}
              {state.webhookSecret ? 'Webhook signing secret is set.' : 'No webhook signing secret: payments will not reach the app until it is set in Vercel.'}
            </p>
          )}
          {state?.connected && state.taxActive === false && (
            <p className="mt-1 text-xs text-gray-600">
              <span aria-hidden="true">⚠️</span> Stripe Tax isn’t active in this account, so checkout adds no tax (unless Stripe Managed Payments handles it).
            </p>
          )}
          <p className="mt-1 text-xs text-gray-600">Products, monthly prices and the customer portal are made from the plans above.</p>
        </div>
        {canEdit && state?.connected && state.mode === 'live' && !state.webhookSecret && (
          <p className="max-w-xs text-xs text-gray-600">
            <span aria-hidden="true">🔒</span> Plans sync to live Stripe once the webhook signing secret is set.
          </p>
        )}
        {canEdit && state?.connected && !(state.mode === 'live' && !state.webhookSecret) && (
          <button
            type="button"
            onClick={sync}
            aria-disabled={syncing}
            className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-800 hover:bg-gray-50 aria-disabled:cursor-wait aria-disabled:opacity-60"
          >
            <span aria-hidden="true">🔄</span> {syncing ? 'Syncing…' : 'Sync plans to Stripe'}
          </button>
        )}
      </div>
    </div>
  );
}

function PlansView() {
  const { hasPermission } = useSystemAdminPermissions();
  const canEdit = hasPermission(PLANS);
  const [data, setData] = useState<PlansData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch('/api/admin/billing/plans', { cache: 'no-store' });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? 'Could not load plans');
      setData(body);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load plans');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);
  // LIVE-13: plans changed by another admin show here; not under a plan being edited.
  useLiveRefresh(
    async (signal) => {
      setData(await liveJson<PlansData>(await fetch('/api/admin/billing/plans', { cache: 'no-store', signal })));
      setError(null);
    },
    { enabled: data !== null || error !== null, editing: editing !== null, topics: ['admin:billing'] },
  );

  if (error) {
    return (
      <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
        <span>
          <span aria-hidden="true">⚠️</span> {error}
        </span>
        <button type="button" onClick={load} className="rounded-lg border border-red-300 bg-white px-3 py-1 font-medium text-red-800 hover:bg-red-100">
          Try again
        </button>
      </div>
    );
  }
  if (!data) return <PageLoading />;

  return (
    <div className="space-y-6">
      <section className="grid gap-3 sm:grid-cols-2" aria-label="Billing switches">
        <div className="rounded-xl border border-gray-200 bg-white p-4">
          <p className="text-sm font-medium text-gray-700"><span aria-hidden="true">🚦</span> Payment enforced</p>
          <p className="mt-1 text-lg font-semibold text-gray-900">{data.config.enforce ? 'On' : 'Off'}</p>
          <p className="mt-1 text-xs text-gray-600">
            {data.config.enforce
              ? 'An organization without a paid or arranged plan, once any grace period ends, can’t start builds, AI actions, photo cut-outs or addition previews. Its sites stay live.'
              : 'Nothing is refused for non-payment; it is only logged. Plan limits and features apply either way.'}{' '}
            System setting billing.enforce.
          </p>
        </div>
        <div className="rounded-xl border border-gray-200 bg-white p-4">
          <p className="text-sm font-medium text-gray-700"><span aria-hidden="true">🆕</span> Plan for new organizations</p>
          <p className="mt-1 text-lg font-semibold text-gray-900">{data.plans.find((p) => p.key === data.config.defaultPlan)?.name ?? data.config.defaultPlan}</p>
          <p className="mt-1 text-xs text-gray-600">System setting billing.defaultPlan.</p>
        </div>
        <StripeCard canEdit={canEdit} planName={(key) => data.plans.find((p) => p.key === key)?.name ?? key} />
      </section>

      <ul className="space-y-4" aria-label="Plans">
        {data.plans.map((p) => (
          <li key={p.key} className="rounded-xl border border-gray-200 bg-white p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="flex flex-wrap items-center gap-2 text-lg font-semibold text-gray-900">
                  <span aria-hidden="true">📦</span> {p.name}
                  <span className="font-mono text-xs font-normal text-gray-600">{p.key}</span>
                  {!p.active && (
                    <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-700">Retired</span>
                  )}
                </h2>
                <p className="mt-1 text-sm text-gray-700">
                  {p.priceUsdMonthly === null ? 'Price set by contract' : `$${p.priceUsdMonthly.toLocaleString()} a month`}
                  {p.selfServe ? ' · self-serve once online payment is live' : ' · arranged with our team'} · {p.orgCount.toLocaleString()}{' '}
                  {p.orgCount === 1 ? 'organization' : 'organizations'}
                </p>
              </div>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => setEditing(editing === p.key ? null : p.key)}
                  aria-expanded={editing === p.key}
                  className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-800 hover:bg-gray-50"
                >
                  <span aria-hidden="true">✏️</span> {editing === p.key ? 'Close' : 'Change'}
                </button>
              )}
            </div>
            <dl className="mt-4 grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
              {LIMITS.map((l) => (
                <div key={l.key} className="rounded-lg bg-gray-50 px-3 py-2">
                  <dt className="text-xs text-gray-600"><span aria-hidden="true">{l.emoji}</span> {l.label.replace(/ \((\$|GB)\)$/, '')}</dt>
                  <dd className="text-sm font-semibold text-gray-900">{show(l.key, p.limits[l.key])}</dd>
                </div>
              ))}
            </dl>
            <ul className="mt-3 flex flex-wrap gap-2" aria-label={`${p.name} features`}>
              {FEATURES.map((f) => (
                <li
                  key={f.key}
                  className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${p.features[f.key] ? 'bg-green-50 text-green-800' : 'bg-gray-100 text-gray-600'}`}
                >
                  <span aria-hidden="true">{p.features[f.key] ? '✅' : '➖'}</span> {f.label}
                  <span className="sr-only">{p.features[f.key] ? ': included' : ': not included'}</span>
                </li>
              ))}
            </ul>
            {editing === p.key && canEdit && (
              <PlanEditor
                plan={p}
                onSaved={() => {
                  setEditing(null);
                  load();
                }}
              />
            )}
          </li>
        ))}
      </ul>
      <p className="text-sm text-gray-600">
        <span aria-hidden="true">🏢</span> To comp an organization, give it more than its plan, or bill it through an organization above it, open the
        organization and choose <span aria-hidden="true">💳</span> Billing.
      </p>
    </div>
  );
}

export default function BillingPlansPage() {
  return (
    <AdminLayout title="Billing & Plans" subtitle="What each plan includes, and who is on it">
      <PermissionGate
        claim={READ}
        fallback={<p className="rounded-xl border border-gray-200 bg-white p-6 text-sm text-gray-700"><span aria-hidden="true">🔒</span> Seeing billing needs the billing:read claim.</p>}
      >
        <PlansView />
      </PermissionGate>
    </AdminLayout>
  );
}
