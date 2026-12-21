'use client';

import { useEffect, useState } from 'react';
import { AdminLayout } from '@/components/admin/shared/AdminLayout';
import { MobileHistory } from '@/components/admin/mobile/MobileHistory';

/**
 * Mobile App Operations (replaces the system-admin "Desktop App" download page).
 *
 * Builds, store submissions and over-the-air updates run on Expo (EAS), started
 * by hand with the EAS CLI (apps/mobile/scripts/release.mjs). This page shows
 * which parts of the pipeline this deployment has configured (yes/no only, from
 * /api/admin/mobile/status), the builds and submissions Expo's webhooks have
 * reported (MOB-8, /api/admin/mobile/history), and the release commands. It
 * starts nothing: there are no release buttons (plan §7).
 */

const PLAN_URL = 'https://github.com/hgarg1/campaign-sites-main/blob/main/docs/MOBILE_APP_PLAN.md';

type Status = { configured: { projectId: boolean; webhookSecret: boolean } };

const SETTINGS: { key: keyof Status['configured']; env: string; what: string }[] = [
  { key: 'projectId', env: 'EXPO_PROJECT_ID', what: 'Which Expo project’s builds and submissions are recorded' },
  { key: 'webhookSecret', env: 'EXPO_WEBHOOK_SECRET', what: 'Verifies Expo’s build and submission webhooks' },
];

const COMMANDS: { name: string; command: string; from: string; does: string }[] = [
  { name: 'Testers', command: 'pnpm release:testers', from: 'Any branch', does: 'A preview build, installed by testers from Expo' },
  { name: 'Store release', command: 'pnpm release:store', from: 'main', does: 'Production builds for iOS and Android, sent to TestFlight and the Play internal track. Releasing to the public stays a step in App Store Connect and the Play Console' },
  { name: 'Hotfix', command: 'pnpm release:hotfix --message "…"', from: 'main', does: 'An over-the-air update to a share of phones (10% unless --rollout says otherwise), then to everyone with eas update:edit' },
];

const PHASES = [
  'Backend for mobile: one session helper for cookie or bearer tokens, devices, push, passkey domain files, shared theme',
  'App and pipeline: personal Apple, Google and Expo accounts; internal builds to testers; build history on this page (history and the release script are ready; builds wait on the accounts)',
  'Campaign workspace: websites, governance votes, notifications; light and dark themes; beta with campaign staff',
  'Store release: listings, privacy, review (Google first needs a 14-day closed test)',
  'Platform-admin workspace: alerts, users, organizations, sites; passkey-only, with step-up for destructive actions',
];

export default function MobileAppOperationsPage() {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/admin/mobile/status')
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(body.error ?? `Request failed (${r.status})`);
        setStatus(body as Status);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Could not load the configuration'));
  }, []);
  // LIVE-13: the configuration comes from the deployment's environment and cannot change while
  // it runs; the build and release history below follows the build service (MobileHistory).

  return (
    <AdminLayout title="Mobile App Operations" subtitle="Builds and releases of the CampaignSites app (campaign staff and platform admins), through Expo">
      <div className="max-w-4xl space-y-6">
        <section className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
          <h2 className="text-lg font-semibold text-gray-900">Builds run on Expo, not here</h2>
          <p className="mt-1 text-sm text-gray-600">
            The app&rsquo;s builds, store submissions and over-the-air updates run on Expo (EAS). Expo reports each build and
            submission to this deployment, and they are listed below. Releases are started by hand from the command line, not
            from this page.
          </p>
          <a
            href={PLAN_URL}
            target="_blank"
            rel="noreferrer"
            className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-blue-600 hover:text-blue-700"
          >
            Read the plan (docs/MOBILE_APP_PLAN.md) ↗
          </a>
        </section>

        <MobileHistory />

        <section className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
          <h2 className="text-base font-semibold text-gray-900">Configuration on this deployment</h2>
          <p className="mt-1 text-sm text-gray-600">Server settings the pipeline needs. Values are never shown, only whether each is set.</p>
          {error ? (
            <p role="alert" className="mt-4 text-sm text-red-600">{error}</p>
          ) : (
            <ul className="mt-4 divide-y divide-gray-100">
              {SETTINGS.map((s) => {
                const set = status?.configured[s.key];
                return (
                  <li key={s.key} className="flex items-center justify-between gap-3 sm:gap-4 py-3">
                    <div className="min-w-0">
                      <p className="font-mono text-sm text-gray-900 break-all">{s.env}</p>
                      <p className="text-xs text-gray-500">{s.what}</p>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        status === null ? 'bg-gray-100 text-gray-500' : set ? 'bg-green-50 text-green-700' : 'bg-amber-50 text-amber-800'
                      }`}
                    >
                      {status === null ? 'Checking…' : set ? 'Set' : 'Not set'}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
          <h2 className="text-base font-semibold text-gray-900">How builds and releases are started</h2>
          <p className="mt-1 text-sm text-gray-600">
            With the EAS CLI, from <code className="font-mono text-xs">apps/mobile</code> in a checkout with nothing uncommitted
            (<code className="font-mono text-xs">scripts/release.mjs</code>, build profiles in{' '}
            <code className="font-mono text-xs">eas.json</code>). Nothing builds or ships on a push. Store releases and hotfixes
            are refused unless the commit is on main. Store credentials are held by Expo, never in the repository.
          </p>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[36rem] sm:min-w-0 text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-gray-500">
                  <th className="py-2 pr-4 font-medium">Command</th>
                  <th className="py-2 pr-4 font-medium">From</th>
                  <th className="py-2 font-medium">Does</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {COMMANDS.map((p) => (
                  <tr key={p.name}>
                    <td className="py-2.5 pr-4 whitespace-nowrap">
                      <span className="font-medium text-gray-900">{p.name}</span>
                      <span className="block font-mono text-xs text-gray-500">{p.command}</span>
                    </td>
                    <td className="py-2.5 pr-4 text-gray-700">{p.from}</td>
                    <td className="py-2.5 text-gray-700">{p.does}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
          <h2 className="text-base font-semibold text-gray-900">Phases</h2>
          <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm text-gray-700">
            {PHASES.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ol>
        </section>
      </div>
    </AdminLayout>
  );
}
