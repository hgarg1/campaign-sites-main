/**
 * The mobile app's builds and store submissions (MOB-8), newest first, as
 * Expo's webhooks reported them (lib/expo-webhooks): one reading for the web's
 * Mobile App Operations page (GET /api/admin/mobile/history) and the app's
 * admin workspace (MOB-34). Expo documents no API to list builds, so these
 * rows are the source of truth.
 */
import type { MobileBuild, MobileSubmission } from '@prisma/client';
import { prisma } from './database';

export const HISTORY_PAGE = 25;
const PLATFORMS = new Set(['ios', 'android']);
const PROFILE = /^[A-Za-z0-9_.-]{1,64}$/;
/** Expo's ids are UUIDs. */
export const EXPO_ID = /^[0-9a-f-]{36}$/;

export type HistoryKind = 'builds' | 'submissions';
export type HistoryQuery = { kind: HistoryKind; platform: string | null; profile: string | null; after: string | null };

/** The query asked for, or what is wrong with it. */
export function readHistoryQuery(q: URLSearchParams): HistoryQuery | { error: string } {
  const kind = q.get('kind') ?? 'builds';
  if (kind !== 'builds' && kind !== 'submissions') return { error: 'kind must be builds or submissions' };
  const platform = q.get('platform');
  if (platform && !PLATFORMS.has(platform)) return { error: 'platform must be ios or android' };
  const profile = q.get('profile');
  if (profile && (kind !== 'builds' || !PROFILE.test(profile))) return { error: 'Invalid profile' };
  const after = q.get('after');
  if (after && !EXPO_ID.test(after)) return { error: 'Invalid cursor' };
  return { kind, platform: platform || null, profile: profile || null, after: after || null };
}

export type HistoryPage =
  | { kind: 'builds'; items: MobileBuild[]; next: string | null }
  | { kind: 'submissions'; items: MobileSubmission[]; next: string | null };

/** One page, and the id to ask after for the next (null at the end). */
export async function mobileHistory(q: HistoryQuery): Promise<HistoryPage> {
  const page = {
    orderBy: [{ expoCreatedAt: 'desc' as const }, { id: 'desc' as const }],
    take: HISTORY_PAGE + 1,
    ...(q.after ? { cursor: { id: q.after }, skip: 1 } : {}),
  };
  if (q.kind === 'builds') {
    const rows = await prisma.mobileBuild.findMany({ where: { ...(q.platform ? { platform: q.platform } : {}), ...(q.profile ? { profile: q.profile } : {}) }, ...page });
    const items = rows.slice(0, HISTORY_PAGE);
    return { kind: 'builds', items, next: rows.length > HISTORY_PAGE ? items[items.length - 1].id : null };
  }
  const rows = await prisma.mobileSubmission.findMany({ where: q.platform ? { platform: q.platform } : {}, ...page });
  const items = rows.slice(0, HISTORY_PAGE);
  return { kind: 'submissions', items, next: rows.length > HISTORY_PAGE ? items[items.length - 1].id : null };
}

/** Which pieces of the pipeline are configured here: yes or no, never a value (§7). */
export function pipelineConfigured(): { projectId: boolean; webhookSecret: boolean } {
  const set = (name: string) => Boolean(process.env[name]?.trim());
  return { projectId: set('EXPO_PROJECT_ID'), webhookSecret: set('EXPO_WEBHOOK_SECRET') };
}
