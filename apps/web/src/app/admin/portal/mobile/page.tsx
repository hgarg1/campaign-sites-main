'use client';

import { useEffect, useState } from 'react';
import { AdminLayout } from '@/components/admin/shared/AdminLayout';
import { MobileHistory } from '@/components/admin/mobile/MobileHistory';

/**
 * Mobile App Operations (replaces the system-admin "Desktop App" download page).
 *
 * Builds, store submissions and over-the-air updates run on Expo (EAS). This
 * page shows which parts of the pipeline this deployment has configured
 * (yes/no only, from /api/admin/mobile/status), the builds and submissions
 * Expo's webhooks have reported (MOB-8, /api/admin/mobile/history), and points
 * to the plan. Release buttons arrive in the plan's phase 4; nothing here
 * pretends they exist yet.
 */

const PLAN_URL = 'https://github.com/hgarg1/campaign-sites-main/blob/main/docs/MOBILE_APP_PLAN.md';

type Status = { configured: { projectId: boolean; token: boolean; webhookSecret: boolean } };

const SETTINGS: { key: keyof Status['configured']; env: string; what: string }[] = [
  { key: 'projectId', env: 'EXPO_PROJECT_ID', what: 'Which Expo project releases are started for' },
  { key: 'token', env: 'EXPO_TOKEN', what: 'Expo robot-user token used to start release workflows' },
  { key: 'webhookSecret', env: 'EXPO_WEBHOOK_SECRET', what: 'Verifies Expo’s build and submission webhooks' },
];

const PIPELINE: { name: string; file: string; when: string; does: string }[] = [
  { name: 'Pull request', file: 'pr.yml', when: 'A PR changes the app, or the types and theme it shares', does: 'Preview build, or an over-the-air update on the PR’s own branch when the native code is unchanged; links posted on the PR' },
  { name: 'Main', file: 'main.yml', when: 'The same changes reach main', does: 'Same, on the preview channel: testers always have main' },
  { name: 'Release', file: 'release.yml', when: 'A mobile-vX.Y.Z tag, or started by hand', does: 'Guard (on main, tag matches the app version) → production builds → approval → TestFlight and the Play internal track. Releasing to the public stays a step in App Store Connect and the Play Console' },
  { name: 'Hotfix', file: 'hotfix.yml', when: 'Started by hand', does: 'Guard (on main) → over-the-air update to production for a chosen share of phones → approval → everyone' },
];

const PHASES = [
  'Backend for mobile: one session helper for cookie or bearer tokens, devices, push, passkey domain files, shared theme',
  'App and pipeline: personal Apple, Google and Expo accounts; internal builds to testers; build history on this page (history and workflows are ready; builds wait on the accounts)',
  'Campaign workspace: websites, governance votes, notifications; light and dark themes; beta with campaign staff',
  'Store release: listings, privacy, review (Google first needs a 14-day closed test); release buttons on this page',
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

  return (
    <AdminLayout title="Mobile App Operations" subtitle="Builds and releases of the CampaignSites app (campaign staff and platform admins), through Expo">
      <div className="max-w-4xl space-y-6">
        <section className="bg-white rounded-xl border border-gray-200 p-6">
          <h2 className="text-lg font-semibold text-gray-900">Builds run on Expo, not here</h2>
          <p className="mt-1 text-sm text-gray-600">
            The app&rsquo;s builds, store submissions and over-the-air updates run on Expo (EAS). Expo reports each build and
            submission to this deployment, and they are listed below. Starting a release from this page comes later.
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

        <section className="bg-white rounded-xl border border-gray-200 p-6">
          <h2 className="text-base font-semibold text-gray-900">Configuration on this deployment</h2>
          <p className="mt-1 text-sm text-gray-600">Server settings the pipeline needs. Values are never shown, only whether each is set.</p>
          {error ? (
            <p role="alert" className="mt-4 text-sm text-red-600">{error}</p>
          ) : (
            <ul className="mt-4 divide-y divide-gray-100">
              {SETTINGS.map((s) => {
                const set = status?.configured[s.key];
                return (
                  <li key={s.key} className="flex items-center justify-between gap-4 py-3">
                    <div>
                      <p className="font-mono text-sm text-gray-900">{s.env}</p>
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

        <section className="bg-white rounded-xl border border-gray-200 p-6">
          <h2 className="text-base font-semibold text-gray-900">How builds and releases run</h2>
          <p className="mt-1 text-sm text-gray-600">
            EAS Workflows in <code className="font-mono text-xs">apps/mobile/.eas/workflows</code>, with the build profiles in{' '}
            <code className="font-mono text-xs">apps/mobile/eas.json</code>. A release or hotfix can only be started by an Expo
            release manager, runs one at a time, and waits for an approval in Expo. Store credentials are held by Expo, never in
            the repository. They run once the Expo project is connected to the repository.
          </p>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-gray-500">
                  <th className="py-2 pr-4 font-medium">Workflow</th>
                  <th className="py-2 pr-4 font-medium">Runs when</th>
                  <th className="py-2 font-medium">Does</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {PIPELINE.map((p) => (
                  <tr key={p.name}>
                    <td className="py-2.5 pr-4 whitespace-nowrap">
                      <span className="font-medium text-gray-900">{p.name}</span>
                      <span className="block font-mono text-xs text-gray-500">{p.file}</span>
                    </td>
                    <td className="py-2.5 pr-4 text-gray-700">{p.when}</td>
                    <td className="py-2.5 text-gray-700">{p.does}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="bg-white rounded-xl border border-gray-200 p-6">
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
