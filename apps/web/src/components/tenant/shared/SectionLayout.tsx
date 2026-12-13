'use client';

/**
 * The shell of a section with tabs, rendered once by the section's Next layout: the portal
 * (sidebar, top bar, billing banner), an optional header, and the tabs. Moving between tabs
 * replaces only the tab's content; the shell stays mounted.
 */
import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { TenantLayout } from './TenantLayout';
import { SectionTabs, activeSectionTab, type SectionTab } from './SectionTabs';

export function SectionLayout({
  orgId,
  title,
  subtitle,
  tabs,
  label,
  header,
  children,
}: {
  orgId: string;
  title: string;
  /** Shown when the open tab has no description of its own. */
  subtitle?: string;
  tabs: SectionTab[];
  /** The tab bar's accessible name ("Settings sections"). */
  label: string;
  header?: ReactNode;
  children: ReactNode;
}) {
  const pathname = usePathname() ?? '';
  const active = activeSectionTab(tabs, pathname);

  return (
    <TenantLayout title={title} subtitle={active?.description ?? subtitle} orgId={orgId}>
      {header}
      {tabs.length > 0 && <SectionTabs tabs={tabs} label={label} />}
      {children}
    </TenantLayout>
  );
}
