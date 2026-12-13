'use client';

/** Team → Members. Invites, activity and roles are the section's other tabs (team/layout.tsx). */
import { TeamView } from '@/components/tenant/team/TeamView';

export default function TeamMembersPage() {
  return <TeamView tab="members" />;
}
