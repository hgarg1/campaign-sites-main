import { useCallback } from 'react';
import { useRouter, type Href } from 'expo-router';
import type { NotificationTarget } from './notification-link';
import { useWorkspace } from './workspace';

/** Opens a notification's item, switching to its campaign first when the account belongs to it. */
export function useOpenTarget(): (target: NotificationTarget) => void {
  const router = useRouter();
  const { organizations, current, choose } = useWorkspace();
  return useCallback(
    (target) => {
      if (target.orgId && target.orgId !== current?.id && organizations.some((o) => o.id === target.orgId)) choose(target.orgId);
      router.push(target.path as Href);
    },
    [router, organizations, current?.id, choose],
  );
}

/** "Just now", "5 min ago", "3 h ago", "2 days ago". */
export function ago(iso: string, now = Date.now()): string {
  const ms = now - new Date(iso).getTime();
  if (!Number.isFinite(ms)) return '';
  const min = Math.floor(ms / 60_000);
  if (min < 1) return 'Just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.floor(h / 24);
  return d === 1 ? 'Yesterday' : `${d} days ago`;
}
