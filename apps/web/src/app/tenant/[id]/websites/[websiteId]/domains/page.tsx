'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useLeaveGuard } from '@/components/tenant/shared/LeaveGuard';
import { useParams } from 'next/navigation';
import { UpgradePrompt } from '@/components/tenant/billing/UpgradePrompt';
import { refusalOf, responseError, type PlanRefusal } from '@/lib/billing/refusal-client';
import { LiveAuthError, LiveGoneError, announceChange, useLiveRefresh } from '@/lib/live';
import { topics } from '@/lib/live-topics';

/**
 * PW-303/304/314: custom domains. Connect a domain, then follow the records
 * for your DNS provider; the page re-checks on its own and shows each record
 * as found, missing or wrong, until the domain is live.
 */

type Status = 'PENDING' | 'AWAITING_DNS' | 'VERIFYING' | 'ACTIVE' | 'MISCONFIGURED' | 'CONFLICT' | 'REMOVING' | 'RETIRED';
interface DnsRecord {
  type: string;
  name: string;
  fqdn: string;
  value: string;
  purpose: string;
}
interface Domain {
  id: string;
  hostname: string;
  status: Status;
  isPrimary: boolean;
  redirectTo: string | null;
  records: DnsRecord[];
  guidance: string;
  problems: string[];
}
interface Setup {
  provider: { key: string; name: string; steps: string[]; dnsUrl: string | null };
  records: Array<DnsRecord & { state: 'found' | 'missing' | 'wrong' | 'unknown'; current: string[] }>;
  conflicts: Array<{ type: string; name: string; value: string; why: string }>;
  warnings: Array<{ code: string; message: string }>;
  emailNote: string;
}

const BADGE: Record<Status, [string, string]> = {
  PENDING: ['Not connected', 'bg-gray-100 text-gray-700'],
  AWAITING_DNS: ['Waiting for DNS', 'bg-amber-50 text-amber-800'],
  VERIFYING: ['Checking', 'bg-blue-50 text-blue-800'],
  ACTIVE: ['Live', 'bg-green-50 text-green-800'],
  MISCONFIGURED: ['Not working', 'bg-red-50 text-red-800'],
  CONFLICT: ['In use elsewhere', 'bg-red-50 text-red-800'],
  REMOVING: ['Removing', 'bg-gray-100 text-gray-700'],
  RETIRED: ['Redirecting', 'bg-gray-100 text-gray-700'],
};
const STATE: Record<Setup['records'][number]['state'], [string, string]> = {
  found: ['Found', 'text-green-700'],
  missing: ['Missing', 'text-amber-700'],
  wrong: ['Wrong value', 'text-red-700'],
  unknown: ['Not checked yet', 'text-gray-500'],
};
const NEEDS_SETUP: Status[] = ['AWAITING_DNS', 'VERIFYING', 'MISCONFIGURED'];
/** SEO-45: statuses that still serve the site (a MISCONFIGURED domain does for 14 days). */
const SERVING: Status[] = ['ACTIVE', 'MISCONFIGURED'];

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={() => navigator.clipboard?.writeText(text).then(() => {
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      })}
      className="ml-2 rounded border border-gray-300 px-1.5 py-0.5 text-xs text-gray-700 hover:bg-gray-50"
      aria-label={`Copy ${text}`}
    >
      {done ? 'Copied' : 'Copy'}
    </button>
  );
}

/**
 * PW-313: "Connect automatically" when the domain's DNS provider supports
 * Domain Connect. Opens the provider's consent screen as a popup (a full
 * redirect on phones); the page checks DNS when the user comes back.
 */
function ConnectButton({ api, domain, onError }: { api: string; domain: Domain; onError: (m: string) => void }) {
  const [provider, setProvider] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    fetch(`${api}/${domain.id}/connect`)
      .then((r) => r.json())
      .then((d) => live && setProvider(d.supported ? d.providerName : null))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [api, domain.id]);
  if (!provider) return null;

  async function connect() {
    setBusy(true);
    try {
      const r = await fetch(`${api}/${domain.id}/connect`, { method: 'POST' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
      const small = window.matchMedia('(max-width: 640px), (pointer: coarse)').matches;
      const popup = small ? null : window.open(d.url, 'cs-domain-connect', `popup,width=${d.width},height=${d.height}`);
      if (!popup) window.location.assign(d.url);
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Could not connect automatically');
    } finally {
      setBusy(false);
    }
  }
  return (
    <button type="button" disabled={busy} onClick={connect} className="rounded-lg bg-brand px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50">
      {domain.status === 'MISCONFIGURED' ? `Reconnect with ${provider}` : `Connect automatically with ${provider}`}
    </button>
  );
}

function SetupPanel({ api, domain }: { api: string; domain: Domain }) {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [error, setError] = useState<string | null>(null);
  const check = useCallback(async (signal?: AbortSignal) => {
    const r = await fetch(`${api}/${domain.id}/setup`, { cache: 'no-store', signal });
    if (r.status === 401 || r.status === 403) throw new LiveAuthError(r.status);
    const d = await r.json().catch(() => ({}));
    // The domain was removed: its row goes with the list's next refresh.
    if (r.status === 404) throw new LiveGoneError(d.error);
    if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
    setSetup(d);
    setError(null);
  }, [api, domain.id]);
  // Again when the domain's status changes; once records are shown, a failed check keeps them.
  const shown = useRef(false);
  shown.current = setup !== null;
  useEffect(() => {
    check().catch((e) => !shown.current && setError(e instanceof Error ? e.message : 'Could not check DNS'));
  }, [check, domain.status]);
  // LIVE-4: DNS is checked again on the page's cadence; a failed check keeps the last answer shown.
  useLiveRefresh(check, { enabled: setup !== null || error !== null });

  if (error) return <p className="mt-3 text-sm text-red-700" role="alert">{error}</p>;
  if (!setup) return <p className="mt-3 text-sm text-gray-500">Checking your DNS…</p>;
  return (
    <div className="mt-4 space-y-4">
      {setup.warnings.length > 0 && (
        <ul className="space-y-2" aria-label="Warnings">
          {setup.warnings.map((w) => (
            <li key={w.code + w.message} className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{w.message}</li>
          ))}
        </ul>
      )}
      <div>
        <h4 className="text-sm font-semibold text-gray-900">At {setup.provider.name}</h4>
        <ol className="mt-1 list-decimal pl-5 text-sm text-gray-700">
          {setup.provider.steps.map((s) => <li key={s}>{s}</li>)}
        </ol>
        {setup.provider.dnsUrl && (
          <a href={setup.provider.dnsUrl} target="_blank" rel="noopener noreferrer" className="mt-1 inline-block text-sm font-medium text-brand hover:text-brand-700">
            Open {setup.provider.name} DNS settings ↗
          </a>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className="min-w-full text-left text-sm">
          <thead className="text-xs uppercase text-gray-500">
            <tr><th className="py-1 pr-4">Type</th><th className="py-1 pr-4">Name</th><th className="py-1 pr-4">Value</th><th className="py-1">Status</th></tr>
          </thead>
          <tbody>
            {setup.records.map((r) => (
              <tr key={r.type + r.fqdn} className="border-t border-gray-100 align-top">
                <td className="py-2 pr-4 font-mono">{r.type}</td>
                <td className="py-2 pr-4 font-mono max-sm:break-all">{r.name}<CopyButton text={r.name} /></td>
                <td className="py-2 pr-4 font-mono break-all">{r.value}<CopyButton text={r.value} /></td>
                <td className={`py-2 ${STATE[r.state][1]}`}>
                  {STATE[r.state][0]}
                  {r.state === 'wrong' && r.current.length > 0 && <span className="block text-xs text-gray-500">Now: {r.current.join(', ')}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {setup.conflicts.length > 0 && (
        <div>
          <h4 className="text-sm font-semibold text-gray-900">Delete these records</h4>
          <ul className="mt-1 space-y-1 text-sm text-gray-700">
            {setup.conflicts.map((c) => (
              <li key={c.type + c.name + c.value}><span className="font-mono">{c.type} {c.name} {c.value}</span>: {c.why}</li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-xs text-gray-500">{setup.emailNote} DNS changes can take from a few minutes to a day to reach everyone. This page checks again every 15 seconds.</p>
    </div>
  );
}

/** SEO-15: verify the site's own domain with Google and Bing, without a DNS record. */
function SearchVerification({ api }: { api: string }) {
  const [google, setGoogle] = useState('');
  const [bing, setBing] = useState('');
  // What is saved, so codes typed and not saved are not lost by a click away.
  const [saved, setSaved] = useState({ google: '', bing: '' });
  useLeaveGuard(google !== saved.google || bing !== saved.bing);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    fetch(api)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d) return;
        setGoogle(d.google ?? '');
        setBing(d.bing ?? '');
        setSaved({ google: d.google ?? '', bing: d.bing ?? '' });
      })
      .catch(() => undefined);
  }, [api]);
  async function save() {
    setSaving(true);
    setMessage(null);
    try {
      const r = await fetch(api, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ google, bing }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
      setGoogle(d.google ?? '');
      setBing(d.bing ?? '');
      setSaved({ google: d.google ?? '', bing: d.bing ?? '' });
      setMessage('Saved. Your home page now carries these codes; go back and press Verify.');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Could not save');
    } finally {
      setSaving(false);
    }
  }
  const field = 'mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 font-mono text-sm';
  return (
    <section aria-labelledby="verify-heading" className="mt-8 rounded-xl border border-gray-200 bg-white p-4">
      <h2 id="verify-heading" className="font-medium text-gray-900">Search Console and Bing</h2>
      <p className="mt-1 text-sm text-gray-600">
        To see how your site does in search on your own domain, add it in Google Search Console as a URL-prefix property and choose the
        &ldquo;HTML tag&rdquo; method. Paste the tag (or just its code) here. Bing Webmaster Tools works the same way.
      </p>
      <label className="mt-3 block text-sm text-gray-700">
        Google verification
        <input value={google} onChange={(e) => setGoogle(e.target.value)} className={field} spellCheck={false} autoComplete="off" />
      </label>
      <label className="mt-3 block text-sm text-gray-700">
        Bing verification
        <input value={bing} onChange={(e) => setBing(e.target.value)} className={field} spellCheck={false} autoComplete="off" />
      </label>
      <button type="button" onClick={save} disabled={saving} className="mt-3 rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50">
        {saving ? 'Saving…' : 'Save'}
      </button>
      {message && <p className="mt-2 text-sm text-gray-700" role="status">{message}</p>}
    </section>
  );
}

export default function DomainsPage() {
  const params = useParams();
  const orgId = params.id as string;
  const websiteId = params.websiteId as string;
  const api = `/api/tenant/${orgId}/websites/${websiteId}/domains`;
  const [domains, setDomains] = useState<Domain[] | null>(null);
  const [hostname, setHostname] = useState('');
  // A domain typed and not added yet is not lost by a click away.
  useLeaveGuard(hostname.trim() !== '');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<PlanRefusal | null>(null);

  /** Quiet: a live refresh. Its failure is thrown for the indicator and keeps what is shown. */
  const load = useCallback(
    (quiet = false, signal?: AbortSignal) =>
      fetch(api, { cache: 'no-store', signal })
        .then(async (r) => {
          if (r.status === 401 || r.status === 403) throw new LiveAuthError(r.status);
          const d = await r.json().catch(() => ({}));
          if (r.status === 404) throw new LiveGoneError(d.error);
          if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
          setDomains(d.domains);
        })
        .catch((e) => {
          if (quiet) throw e;
          setError(e instanceof Error ? e.message : 'Could not load domains');
        }),
    [api],
  );
  useEffect(() => {
    load();
  }, [load]);
  const settling = domains?.some((d) => d.status !== 'ACTIVE' && d.status !== 'CONFLICT' && d.status !== 'RETIRED');
  // PW-313: the Domain Connect popup reports back here when the provider returns.
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.data?.type !== 'cs-domain-connect') return;
      setNotice(e.data.status === 'checking' ? 'Records sent. Checking your domain; this usually takes a few minutes.' : 'Connecting was not finished. You can try again or add the records yourself.');
      load();
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [load]);
  // LIVE-4: followed closely while a domain settles; otherwise on the normal cadence.
  useLiveRefresh((signal) => load(true, signal), { enabled: domains !== null, paused: busy !== null, onGone: () => setError('This website is gone, so its domains cannot be shown.'), cadence: settling ? 'working' : 'normal', topics: [topics.site(websiteId).domains] });

  async function call(key: string, url: string, init: RequestInit, done?: (d: Record<string, unknown>) => void) {
    setBusy(key);
    setError(null);
    setNotice(null);
    setRefusal(null);
    try {
      const r = await fetch(url, init);
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw responseError(d, r.status);
      done?.(d);
      announceChange(topics.site(websiteId).domains);
      await load();
    } catch (e) {
      // BILL-8: the plan's custom domains are used, or not included.
      const refused = refusalOf(e);
      if (refused) setRefusal(refused);
      else setError(e instanceof Error && e.message !== 'Failed to fetch' ? e.message : 'Check your connection and try again.');
    } finally {
      setBusy(null);
    }
  }

  const add = () =>
    call('add', api, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hostname }) }, () => setHostname(''));
  const check = (d: Domain) => call(d.id, `${api}/${d.id}/check`, { method: 'POST' }, () => setNotice(`Checking ${d.hostname}…`));
  const remove = (d: Domain, release = false) =>
    call(d.id, `${api}/${d.id}${release ? '?release=1' : ''}`, { method: 'DELETE' }, (r) => {
      const held = (r.held as string[] | undefined) ?? [];
      const until = typeof r.holdEndsAt === 'string' ? r.holdEndsAt.slice(0, 10) : null;
      // SEO-45: a domain that was live keeps redirecting, so its DNS records must stay.
      if (held.length) {
        setNotice(
          `Removed. Until ${until ?? 'the hold ends'}, every page at ${held.join(' and ')} redirects to the same page at the site's main address, so old links and search rankings carry over. ` +
            'Keep its DNS records until then. If the site was found in search at this address, use "Change of Address" in Google Search Console too.',
        );
        return;
      }
      const recs = (r.recordsToDelete as DnsRecord[] | undefined) ?? [];
      // SEO-45: a main address that moves loses its search rankings unless Google is told.
      const moved = d.isPrimary && d.status === 'ACTIVE' ? ' If the site was found in search at this address, use "Change of Address" in Google Search Console to tell Google where it went.' : '';
      setNotice(
        (recs.length
          ? `Removed. At your DNS provider, delete: ${recs.map((x) => `${x.type} ${x.name} ${x.value}`).join('; ')}. Your email records stay as they are.`
          : 'Removed.') + moved,
      );
    });
  const primary = domains?.find((d) => d.isPrimary && SERVING.includes(d.status));
  const makeMain = (d: Domain) =>
    call(d.id, `${api}/${d.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ primary: true }) }, () =>
      setNotice(`${d.hostname} is now the main address. Your other addresses redirect to it.`),
    );

  return (
    <>
      <form
        className="mb-6 flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (hostname.trim()) add();
        }}
      >
        <label className="flex w-full flex-col text-sm text-gray-700 sm:w-auto">
          Domain
          <input
            value={hostname}
            onChange={(e) => setHostname(e.target.value)}
            placeholder="janesmith.com or vote.janesmith.com"
            className="mt-1 w-full sm:w-80 rounded-lg border border-gray-300 px-3 py-2 text-sm"
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <button type="submit" disabled={busy === 'add' || !hostname.trim()} className="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50">
          {busy === 'add' ? 'Connecting…' : 'Connect domain'}
        </button>
      </form>
      {notice && <p className="mb-3 rounded-lg bg-blue-50 px-3 py-2 text-sm text-blue-900" role="status">{notice}</p>}
      {error && <p className="mb-3 text-sm text-red-700" role="alert">{error}</p>}
      {refusal && <UpgradePrompt refusal={refusal} orgId={orgId} className="mb-3" onDismiss={() => setRefusal(null)} />}
      {!domains && !error && <p className="text-sm text-gray-500">Loading…</p>}
      {domains && domains.length === 0 && <p className="text-sm text-gray-500">No custom domains yet. The site is always available at its campaign-sites.com address.</p>}
      <ul className="space-y-4">
        {domains?.map((d) => (
          <li key={d.id} className="rounded-xl border border-gray-200 bg-white p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 break-all font-medium text-gray-900">{d.hostname}</span>
              <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${BADGE[d.status][1]}`}>{BADGE[d.status][0]}</span>
              {d.isPrimary && <span className="text-xs text-gray-500">Main address</span>}
              {d.redirectTo && <span className="text-xs text-gray-500">Redirects to {d.redirectTo}</span>}
              {!d.redirectTo && primary && !d.isPrimary && SERVING.includes(d.status) && <span className="text-xs text-gray-500">Redirects to {primary.hostname}</span>}
              <span className="flex w-full flex-wrap gap-2 sm:ml-auto sm:w-auto sm:flex-nowrap">
                {NEEDS_SETUP.includes(d.status) && <ConnectButton api={api} domain={d} onError={setError} />}
                {NEEDS_SETUP.includes(d.status) && (
                  <button type="button" disabled={busy === d.id} onClick={() => check(d)} className="min-h-11 sm:min-h-0 rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50">
                    Check again
                  </button>
                )}
                {!d.isPrimary && d.status === 'ACTIVE' && (
                  <button type="button" disabled={busy === d.id} onClick={() => makeMain(d)} className="min-h-11 sm:min-h-0 rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50">
                    Make main address
                  </button>
                )}
                {d.status !== 'REMOVING' && d.status !== 'RETIRED' && (
                  <button type="button" disabled={busy === d.id} onClick={() => remove(d)} className="min-h-11 sm:min-h-0 rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50">
                    Remove
                  </button>
                )}
                {d.status === 'RETIRED' && (
                  <button type="button" disabled={busy === d.id} onClick={() => remove(d, true)} className="min-h-11 sm:min-h-0 rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50">
                    Release now
                  </button>
                )}
              </span>
            </div>
            <p className="mt-2 text-sm text-gray-700">{d.guidance}</p>
            {d.problems.length > 0 && (
              <ul className="mt-1 list-disc pl-5 text-sm text-gray-600">
                {d.problems.map((p) => <li key={p}>{p}</li>)}
              </ul>
            )}
            {NEEDS_SETUP.includes(d.status) && <SetupPanel api={api} domain={d} />}
          </li>
        ))}
      </ul>
      <SearchVerification api={`/api/tenant/${orgId}/websites/${websiteId}/search-verification`} />
    </>
  );
}
