'use client';

import { useEffect, useState } from 'react';
import { AdminLayout } from '@/components/admin/shared/AdminLayout';

/**
 * Mobile App Operations (replaces the system-admin "Desktop App" download page).
 *
 * The mobile app is planned, not built: builds, store submissions and
 * over-the-air updates will run on Expo (EAS). This page says so plainly,
 * shows which parts of the pipeline this deployment has configured (yes/no
 * only, from /api/admin/mobile/status), and points to the plan. Build history
 * and release buttons arrive with the webhook and dispatch work in the plan's
 * phases 2 and 4; nothing here pretends they exist yet.
 */

const PLAN_URL = 'https://github.com/hgarg1/campaign-sites-main/blob/main/docs/MOBILE_APP_PLAN.md';

type Status = { configured: { projectId: boolean; token: boolean; webhookSecret: boolean } };

const SETTINGS: { key: keyof Status['configured']; env: string; what: string }[] = [
  { key: 'projectId', env: 'EXPO_PROJECT_ID', what: 'Which Expo project releases are started for' },
  { key: 'token', env: 'EXPO_TOKEN', what: 'Expo robot-user token used to start release workflows' },
  { key: 'webhookSecret', env: 'EXPO_WEBHOOK_SECRET', what: 'Verifies Expo’s build and submission webhooks' },
];

const PIPELINE: { name: string; when: string; does: string }[] = [
  { name: 'Pull request', when: 'A PR changes the app', does: 'Preview build, or an over-the-air update when native code is unchanged; link posted on the PR' },
  { name: 'Main', when: 'A merge to main', does: 'Testers’ preview channel always has main' },
  { name: 'Release', when: 'A mobile-v* tag on main', does: 'Production builds → TestFlight and Play internal → approval → store review' },
  { name: 'Hotfix', when: 'Started by an approver', does: 'Over-the-air update to production at a chosen rollout percentage → approval → 100%' },
];

const PHASES = [
  'Accounts and design: Expo, Apple Developer (organization), Google Play Console; prototypes tested with campaign staff',
  'Backend for mobile: one session helper for cookie or bearer tokens, devices, push, passkey domain files, shared theme',
  'App and pipeline: internal builds to testers; build history on this page',
  'Campaign workspace: websites, governance votes, notifications, contributions; light and dark themes',
  'Store release: listings, privacy, review; release buttons on this page',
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
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold text-gray-900">The mobile app is planned, not built yet</h2>
              <p className="mt-1 text-sm text-gray-600">
                There are no builds or releases to show. When the app exists, its builds, store submissions and
                over-the-air updates will run on Expo (EAS), and this page will list them and start releases.
              </p>
            </div>
            <span className="shrink-0 inline-flex items-center rounded-full bg-gray-100 px-3 py-1 text-xs font-medium text-gray-700">
              Not started
            </span>
          </div>
          <a
            href={PLAN_URL}
            target="_blank"
            rel="noreferrer"
            className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-blue-600 hover:text-blue-700"
          >
            Read the plan (docs/MOBILE_APP_PLAN.md) ↗
          </a>
        </section>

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
          <h2 className="text-base font-semibold text-gray-900">How builds and releases will run</h2>
          <p className="mt-1 text-sm text-gray-600">
            EAS Workflows in the repository’s <code className="font-mono text-xs">.eas/workflows</code>. Production steps need an
            approver in Expo; store credentials are held by Expo, never in the repository.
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
                    <td className="py-2.5 pr-4 font-medium text-gray-900 whitespace-nowrap">{p.name}</td>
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
