import { useCallback } from 'react';
import { useRouter, type Href } from 'expo-router';
import type { NotificationTarget } from './notification-link';
import { useOpenItem } from './split';
import { useWorkspace } from './workspace';

/**
 * Opens a notification's item, switching to its campaign first when the
 * account belongs to it. `inPane` can take the item instead (MOB-22: beside
 * Activity's list at expanded width), given the campaign it opens in; it
 * returns whether it did. Otherwise a site or proposal opens beside its own
 * list at expanded width (lib/split useOpenItem).
 */
export function useOpenTarget(): (target: NotificationTarget, inPane?: (path: string, orgId: string | undefined) => boolean) => void {
  const router = useRouter();
  const openItem = useOpenItem();
  const { organizations, current, choose } = useWorkspace();
  return useCallback(
    (target, inPane) => {
      const other = target.orgId && target.orgId !== current?.id && organizations.some((o) => o.id === target.orgId) ? target.orgId : null;
      if (other) choose(other);
      if (inPane?.(target.path, other ?? current?.id)) return;
      if (/^\/(site|proposal)\//.test(target.path)) openItem(target.path);
      else router.push(target.path as Href);
    },
    [router, openItem, organizations, current?.id, choose],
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

/** As `ago`, in words a screen reader says well ("3 hours ago", not "3 h ago"), lowercase for inside a sentence. */
export function agoSpoken(iso: string, now = Date.now()): string {
  return ago(iso, now)
    .replace(/^(\d+) min ago$/, (_, n: string) => `${n} ${n === '1' ? 'minute' : 'minutes'} ago`)
    .replace(/^(\d+) h ago$/, (_, n: string) => `${n} ${n === '1' ? 'hour' : 'hours'} ago`)
    .toLowerCase();
}
