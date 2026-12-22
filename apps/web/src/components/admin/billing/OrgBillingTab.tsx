'use client';

/**
 * BILL-6 (docs/BILLING_PLAN.md): an org's billing in the admin portal. Anyone with
 * billing:read sees the plan in effect, its standing and usage, the org's own
 * account, overrides and who pays; billing:write may comp, override, bill through
 * an ancestor, extend grace and record the FEC committee id. Every change is
 * audited by the API. Nothing here touches Stripe.
 */
import { announceChange, liveJson, useLiveRefresh } from '@/lib/live';
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { PlanMeters } from '@/components/tenant/billing/PlanMeters';
import { useToast } from '@/components/admin/shared/ToastContext';
import { PageLoading } from '@/components/ui/Skeleton';
import { useSystemAdminPermissions } from '@/hooks/use-system-admin-permissions';
import type { PlanUsage } from '@/lib/billing/plan-usage';
import { topics } from '@/lib/live-topics';

const WRITE = 'system_admin_portal:billing:write';
const LIMITS = [
  { key: 'sites', label: 'Campaign websites', unit: '', whole: true },
  { key: 'customDomains', label: 'Custom domains', unit: '', whole: true },
  { key: 'buildsPerMonth', label: 'Builds a month', unit: '', whole: true },
  { key: 'llmBudgetUsdPerMonth', label: 'AI budget a month', unit: '$', whole: false },
  { key: 'storageBytes', label: 'Media storage', unit: 'GB', whole: false },
] as const;
const FEATURES = [
  { key: 'crmSync', label: 'Salesforce and HubSpot sync' },
  { key: 'photoCutouts', label: 'Photo cut-outs' },
  { key: 'whiteLabel', label: 'White label' },
  { key: 'childOrgs', label: 'Organizations under it' },
  { key: 'customComponents', label: 'New components built' },
] as const;
const COMP_REASONS = [
  { value: 'SALES_CONTRACT', label: 'Sales contract (invoiced directly)' },
  { value: 'SERVICE_CREDIT', label: 'Service credit' },
  { value: 'INTERNAL_TEST', label: 'Internal or test organization' },
];
const STATUS_LABELS: Record<string, string> = {
  COMPED: 'Arranged with our team',
  NONE: 'No plan',
  INCOMPLETE: 'Payment not finished',
  TRIALING: 'Trial',
  ACTIVE: 'Paying',
  PAST_DUE: 'Payment failed',
  UNPAID: 'Unpaid',
  CANCELED: 'Cancelled',
};
const STANDING_LABELS: Record<string, string> = { good: 'in good standing', grace: 'in grace', lapsed: 'plan ended' };
const REASON_LABELS: Record<string, string> = Object.fromEntries(COMP_REASONS.map((r) => [r.value, r.label]));
const GB = 1024 ** 3;
const DAY = 86_400_000;

interface Override {
  id: string;
  limits: Record<string, number | null> | null;
  features: Record<string, boolean> | null;
  reason: string;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

interface Account {
  planKey: string;
  status: string;
  compReason: string | null;
  compedUntil: string | null;
  compApprovedBy: string | null;
  compApprovedAt: string | null;
  fecCommitteeId: string | null;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  billedByOrgId: string | null;
  graceEndsAt: string | null;
  enterprisePriceId: string | null;
  enterpriseAmountCents: number | null;
  enterpriseInterval: string | null;
}

interface BillingData {
  organization: { id: string; name: string };
  usage: PlanUsage;
  payerOrgId: string;
  /** The organization above whose plan applies, while one pays for this org. */
  payer: { id: string; name: string } | null;
  account: Account | null;
  overrides: Override[];
  plans: Array<{ key: string; name: string; active: boolean }>;
  ancestors: Array<{ id: string; name: string; depth: number }>;
  billedOrgs: Array<{ id: string; name: string }>;
  config: { enforce: boolean; defaultPlan: string };
  /** B9: where counsel's sign-off would be asked for (lib/billing/admin signOffState). */
  signOff: { comp: boolean; fec: boolean; payers: string[] };
}

const inputClass = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-50';
const buttonClass = 'rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50';
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }) : '—');
/** A date input's value as the end of that day, UTC. */
const endOfDay = (v: string) => (v ? `${v}T23:59:59.000Z` : null);
/** An ISO time as a date input's value (UTC). */
const toDateInput = (iso: string | null) => (iso ? iso.slice(0, 10) : '');
const dateIn = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
const UTC_HINT = 'Through the end of that day, UTC.';
const LIVE_STRIPE = ['ACTIVE', 'TRIALING', 'PAST_DUE', 'UNPAID', 'INCOMPLETE'];

function Card({ title, emoji, children }: { title: string; emoji: string; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-gray-200 bg-white p-4 sm:p-5" aria-label={title}>
      <h3 className="mb-3 flex items-center gap-2 text-base font-semibold text-gray-900">
        <span aria-hidden="true">{emoji}</span> {title}
      </h3>
      {children}
    </section>
  );
}

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium text-gray-700">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-gray-600">{hint}</span>}
    </label>
  );
}

function Note({ emoji, children }: { emoji: string; children: ReactNode }) {
  return (
    <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
      <span aria-hidden="true">{emoji}</span> {children}
    </p>
  );
}

function describeOverride(o: Override): string {
  const parts: string[] = [];
  for (const l of LIMITS) {
    if (o.limits && l.key in o.limits) {
      const v = o.limits[l.key];
      const shown = v === null ? 'unlimited' : v === 0 ? 'not included' : l.key === 'storageBytes' ? `${Math.round((v / GB) * 10) / 10} GB` : l.unit === '$' ? `$${v}` : v;
      parts.push(`${l.label}: ${shown}`);
    }
  }
  for (const f of FEATURES) if (o.features && f.key in o.features) parts.push(`${f.label}: ${o.features[f.key] ? 'on' : 'off'}`);
  return parts.join(' · ');
}

/** A limit as typed: a number of 0 or more (whole where it must be) or "unlimited"; else an error. */
function readLimit(def: (typeof LIMITS)[number], raw: string): number | 'unlimited' | { error: string } {
  const t = raw.trim().toLowerCase();
  if (t === 'unlimited') return 'unlimited';
  if (!/^\d+(\.\d+)?$/.test(t)) return { error: `${def.label}: type a number of 0 or more, or "unlimited"` };
  const n = Number(t);
  if (def.whole && !Number.isInteger(n)) return { error: `${def.label}: type a whole number` };
  return def.key === 'storageBytes' ? Math.round(n * GB) : n;
}

export function OrgBillingTab({ orgId }: { orgId: string }) {
  const { hasPermission } = useSystemAdminPermissions();
  const canWrite = hasPermission(WRITE);
  const { showToast } = useToast();
  const [data, setData] = useState<BillingData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch(`/api/admin/organizations/${orgId}/billing`, { cache: 'no-store' });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? 'Could not load billing');
      setData(body);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load billing');
    }
  }, [orgId]);

  useEffect(() => {
    load();
  }, [load]);

  // LIVE-13: the arrangement, overrides and meters follow changes made elsewhere (the tenant's own
  // plan change, another admin). The forms keep what is typed: they read the data only when opened.
  useLiveRefresh(
    async (signal) => {
      setData(await liveJson<BillingData>(await fetch(`/api/admin/organizations/${orgId}/billing`, { cache: 'no-store', signal })));
      setError(null);
    },
    // PUSH-12: not relaxed. Pooled usage is written by any pooled org's builds, editor and section AI and fits, and the domains meter by domain moves; not all publish this org's usage.
    { enabled: data !== null || error !== null, paused: busy, cadence: 'slow', topics: [topics.org(orgId).billing, topics.org(orgId).usage, topics.admin.billing], relax: false },
  );

  const post = async (payload: Record<string, unknown>, done: string, path = '', method = 'POST'): Promise<boolean> => {
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/organizations/${orgId}/billing${path}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast('error', 'Not changed', body.error ?? 'The change was refused');
        // A refused change may still have created the org's account; show what is there now.
        await load();
        return false;
      }
      showToast('success', done);
      // The tenant's billing page (any tab, this browser) shows the decision at once.
      announceChange(topics.org(orgId).billing, topics.org(orgId).usage, topics.admin.billing);
      await load();
      return true;
    } finally {
      setBusy(false);
    }
  };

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

  const own = data.account;
  const effective = data.usage.account;
  const live = !!own?.stripeSubscriptionId && LIVE_STRIPE.includes(own.status);
  const payer = data.payer;

  return (
    <div className="space-y-6">
      <p className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 text-sm text-blue-900">
        <span aria-hidden="true">ℹ️</span> The plan&apos;s limits and features apply now.{' '}
        {data.config.enforce
          ? 'Payment is enforced: once any grace ends, an organization without a paid or arranged plan can’t start builds or AI work. Its sites stay live.'
          : 'Payment isn’t enforced yet: work an unpaid organization starts is only logged.'}
      </p>

      <PlanMeters usage={data.usage} billingHref={null} perspective="admin" />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Account" emoji="💳">
          <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-1.5 text-sm">
            <dt className="text-gray-600">Plan in effect</dt>
            <dd className="font-medium text-gray-900">
              {data.usage.plan.name}
              {payer && ` (from ${payer.name})`}
              {!own && !payer && ' (default plan, no account yet)'}
            </dd>
            <dt className="text-gray-600">Status</dt>
            <dd className="text-gray-900">
              {effective ? STATUS_LABELS[effective.status] ?? effective.status : '—'} · {STANDING_LABELS[data.usage.standing]}
            </dd>
            {effective?.status === 'COMPED' && (
              <>
                <dt className="text-gray-600">Arranged until</dt>
                <dd className="text-gray-900">{effective.compedUntil ? day(effective.compedUntil) : 'No end date'}</dd>
              </>
            )}
            <dt className="text-gray-600">Grace ends</dt>
            <dd className="text-gray-900">{day(effective?.graceEndsAt ?? null)}</dd>
            <dt className="text-gray-600">Paid for by</dt>
            <dd className="text-gray-900">
              {payer ? payer.name : 'Itself'}
              {own?.billedByOrgId && !payer && (
                <span className="ml-1 text-red-700">
                  (<span aria-hidden="true">⚠️</span> its payer link no longer holds; its own account applies)
                </span>
              )}
            </dd>
          </dl>
          {own && (
            <>
              <h4 className="mb-2 mt-4 text-sm font-semibold text-gray-900">
                Its own account{payer && <span className="font-normal text-gray-600"> (not in effect while {payer.name} pays)</span>}
              </h4>
              <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-1.5 text-sm">
                <dt className="text-gray-600">Plan</dt>
                <dd className="text-gray-900">{data.plans.find((p) => p.key === own.planKey)?.name ?? own.planKey} · {STATUS_LABELS[own.status] ?? own.status}</dd>
                {own.compReason && (
                  <>
                    <dt className="text-gray-600">Arranged as</dt>
                    <dd className="text-gray-900">
                      {REASON_LABELS[own.compReason] ?? own.compReason}, {own.compedUntil ? `until ${day(own.compedUntil)}` : 'no end date'}
                      {own.compApprovedBy ? ` · counsel sign-off: ${own.compApprovedBy}` : ''}
                    </dd>
                  </>
                )}
                <dt className="text-gray-600">FEC committee</dt>
                <dd className="font-mono text-gray-900">{own.fecCommitteeId ?? '—'}</dd>
                <dt className="text-gray-600">Stripe customer</dt>
                <dd className="break-all font-mono text-gray-900">{own.stripeCustomerId ?? '—'}</dd>
                <dt className="text-gray-600">Subscription</dt>
                <dd className="break-all font-mono text-gray-900">{own.stripeSubscriptionId ?? '—'}</dd>
              </dl>
            </>
          )}
          {data.billedOrgs.length > 0 && (
            <p className="mt-3 text-sm text-gray-700">
              <span aria-hidden="true">🏛️</span> Pays for {data.billedOrgs.length}: {data.billedOrgs.map((o) => o.name).join(', ')}
            </p>
          )}
        </Card>

        {canWrite && <CompForm data={data} busy={busy} live={live} onSubmit={(p) => post({ action: 'set_comp', ...p }, 'Plan arrangement saved')} />}
      </div>

      <OverridesCard data={data} canWrite={canWrite} busy={busy} post={post} />

      <EnterpriseCard
        data={data}
        canWrite={canWrite}
        busy={busy}
        live={live}
        onSet={(p) => post(p, 'Enterprise price set. Its owners were told.', '/enterprise', 'POST')}
        onWithdraw={(p) => post(p, 'Enterprise price withdrawn', '/enterprise', 'DELETE')}
      />

      {canWrite ? (
        <div className="grid gap-6 lg:grid-cols-3">
          <BillThroughForm data={data} busy={busy} onSubmit={(p) => post({ action: 'bill_through', ...p }, 'Payer saved')} />
          <GraceForm data={data} busy={busy} onSubmit={(p) => post({ action: 'extend_grace', ...p }, 'Grace extended')} />
          <FecForm account={own} signOff={data.signOff.fec} busy={busy} onSubmit={(p) => post({ action: 'set_fec', ...p }, 'FEC committee id saved')} />
        </div>
      ) : (
        <p className="text-sm text-gray-600">
          <span aria-hidden="true">🔒</span> Changing billing needs the billing:write claim.
        </p>
      )}
    </div>
  );
}

type Submit = (payload: Record<string, unknown>) => Promise<boolean>;

function CompForm({ data, busy, live, onSubmit }: { data: BillingData; busy: boolean; live: boolean; onSubmit: Submit }) {
  const a = data.account;
  // B14: Free is where an organization starts, never an arrangement.
  const choices = data.plans.filter((p) => p.key !== 'free' && (p.active || p.key === a?.planKey));
  const [planKey, setPlanKey] = useState(a && a.planKey !== 'free' ? a.planKey : (choices[0]?.key ?? ''));
  const [reason, setReason] = useState(a?.compReason ?? 'SALES_CONTRACT');
  const [until, setUntil] = useState(toDateInput(a?.compedUntil ?? null));
  // A fresh attestation for these terms: an earlier sign-off is shown, never carried over.
  const [approvedBy, setApprovedBy] = useState('');
  const [note, setNote] = useState('');
  // B9: it, or an org it pays for, is a federal committee.
  const fec = data.signOff.comp;
  const blocked = live || !!data.payer;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (await onSubmit({ planKey, reason, until: endOfDay(until), approvedBy: approvedBy || undefined, note })) setNote('');
  };
  return (
    <Card title="Arrange a plan (comp)" emoji="🎟️">
      {live && <Note emoji="⚠️">This organization pays through Stripe; change its plan there.</Note>}
      {data.payer && <Note emoji="🏛️">{data.payer.name} pays for this organization, so its plan applies here. Change that one, or stop billing through it first.</Note>}
      <form onSubmit={submit} className="space-y-3">
        <fieldset disabled={blocked || busy} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Plan">
              <select className={inputClass} value={planKey} onChange={(e) => setPlanKey(e.target.value)}>
                {choices.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.name}
                    {p.active ? '' : ' (retired: kept for this organization only)'}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Arranged as">
              <select className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)}>
                {COMP_REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </select>
            </Field>
            <Field label="Ends" hint={`Empty: no end date. ${UTC_HINT} Owners are not told automatically yet; tell them yourself.`}>
              <input type="date" className={inputClass} value={until} min={dateIn(1)} max={dateIn(3 * 366)} onChange={(e) => setUntil(e.target.value)} />
            </Field>
            {fec && (
              <Field
                label="Counsel sign-off"
                hint={`Required for this change: counsel's sign-off on these terms (${a?.fecCommitteeId ? 'this is a federal committee' : 'it pays for a federal committee'}).${
                  a?.compApprovedBy ? ` Last sign-off: ${a.compApprovedBy}${a.compApprovedAt ? `, ${new Date(a.compApprovedAt).toISOString().slice(0, 10)} (UTC)` : ''}.` : ''
                }`}
              >
                <input className={inputClass} value={approvedBy} onChange={(e) => setApprovedBy(e.target.value)} placeholder="Name, date of sign-off" required maxLength={200} />
              </Field>
            )}
          </div>
          <Field label="Note (why)">
            <input className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} required maxLength={500} />
          </Field>
          <button type="submit" className={buttonClass}>Save</button>
        </fieldset>
      </form>
    </Card>
  );
}

function OverridesCard({ data, canWrite, busy, post }: { data: BillingData; canWrite: boolean; busy: boolean; post: (p: Record<string, unknown>, done: string) => Promise<boolean> }) {
  const { showToast } = useToast();
  const now = Date.now();
  const [limits, setLimits] = useState<Record<string, string>>({});
  const [features, setFeatures] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [expires, setExpires] = useState('');
  const [revokeReason, setRevokeReason] = useState<Record<string, string>>({});

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const l: Record<string, number | 'unlimited'> = {};
    for (const def of LIMITS) {
      const raw = limits[def.key] ?? '';
      if (!raw.trim()) continue;
      const v = readLimit(def, raw);
      if (typeof v === 'object') {
        showToast('error', 'Not added', v.error);
        return;
      }
      l[def.key] = v;
    }
    const f: Record<string, boolean> = {};
    for (const def of FEATURES) if (features[def.key] === 'on' || features[def.key] === 'off') f[def.key] = features[def.key] === 'on';
    if (await post({ action: 'add_override', limits: l, features: f, reason, expiresAt: endOfDay(expires) }, 'Override added')) {
      setLimits({});
      setFeatures({});
      setReason('');
      setExpires('');
    }
  };

  return (
    <Card title="Overrides" emoji="🧩">
      {data.overrides.length === 0 ? (
        <p className="text-sm text-gray-600">None. The plan applies as it is.</p>
      ) : (
        <ul className="divide-y divide-gray-100">
          {data.overrides.map((o) => {
            const active = !o.revokedAt && (!o.expiresAt || new Date(o.expiresAt).getTime() > now);
            return (
              <li key={o.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                <div className="min-w-0 text-sm">
                  <p className="font-medium text-gray-900">{describeOverride(o)}</p>
                  <p className="text-gray-600">
                    {o.reason} · added {day(o.createdAt)} ·{' '}
                    {o.revokedAt ? `revoked ${day(o.revokedAt)}` : o.expiresAt ? `${active ? 'ends' : 'ended'} ${day(o.expiresAt)}` : 'no end date'}
                  </p>
                </div>
                {active && canWrite && (
                  <div className="flex items-center gap-2">
                    <label className="sr-only" htmlFor={`revoke-${o.id}`}>Reason for revoking</label>
                    <input
                      id={`revoke-${o.id}`}
                      className="w-44 rounded-lg border border-gray-300 px-2 py-1 text-sm"
                      placeholder="Reason for revoking"
                      value={revokeReason[o.id] ?? ''}
                      onChange={(e) => setRevokeReason((r) => ({ ...r, [o.id]: e.target.value }))}
                    />
                    <button
                      type="button"
                      className="rounded-lg border border-red-300 px-3 py-1 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                      disabled={busy || !(revokeReason[o.id] ?? '').trim()}
                      onClick={() => post({ action: 'revoke_override', overrideId: o.id, reason: revokeReason[o.id] }, 'Override revoked')}
                    >
                      Revoke
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {canWrite && (
        <form onSubmit={submit} className="mt-4 space-y-3 border-t border-gray-100 pt-4">
          <p className="text-sm text-gray-700">
            Add an override. Leave a limit empty to keep the plan&apos;s; type a number, 0 for not included, or &quot;unlimited&quot;.
            {data.usage.billedThrough && ' Builds and the AI budget here cap this organization’s share of the shared pool.'}
          </p>
          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {LIMITS.map((l) => (
              <Field key={l.key} label={`${l.label}${l.unit ? ` (${l.unit})` : ''}`}>
                <input className={inputClass} inputMode="decimal" value={limits[l.key] ?? ''} onChange={(e) => setLimits((s) => ({ ...s, [l.key]: e.target.value }))} />
              </Field>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {FEATURES.map((f) => (
              <Field key={f.key} label={f.label}>
                <select className={inputClass} value={features[f.key] ?? ''} onChange={(e) => setFeatures((s) => ({ ...s, [f.key]: e.target.value }))}>
                  <option value="">As the plan</option>
                  <option value="on">On</option>
                  <option value="off">Off</option>
                </select>
              </Field>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-[2fr,1fr]">
            <Field label="Reason">
              <input className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} required maxLength={500} />
            </Field>
            <Field label="Ends" hint={`Empty: no end date (an unlimited AI budget needs one). ${UTC_HINT}`}>
              <input type="date" className={inputClass} value={expires} min={dateIn(1)} max={dateIn(3 * 366)} onChange={(e) => setExpires(e.target.value)} />
            </Field>
          </div>
          <button type="submit" className={buttonClass} disabled={busy}>Add override</button>
        </form>
      )}
    </Card>
  );
}

function BillThroughForm({ data, busy, onSubmit }: { data: BillingData; busy: boolean; onSubmit: Submit }) {
  const [payer, setPayer] = useState(data.account?.billedByOrgId ?? '');
  const [reason, setReason] = useState('');
  const [approvedBy, setApprovedBy] = useState('');
  // B9: a federal committee billed through an org on an arranged plan gets that plan free.
  const needsSignOff = !!payer && payer !== (data.account?.billedByOrgId ?? '') && data.signOff.payers.includes(payer);
  return (
    <Card title="Paid for by" emoji="🤝">
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await onSubmit({ payerOrgId: payer || null, reason, approvedBy: needsSignOff ? approvedBy : undefined })) setReason('');
        }}
      >
        <Field
          label="Payer"
          hint="Only organizations above this one. It then gets the payer's plan, and shares its builds and AI budget. What it used this month stays counted for its old payer, and counts toward the new one's too. Choosing Itself gives it 14 days' grace if its own plan has ended."
        >
          <select className={inputClass} value={payer} onChange={(e) => setPayer(e.target.value)}>
            <option value="">Itself</option>
            {data.ancestors.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </Field>
        {needsSignOff && (
          <Field label="Counsel sign-off" hint="Required: this is a federal committee, and that organization's plan is arranged with our team.">
            <input className={inputClass} value={approvedBy} onChange={(e) => setApprovedBy(e.target.value)} placeholder="Name, date of sign-off" required maxLength={200} />
          </Field>
        )}
        <Field label="Reason">
          <input className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} required maxLength={500} />
        </Field>
        <button type="submit" className={buttonClass} disabled={busy}>Save payer</button>
      </form>
    </Card>
  );
}

function GraceForm({ data, busy, onSubmit }: { data: BillingData; busy: boolean; onSubmit: Submit }) {
  const [until, setUntil] = useState('');
  const [reason, setReason] = useState('');
  return (
    <Card title="Extend grace" emoji="⏳">
      {data.payer && <Note emoji="🏛️">{data.payer.name}&apos;s grace applies here; extend it there.</Note>}
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await onSubmit({ until: endOfDay(until), reason })) setReason('');
        }}
      >
        <fieldset disabled={busy || !!data.payer} className="space-y-3">
          <Field label="Until" hint={`At most 90 days from today. ${UTC_HINT} Only matters once the organization has no paid or arranged plan.`}>
            <input type="date" className={inputClass} value={until} min={dateIn(1)} max={dateIn(90)} onChange={(e) => setUntil(e.target.value)} required />
          </Field>
          <Field label="Reason">
            <input className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} required maxLength={500} />
          </Field>
          <button type="submit" className={buttonClass}>Extend grace</button>
        </fieldset>
      </form>
    </Card>
  );
}

function FecForm({ account, signOff, busy, onSubmit }: { account: Account | null; signOff: boolean; busy: boolean; onSubmit: Submit }) {
  const [value, setValue] = useState(account?.fecCommitteeId ?? '');
  const [approvedBy, setApprovedBy] = useState('');
  // A federal committee on an arranged plan (its own, or its payer's) needs counsel's sign-off;
  // the server says when.
  const needsSignOff = !!value.trim() && value.trim().toUpperCase() !== (account?.fecCommitteeId ?? '') && signOff;
  return (
    <Card title="FEC committee" emoji="🏛️">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit({ fecCommitteeId: value.trim() || null, approvedBy: needsSignOff ? approvedBy : undefined });
        }}
      >
        <Field label="Committee id" hint="C followed by 8 digits. A plan arranged for a federal committee needs counsel's sign-off.">
          <input className={`${inputClass} font-mono`} value={value} onChange={(e) => setValue(e.target.value)} placeholder="C00123456" maxLength={9} />
        </Field>
        {needsSignOff && (
          <Field label="Counsel sign-off" hint="Required: this organization's plan, or its payer's, is arranged with our team.">
            <input className={inputClass} value={approvedBy} onChange={(e) => setApprovedBy(e.target.value)} placeholder="Name, date of sign-off" required maxLength={200} />
          </Field>
        )}
        <button type="submit" className={buttonClass} disabled={busy}>Save</button>
      </form>
    </Card>
  );
}

/**
 * BILL-18: the organization's own Enterprise price. Its owners pay it through Checkout on their
 * billing page (Stripe Managed Payments, B10), so no invoice is sent from here.
 */
function EnterpriseCard({
  data,
  canWrite,
  busy,
  live,
  onSet,
  onWithdraw,
}: {
  data: BillingData;
  canWrite: boolean;
  busy: boolean;
  live: boolean;
  onSet: Submit;
  onWithdraw: Submit;
}) {
  const own = data.account;
  const [amount, setAmount] = useState('');
  const [interval, setBilledEvery] = useState<'month' | 'year'>('year');
  const [reason, setReason] = useState('');
  const [withdrawReason, setWithdrawReason] = useState('');
  const set = own?.enterprisePriceId && own.enterpriseAmountCents !== null;
  const paying = live && own?.planKey === 'enterprise';
  const blocked = data.payer
    ? `${data.payer.name} pays for this organization, so its plan is the payer’s. Set the price on ${data.payer.name}.`
    : live
      ? paying
        ? 'It pays for Enterprise through Stripe. Change its price on its subscription in Stripe.'
        : `It already pays through Stripe, so it moves to Enterprise there: in Stripe, change its subscription to a price on the Enterprise product whose metadata has planKey enterprise and organizationId ${data.organization.id}.`
      : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const n = Number(amount.trim().replace(/[$,]/g, ''));
    if (await onSet({ amountUsd: n, interval, reason })) {
      setAmount('');
      setReason('');
    }
  };

  return (
    <Card title="Enterprise price" emoji="🏢">
      {set ? (
        <p className="text-sm text-gray-800">
          <span aria-hidden="true">{paying ? '✅' : '⏳'}</span> ${((own.enterpriseAmountCents as number) / 100).toLocaleString('en-US')}{' '}
          {own.enterpriseInterval === 'year' ? 'a year' : 'a month'}, plus any tax.{' '}
          {paying ? 'It is paying for Enterprise.' : 'Waiting for an owner to start it on their billing page.'}{' '}
          <span className="break-all font-mono text-xs text-gray-600">{own.enterprisePriceId}</span>
        </p>
      ) : (
        <p className="text-sm text-gray-700">No Enterprise price is set for this organization.</p>
      )}
      <p className="mt-2 text-xs text-gray-600">
        The owners pay through Stripe Checkout on their billing page, so Stripe is the seller and handles sales tax. They’re told when a price is
        set. Invoices with net terms aren’t offered.
      </p>
      {canWrite && (
        <>
          {blocked ? (
            <div className="mt-4">
              <Note emoji="🔒">{blocked}</Note>
            </div>
          ) : (
            <form onSubmit={submit} className="mt-4 grid gap-3 sm:grid-cols-[1fr,auto] lg:grid-cols-[10rem,auto,1fr,auto]" aria-label="Set the Enterprise price">
              <Field label="Price (US dollars)">
                <input className={inputClass} inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} required placeholder="12000" />
              </Field>
              <Field label="Billed">
                <select className={inputClass} value={interval} onChange={(e) => setBilledEvery(e.target.value as 'month' | 'year')}>
                  <option value="year">Every year</option>
                  <option value="month">Every month</option>
                </select>
              </Field>
              <Field label="Reason">
                <input className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} required maxLength={500} placeholder="Signed order form, 2027 cycle" />
              </Field>
              <div className="flex items-end">
                <button type="submit" disabled={busy} className={buttonClass}>
                  {set ? 'Replace price' : 'Set price'}
                </button>
              </div>
            </form>
          )}
          {set && !paying && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (await onWithdraw({ reason: withdrawReason })) setWithdrawReason('');
              }}
              className="mt-3 flex flex-wrap items-end gap-3"
              aria-label="Withdraw the Enterprise price"
            >
              <div className="min-w-[14rem] flex-1">
                <Field label="Reason to withdraw it">
                  <input className={inputClass} value={withdrawReason} onChange={(e) => setWithdrawReason(e.target.value)} required maxLength={500} />
                </Field>
              </div>
              <button type="submit" disabled={busy} className="rounded-lg border border-red-300 bg-white px-4 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50">
                Withdraw price
              </button>
            </form>
          )}
        </>
      )}
    </Card>
  );
}
