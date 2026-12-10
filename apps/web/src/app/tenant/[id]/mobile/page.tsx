'use client';

/**
 * The CampaignSites mobile app, for the people of this organization. Replaces
 * the tenant "Desktop App" download page, as Mobile App Operations replaced the
 * system admin's (docs/MOBILE_APP_PLAN.md).
 *
 * Says what the app does, and what stays on the web, as built (MOB-13 to
 * MOB-18); where to get it, which until the store listings exist is "in
 * testing" (store links appear when NEXT_PUBLIC_IOS_APP_URL and
 * NEXT_PUBLIC_ANDROID_APP_URL are set); and the phones the person is signed in
 * on, each of which they can sign out here (MobileDevicesCard, as on the
 * system admin profile).
 */
import type { ReactNode } from 'react';
import { useParams } from 'next/navigation';
import { TenantLayout } from '@/components/tenant/shared';
import { MobileDevicesCard } from '@/components/admin/devices/MobileDevicesCard';

const IOS_URL = process.env.NEXT_PUBLIC_IOS_APP_URL;
const ANDROID_URL = process.env.NEXT_PUBLIC_ANDROID_APP_URL;

const IN_THE_APP: { title: string; text: string; who?: string }[] = [
  { title: 'Home', text: 'What needs you now: a site whose build failed, and votes waiting on you.' },
  { title: 'Sites', text: 'Preview a site, publish a version that’s ready, approve one, and share a preview link.' },
  { title: 'Votes', text: 'Read a governance proposal and approve or reject it, with a comment.' },
  { title: 'Activity and push', text: 'Your notifications, pushed to your phone. Choose which kinds you get.' },
  { title: 'Team', text: 'Invite people, change their roles and remove them.', who: 'Owners and admins' },
  { title: 'Contributions', text: 'Totals for the last day, week and 30 days, and recent gifts, behind Face ID or the phone’s code.', who: 'Owners and admins' },
];

const ON_THE_WEB = [
  'Editing a site, rebuilding it and rolling it back',
  'Contribution details and exports',
  'Hierarchy, ownership and governance rules',
  'Integrations, usage and settings',
];

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="rounded-xl border border-gray-200 bg-white p-5">
      <h2 id={id} className="text-lg font-semibold text-gray-900">
        {title}
      </h2>
      <div className="mt-3">{children}</div>
    </section>
  );
}

function StoreLink({ href, label }: { href: string; label: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center rounded-lg bg-gray-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-gray-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
    >
      {label}
    </a>
  );
}

export default function TenantMobileAppPage() {
  const orgId = useParams().id as string;
  const inStores = Boolean(IOS_URL || ANDROID_URL);

  return (
    <TenantLayout orgId={orgId} title="Mobile App" subtitle="Your campaign on your phone">
      <div className="space-y-6">
        <Section id="mobile-get" title={inStores ? 'Get the app' : 'In testing'}>
          {inStores ? (
            <>
              <p className="text-sm text-gray-600">
                Sign in with the same email and password, or passkey, as here. The app opens on this campaign, and you can switch to your others.
              </p>
              <div className="mt-4 flex flex-wrap gap-3">
                {IOS_URL && <StoreLink href={IOS_URL} label="App Store (iPhone)" />}
                {ANDROID_URL && <StoreLink href={ANDROID_URL} label="Google Play (Android)" />}
              </div>
            </>
          ) : (
            <p className="text-sm text-gray-600">
              The CampaignSites app for iPhone and Android is being tested and isn’t in the App Store or Google Play yet. When it is, the links
              appear here. You’ll sign in with the same email and password, or passkey, as here.
            </p>
          )}
          <p className="mt-3 text-xs text-gray-500">
            Made for phones. It also runs on iPads and Android tablets, where layouts for larger screens are on the way.
          </p>
        </Section>

        <Section id="mobile-does" title="What you can do in the app">
          <ul className="grid gap-4 sm:grid-cols-2">
            {IN_THE_APP.map((f) => (
              <li key={f.title}>
                <p className="text-sm font-semibold text-gray-900">
                  {f.title}
                  {f.who && <span className="ml-2 rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600">{f.who}</span>}
                </p>
                <p className="mt-1 text-sm text-gray-600">{f.text}</p>
              </li>
            ))}
          </ul>
          <h3 className="mt-6 text-sm font-semibold text-gray-900">Stays on the web</h3>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-gray-600">
            {ON_THE_WEB.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </Section>

        <MobileDevicesCard mode="self" />
        <p className="-mt-3 text-xs text-gray-500">
          Lost a phone? Sign it out here: its session ends the next time it reaches CampaignSites, and it stops getting your notifications.
        </p>

        <Section id="mobile-privacy" title="Privacy">
          <p className="text-sm text-gray-600">
            The app counts which screens and buttons are used, and reports crashes, so we can see what to improve. It never sends names, emails,
            campaign or site names, or anything you type. Turn it off in the app under More → Share usage and crash reports.
          </p>
        </Section>
      </div>
    </TenantLayout>
  );
}
