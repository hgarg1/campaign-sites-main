'use client';

import { useEffect, useState } from 'react';
import { useTenantMembers, type TenantMember } from '@/hooks/useTenant';

/**
 * The signed-in person's role in this organization: their own row in the team list, so a
 * change of role shows here as soon as the list refreshes. `undefined` while it is not known
 * yet, `null` when it cannot be told (the server still decides every action).
 */
export function useMyOrgRole(orgId: string): TenantMember['role'] | null | undefined {
  const [userId, setUserId] = useState<string | null | undefined>(undefined);
  const { data: members, loading, error } = useTenantMembers(orgId);

  useEffect(() => {
    let live = true;
    fetch('/api/auth/me', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((me: { id?: string } | null) => live && setUserId(me?.id ?? null))
      .catch(() => live && setUserId(null));
    return () => {
      live = false;
    };
  }, []);

  if (userId === undefined || (loading && members.length === 0 && !error)) return undefined;
  if (!userId) return null;
  return members.find((m) => m.userId === userId || m.user.id === userId)?.role ?? null;
}
