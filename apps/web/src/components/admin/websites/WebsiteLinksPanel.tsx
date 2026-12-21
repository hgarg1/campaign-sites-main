'use client';

/**
 * Where to see the site: its live address, and a preview link to the newest
 * release that is not live yet. Issuing a preview link needs the
 * `websites:preview` admin claim, the org's policies must allow it, and a
 * justification is recorded in the audit log.
 */
import { useCallback, useEffect, useState } from 'react';
import { useSystemAdminPermissions } from '@/hooks/use-system-admin-permissions';

type LiveState = 'live' | 'maintenance' | 'suspended' | 'archived' | 'not_published';

interface Links {
  live: { state: LiveState; url: string | null; platformUrl: string | null; releaseId: string | null; publishedAt: string | null };
  preview: { releaseId: string; createdAt: string; verified: boolean; approval: string | null } | null;
  previewPolicy: { allowed: true } | { allowed: false; reason: string };
}

interface Issued {
  url: string;
  expiresAt: string;
  releaseId: string;
}

const STATE_LABEL: Record<LiveState, { text: string; className: string }> = {
  live: { text: 'Live', className: 'bg-green-100 text-green-800' },
  maintenance: { text: 'Maintenance page', className: 'bg-amber-100 text-amber-900' },
  suspended: { text: 'Suspended', className: 'bg-red-100 text-red-800' },
  archived: { text: 'Archived', className: 'bg-gray-100 text-gray-700' },
  not_published: { text: 'Not published', className: 'bg-gray-100 text-gray-700' },
};

const fmt = (iso: string) =>
  new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

const host = (url: string) => url.replace(/^https:\/\//, '');

export function WebsiteLinksPanel({ websiteId }: { websiteId: string }) {
  const { hasPermission } = useSystemAdminPermissions();
  const canIssue = hasPermission('system_admin_portal:websites:preview');
  const [links, setLinks] = useState<Links | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [issued, setIssued] = useState<Issued | null>(null);
  const [asking, setAsking] = useState(false);
  const [justification, setJustification] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/admin/websites/${websiteId}/links`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setLinks(await res.json());
      setLoadError(null);
    } catch {
      setLoadError('Could not load the site’s links.');
    }
  }, [websiteId]);

  useEffect(() => {
    load();
  }, [load]);

  const issue = async () => {
    setBusy(true);
    setError(null);
    setCopied(false);
    try {
      const res = await fetch(`/api/admin/websites/${websiteId}/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ justification: justification.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.url) throw new Error(typeof data.error === 'string' ? data.error : 'Preview unavailable');
      setIssued(data);
      setAsking(false);
      setJustification('');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Preview unavailable');
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (!issued) return;
    try {
      await navigator.clipboard.writeText(issued.url);
      setCopied(true);
    } catch {
      setError('Could not copy. Select the link and copy it by hand.');
    }
  };

  if (loadError) {
    return (
      <section className="rounded-xl border border-gray-200 bg-white p-4 sm:p-5">
        <h3 className="text-base font-semibold text-gray-900">Site links</h3>
        <p className="mt-2 text-sm text-red-700" role="alert">
          {loadError}
        </p>
      </section>
    );
  }
  if (!links) return null;

  const { live, preview, previewPolicy } = links;
  const label = STATE_LABEL[live.state];
  // A link issued for a release that is no longer the preview target is stale.
  const current = issued && preview && issued.releaseId === preview.releaseId ? issued : null;

  return (
    <section aria-labelledby="site-links-heading" className="rounded-xl border border-gray-200 bg-white p-4 sm:p-5">
      <h3 id="site-links-heading" className="text-base font-semibold text-gray-900">
        Site links
      </h3>

      <div className="mt-4">
        <div className="flex items-center gap-2">
          <h4 className="text-sm font-medium text-gray-700">Live site</h4>
          <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${label.className}`}>{label.text}</span>
        </div>
        {live.url ? (
          <div className="mt-1 space-y-1">
            <a href={live.url} target="_blank" rel="noopener noreferrer" className="block break-all text-sm font-medium text-blue-600 hover:text-blue-700">
              Visit {host(live.url)} ↗
            </a>
            {live.platformUrl && live.platformUrl !== live.url && (
              <a href={live.platformUrl} target="_blank" rel="noopener noreferrer" className="block break-all text-xs text-gray-600 hover:text-blue-700">
                Also at {host(live.platformUrl)} ↗
              </a>
            )}
            {live.state === 'maintenance' && <p className="text-xs text-gray-600">Visitors see the maintenance page.</p>}
          </div>
        ) : (
          <p className="mt-1 text-sm text-gray-600">
            {live.state === 'not_published' ? 'This site has never gone live.' : 'The site is not being served.'}
          </p>
        )}
      </div>

      <div className="mt-5 border-t border-gray-100 pt-4">
        <h4 className="text-sm font-medium text-gray-700">Preview of the unpublished release</h4>
        {!preview ? (
          <p className="mt-1 text-sm text-gray-600">
            {live.state === 'not_published' ? 'No release has been built yet.' : 'Nothing is waiting to be published: the live site is the newest release.'}
          </p>
        ) : (
          <>
            <p className="mt-1 text-sm text-gray-600">
              Built {fmt(preview.createdAt)}
              {preview.verified ? ', passed verification' : ', not yet verified'}
              {preview.approval === 'PENDING' && ', awaiting approval'}.
            </p>

            {current && (
              <div className="mt-3 rounded-lg bg-gray-50 p-3">
                <a href={current.url} target="_blank" rel="noopener noreferrer" className="break-all text-sm font-medium text-blue-600 hover:text-blue-700">
                  Open preview ↗
                </a>
                <div className="mt-2 flex items-center gap-2">
                  <input
                    readOnly
                    value={current.url}
                    aria-label="Preview link"
                    onFocus={(e) => e.currentTarget.select()}
                    className="min-w-0 flex-1 rounded border border-gray-300 bg-white px-2 py-1 font-mono text-xs text-gray-800"
                  />
                  <button type="button" onClick={copy} className="min-h-11 sm:min-h-0 shrink-0 rounded border border-gray-300 bg-white px-2 py-1 text-xs font-medium text-gray-800 hover:bg-gray-50">
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <p className="mt-2 text-xs text-gray-600">Expires {fmt(current.expiresAt)}. Anyone with the link can view the preview until then.</p>
              </div>
            )}

            {!previewPolicy.allowed ? (
              <p className="mt-3 text-sm text-amber-900">Preview links are off for this organization: {previewPolicy.reason}</p>
            ) : !canIssue ? (
              <p className="mt-3 text-sm text-gray-600">Your role cannot issue preview links.</p>
            ) : asking ? (
              <div className="mt-3 space-y-2">
                <label htmlFor="preview-justification" className="block text-sm font-medium text-gray-700">
                  Why do you need a preview link?
                </label>
                <textarea
                  id="preview-justification"
                  value={justification}
                  onChange={(e) => setJustification(e.target.value)}
                  maxLength={500}
                  rows={2}
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                  placeholder="Recorded in the audit log"
                />
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={issue}
                    disabled={busy || !justification.trim()}
                    className="rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    {busy ? 'Issuing…' : current ? 'Issue a new link' : 'Issue link'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAsking(false);
                      setError(null);
                    }}
                    className="rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium text-gray-800 hover:bg-gray-50"
                  >
                    Cancel
                  </button>
                </div>
                {current && <p className="text-xs text-gray-600">The link above keeps working until it expires; a new one does not cancel it.</p>}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setAsking(true)}
                className="mt-3 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-800 hover:bg-gray-50"
              >
                {current ? 'Regenerate preview link' : 'Generate preview link'}
              </button>
            )}
          </>
        )}
        {error && (
          <p className="mt-2 text-sm text-red-700" role="alert">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}
