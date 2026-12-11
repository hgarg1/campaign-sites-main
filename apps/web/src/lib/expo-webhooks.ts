/**
 * Expo's build and submission webhooks (MOB-8, docs/MOBILE_APP_PLAN.md §7).
 *
 * EAS posts a BUILD webhook when a build of the mobile app finishes, errors or
 * is canceled, and a SUBMIT webhook for store submissions. Expo documents no
 * API to list builds, so these deliveries are the history the Mobile App
 * Operations page shows (MobileBuild, MobileSubmission).
 *
 * Authentication: the `expo-signature` header is `sha1=` + the hex HMAC-SHA1 of
 * the raw body under the webhook's signing secret (EXPO_WEBHOOK_SECRET),
 * compared in constant time. Without the secret nothing is accepted (401, as
 * for a bad signature). When
 * EXPO_PROJECT_ID is set, a delivery about another Expo project is ignored.
 *
 * Both webhooks use the one URL, /api/webhooks/expo; the payload says which it
 * is. Expo retries a delivery answered outside 200–399, so a database failure
 * answers 503 and is retried; a delivery that is older than what is stored, or
 * about another project, answers 200 so it is not retried. Every value is
 * checked and capped before it is stored, and a link is kept only if it points
 * to expo.dev over https, since the page renders it.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from './database';
import { logger } from './logger';
import { logWebhookRejection } from './webhook-intake';

export const MAX_EXPO_WEBHOOK_BYTES = 256 * 1024;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PLATFORMS = new Set(['ios', 'android']);
const TOKEN = /^[A-Za-z0-9_.-]{1,64}$/;

export type ExpoWebhookResult = { status: number; body: Record<string, unknown> };

export function expoSignature(rawBody: string, secret: string): string {
  return `sha1=${createHmac('sha1', secret).update(rawBody, 'utf8').digest('hex')}`;
}

export function verifyExpoSignature(rawBody: string, header: string | null, secret: string): boolean {
  if (!header) return false;
  const expected = Buffer.from(expoSignature(rawBody, secret), 'utf8');
  const given = Buffer.from(header.trim(), 'utf8');
  return expected.length === given.length && timingSafeEqual(expected, given);
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function text(v: unknown, max: number): string | null {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  // Control characters out (a commit message's newlines become spaces), C1 and line separators too,
  // and the invisible ones that reorder or hide text (bidi overrides, zero widths); then capped.
  const s = String(v)
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ')
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '')
    .trim();
  if (!s) return null;
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

const token = (v: unknown): string | null => (typeof v === 'string' && TOKEN.test(v) ? v : null);

/** A link the page may render: https on expo.dev or one of its subdomains, and nothing else. */
export function expoLink(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 2048) return null;
  try {
    const url = new URL(v);
    const host = url.hostname.toLowerCase();
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    if (host !== 'expo.dev' && !host.endsWith('.expo.dev')) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function date(v: unknown): Date | null {
  if (typeof v !== 'string') return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

type Common = { id: string; platform: string; status: string; expoCreatedAt: Date; completedAt: Date | null; expoUpdatedAt: Date };

/** How far ahead of this server's clock a reported time may be: a row dated later would sit on top for good. */
export const MAX_CLOCK_SKEW_MS = 10 * 60_000;

function common(p: Record<string, unknown>, now = Date.now()): Common | null {
  const id = typeof p.id === 'string' && UUID.test(p.id) ? p.id.toLowerCase() : null;
  const platform = typeof p.platform === 'string' && PLATFORMS.has(p.platform) ? p.platform : null;
  const status = token(p.status);
  const expoCreatedAt = date(p.createdAt);
  if (!id || !platform || !status || !expoCreatedAt) return null;
  const late = (d: Date | null) => d !== null && d.getTime() > now + MAX_CLOCK_SKEW_MS;
  if (late(expoCreatedAt) || late(date(p.updatedAt)) || late(date(p.completedAt))) return null;
  const completedAt = date(p.completedAt);
  return { id, platform, status, expoCreatedAt, completedAt, expoUpdatedAt: date(p.updatedAt) ?? completedAt ?? expoCreatedAt };
}

export type BuildRow = Prisma.MobileBuildCreateInput;
export type SubmissionRow = Prisma.MobileSubmissionCreateInput;

export function parseBuild(p: Record<string, unknown>): BuildRow | null {
  const base = common(p);
  if (!base) return null;
  const meta = isObject(p.metadata) ? p.metadata : {};
  const artifacts = isObject(p.artifacts) ? p.artifacts : {};
  const error = isObject(p.error) ? p.error : {};
  const commit = typeof meta.gitCommitHash === 'string' && /^[0-9a-f]{7,40}$/i.test(meta.gitCommitHash) ? meta.gitCommitHash.toLowerCase() : null;
  return {
    ...base,
    profile: token(meta.buildProfile),
    distribution: token(meta.distribution),
    appVersion: text(meta.appVersion, 32),
    buildNumber: text(meta.appBuildVersion, 32),
    runtimeVersion: text(meta.runtimeVersion, 128),
    channel: token(meta.channel),
    gitCommitHash: commit,
    gitCommitMessage: text(meta.gitCommitMessage, 200),
    detailsUrl: expoLink(p.buildDetailsPageUrl),
    artifactUrl: expoLink(artifacts.buildUrl),
    errorCode: token(error.errorCode),
    errorMessage: text(error.message, 500),
  };
}

export function parseSubmission(p: Record<string, unknown>): SubmissionRow | null {
  const base = common(p);
  if (!base) return null;
  const info = isObject(p.submissionInfo) ? p.submissionInfo : {};
  const error = isObject(info.error) ? info.error : {};
  const buildId = typeof p.turtleBuildId === 'string' && UUID.test(p.turtleBuildId) ? p.turtleBuildId.toLowerCase() : null;
  return {
    ...base,
    buildId,
    detailsUrl: expoLink(p.submissionDetailsPageUrl),
    logsUrl: expoLink(info.logsUrl),
    errorCode: token(error.errorCode),
    errorMessage: text(error.message, 500),
  };
}

/** Which webhook a payload is: a submission carries submission fields, a build carries build fields. */
export function payloadKind(p: Record<string, unknown>): 'submission' | 'build' | null {
  if ('submissionInfo' in p || 'submissionDetailsPageUrl' in p) return 'submission';
  if ('buildDetailsPageUrl' in p || 'artifacts' in p || 'metadata' in p) return 'build';
  return null;
}

const isUniqueViolation = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

/**
 * Store a row unless a newer delivery for it is already stored. The update only
 * matches a row whose stored updatedAt is not newer; if none matched, either the
 * row is new (create) or a newer one is stored (the create hits the key, and
 * the guarded update is tried once more in case the row appeared meanwhile).
 */
async function storeNewest(kind: 'build' | 'submission', row: BuildRow | SubmissionRow): Promise<'stored' | 'stale'> {
  const delegate = (kind === 'build' ? prisma.mobileBuild : prisma.mobileSubmission) as unknown as {
    updateMany(args: unknown): Promise<{ count: number }>;
    create(args: unknown): Promise<unknown>;
  };
  const { id, ...rest } = row;
  const updated = await delegate.updateMany({ where: { id, expoUpdatedAt: { lte: row.expoUpdatedAt } }, data: rest });
  if (updated.count > 0) return 'stored';
  try {
    await delegate.create({ data: row });
    return 'stored';
  } catch (e) {
    if (!isUniqueViolation(e)) throw e;
    // Another delivery for the same id created the row in between: apply the
    // newer-wins update once more, so a newer delivery that lost the race still lands.
    const again = await delegate.updateMany({ where: { id, expoUpdatedAt: { lte: row.expoUpdatedAt } }, data: rest });
    return again.count > 0 ? 'stored' : 'stale';
  }
}

/** Refusals are logged at most once a minute per reason (lib/webhook-intake), so unsigned requests cannot fill the log. */
async function reject(reason: string, status: number): Promise<ExpoWebhookResult> {
  await logWebhookRejection('expo', reason, 'Expo webhook');
  return { status, body: { error: status === 401 ? 'Unauthorized' : status === 413 ? 'Too large' : 'Bad request' } };
}

export async function receiveExpoWebhook(input: { headers: Headers; rawBody: string }): Promise<ExpoWebhookResult> {
  const secret = process.env.EXPO_WEBHOOK_SECRET?.trim();
  // Unset: refused like a bad signature, so a stranger cannot tell the difference (the log says which).
  if (!secret) return reject('EXPO_WEBHOOK_SECRET is not set', 401);
  if (Buffer.byteLength(input.rawBody, 'utf8') > MAX_EXPO_WEBHOOK_BYTES) return reject('body too large', 413);
  if (!verifyExpoSignature(input.rawBody, input.headers.get('expo-signature'), secret)) return reject('signature mismatch', 401);

  let payload: unknown;
  try {
    payload = JSON.parse(input.rawBody);
  } catch {
    return reject('body is not JSON', 400);
  }
  if (!isObject(payload)) return reject('body is not an object', 400);

  const projectId = process.env.EXPO_PROJECT_ID?.trim();
  if (projectId && payload.appId !== projectId) {
    logger.warn('Expo webhook for another project ignored', 'webhooks', { provider: 'expo' });
    return { status: 200, body: { ignored: 'another project' } };
  }

  const kind = payloadKind(payload);
  const row = kind === 'build' ? parseBuild(payload) : kind === 'submission' ? parseSubmission(payload) : null;
  if (!kind || !row) return reject('not a build or submission payload', 400);

  const outcome = await storeNewest(kind, row);
  logger.info(`Expo ${kind} ${row.status}`, 'webhooks', { provider: 'expo', id: row.id, platform: row.platform, status: row.status, outcome });
  return { status: 200, body: { ok: true, kind, outcome } };
}
