'use client';

/**
 * Settings: one screen with a tab for each part (components/tenant/shared/sections). The
 * shell and tabs stay mounted; only the open tab's content changes.
 */
import type { ReactNode } from 'react';
import { useParams } from 'next/navigation';
import { SectionLayout } from '@/components/tenant/shared/SectionLayout';
import { settingsTabs } from '@/components/tenant/shared/sections';

export default function SettingsLayout({ children }: { children: ReactNode }) {
  const orgId = useParams().id as string;
  return (
    <SectionLayout orgId={orgId} title="Settings" label="Settings sections" tabs={settingsTabs(orgId)}>
      {children}
    </SectionLayout>
  );
}
