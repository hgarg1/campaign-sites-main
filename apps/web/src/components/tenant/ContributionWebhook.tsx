'use client';

/**
 * PW-404: sets up the contribution webhook for a fundraising integration, and
 * shows the URL (and ActBlue's Basic Auth password) once. We keep only
 * fingerprints of them, so they cannot be shown again; replacing them stops
 * the old ones at once.
 */
import { useState } from 'react';
import { useDialogs } from '@/components/ui/Dialogs';

interface Issued {
  provider: 'actblue' | 'anedot' | 'winred';
  url: string;
  urls?: { donation: string; refund: string; cancellation: string };
  username?: string;
  password?: string;
}

export const WEBHOOK_PROVIDERS = new Set(['actblue', 'anedot', 'winred']);

function Copyable({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <p className="text-xs font-medium text-gray-600">{label}</p>
      <div className="mt-0.5 flex items-center gap-2">
        <code className="block min-w-0 flex-1 break-all rounded bg-white px-2 py-1 text-xs text-gray-900 ring-1 ring-gray-200">{value}</code>
        <button
          type="button"
          onClick={async () => {
            await navigator.clipboard.writeText(value).catch(() => undefined);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
          className="shrink-0 rounded border border-gray-200 px-2 py-1 text-xs text-gray-700 hover:bg-gray-50"
          aria-label={`Copy ${label}`}
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
    </div>
  );
}

export function ContributionWebhook({
  provider,
  endpoint,
  configured,
  lastEventAt,
  onChanged,
}: {
  provider: string;
  /** The setup route: POST issues new credentials. */
  endpoint: string;
  configured?: boolean;
  lastEventAt?: string | null;
  onChanged?: () => void;
}) {
  const dialogs = useDialogs();
  const [issued, setIssued] = useState<Issued | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!WEBHOOK_PROVIDERS.has(provider)) return null;

  const issue = async () => {
    if (configured && !(await dialogs.confirm({ title: 'Replace the webhook credentials?', body: 'The current URL stops working at once, so update it in your payment processor right away.', emoji: '🔁', tone: 'warning', confirmLabel: 'Replace' }))) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(endpoint, { method: 'POST' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'Could not set up the webhook');
      setIssued(json as Issued);
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not set up the webhook');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="border-t border-gray-100 px-6 py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-gray-900">Contribution webhook</p>
          <p className="text-xs text-gray-500">
            {configured
              ? `Set up. ${lastEventAt ? `Last contribution received ${new Date(lastEventAt).toLocaleString()}.` : 'No contribution received yet.'}`
              : 'Not set up. Contributions are not recorded, or sent to your CRM, until it is.'}
          </p>
        </div>
        <button
          type="button"
          onClick={issue}
          disabled={busy}
          className="rounded border border-brand-200 px-3 py-1.5 text-xs font-medium text-brand hover:bg-brand-50 disabled:opacity-50"
        >
          {busy ? 'Working…' : configured ? 'Replace credentials' : 'Set up'}
        </button>
      </div>
      {error && <p className="mt-2 text-sm text-red-700">{error}</p>}

      {issued && (
        <div className="mt-3 space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-4">
          <p className="text-sm font-medium text-amber-900">Copy these now. We keep only a fingerprint, so they cannot be shown again.</p>
          {issued.provider === 'actblue' && issued.urls ? (
            <>
              <ol className="list-decimal space-y-1 pl-5 text-sm text-gray-800">
                <li>In ActBlue, open Tools → Integrations → Webhooks and request a new webhook.</li>
                <li>Use the donations URL below, with HTTP Basic Auth: the username and password below.</li>
                <li>Request a refund webhook and a cancellation webhook the same way, with their URLs.</li>
              </ol>
              <Copyable label="Donations URL" value={issued.urls.donation} />
              <Copyable label="Refunds URL" value={issued.urls.refund} />
              <Copyable label="Cancellations URL" value={issued.urls.cancellation} />
              {issued.username && <Copyable label="Username" value={issued.username} />}
              {issued.password && <Copyable label="Password" value={issued.password} />}
            </>
          ) : issued.provider === 'winred' ? (
            <>
              <ol className="list-decimal space-y-1 pl-5 text-sm text-gray-800">
                <li>In WinRed, open Utilities → Integrations → Add Integration → Webhook, and paste the URL below. Keep WinRed&apos;s default field names.</li>
                <li>WinRed does not sign its webhooks, so this URL is the only secret. Do not share it; if it leaks, replace the credentials here and update WinRed.</li>
              </ol>
              <Copyable label="Webhook URL" value={issued.url} />
            </>
          ) : (
            <>
              <ol className="list-decimal space-y-1 pl-5 text-sm text-gray-800">
                <li>In Anedot, add a webhook with the URL below, for donation events (completed, refunded, voided, chargebacks).</li>
                <li>Copy the webhook&apos;s secret token from Anedot into this integration&apos;s &ldquo;Webhook secret token&rdquo; field and save. Requests are refused until it is saved.</li>
              </ol>
              <Copyable label="Webhook URL" value={issued.url} />
            </>
          )}
        </div>
      )}
    </div>
  );
}
