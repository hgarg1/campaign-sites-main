'use client';

/**
 * Team: members, invites, activity and roles as tabs (components/tenant/shared/sections).
 * The shell and tabs stay mounted; only the open tab's content changes.
 */
import type { ReactNode } from 'react';
import { useParams } from 'next/navigation';
import { SectionLayout } from '@/components/tenant/shared/SectionLayout';
import { teamTabs } from '@/components/tenant/shared/sections';

export default function TeamLayout({ children }: { children: ReactNode }) {
  const orgId = useParams().id as string;
  return (
    <SectionLayout orgId={orgId} title="Team" label="Team sections" tabs={teamTabs(orgId)}>
      {children}
    </SectionLayout>
  );
}
