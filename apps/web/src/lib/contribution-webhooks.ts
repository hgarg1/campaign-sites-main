/**
 * PW-404: contribution webhooks from the fundraising processors.
 *
 * Each fundraising integration (a website's or the org's) can be issued its
 * own webhook URL, `/api/webhooks/{provider}/{key}`. The key is 32 random
 * bytes and only its SHA-256 is stored, so the URL is shown once. On top of
 * the key, every request must pass the processor's own check:
 *
 * - ActBlue: HTTP Basic Auth. We issue the password with the URL (again, only
 *   its hash is kept), and the campaign enters both in ActBlue. ActBlue sends
 *   donations, refunds and cancellations to separate webhooks, so the refund
 *   and cancellation URLs carry `?event=refund` / `?event=cancellation`.
 * - Anedot: an HMAC-SHA256 of the raw body in `X-Request-Signature`, keyed
 *   with the account's secret token, which the campaign saves in the
 *   integration's config as `webhookSecret` (sealed like every credential).
 * - WinRed (PW-406): WinRed documents no way to authenticate its webhooks, so
 *   the 256-bit key in the URL is the only secret. The setup screen says so;
 *   a leaked URL is replaced with "Replace credentials".
 *
 * A request that fails is answered 401 and logged (at most once a minute per
 * provider and reason, so a flood cannot fill the log), without the body.
 * One event is stored per contribution and kind, unique per (org, provider,
 * eventKey), so a redelivered or replayed event is accepted with 200 and
 * stored once. Nothing here throws a 5xx except a database failure, which is
 * the case where the processor's retry is wanted.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { aadFor, decryptConfig, orgAadFor } from '@campaignsites/provisioning-core';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { platformDomain } from '@/lib/build-notifications';
import { startContributionSync } from '@/lib/contribution-sync';

export const WEBHOOK_PROVIDERS = ['actblue', 'anedot', 'winred'] as const;
export type WebhookProvider = (typeof WEBHOOK_PROVIDERS)[number];
export const isWebhookProvider = (p: string): p is WebhookProvider => (WEBHOOK_PROVIDERS as readonly string[]).includes(p);

export const BASIC_AUTH_USERNAME = 'campaignsites';
export const MAX_BODY_BYTES = 512 * 1024;
const KEY_PATTERN = /^[A-Za-z0-9_-]{40,60}$/;
const ACTBLUE_EVENTS = ['donation', 'refund', 'cancellation'] as const;

export type Target = { kind: 'website' | 'organization'; id: string };

export const hashSecret = (raw: string) => createHash('sha256').update(raw).digest('hex');
const newSecret = () => randomBytes(32).toString('base64url');

export function webhookUrl(provider: WebhookProvider, key: string, event?: string): string {
  return `https://${platformDomain()}/api/webhooks/${provider}/${key}${event ? `?event=${event}` : ''}`;
}

export interface IssuedWebhook {
  provider: WebhookProvider;
  url: string;
  /** ActBlue only: one URL per event kind, all with the same key. */
  urls?: Record<(typeof ACTBLUE_EVENTS)[number], string>;
  username?: string;
  password?: string;
}

/**
 * Issues (or replaces) the webhook credentials for an integration. The old URL
 * stops working at once. The raw key and password are returned here and
 * nowhere else.
 */
export async function issueWebhook(target: Target, provider: string): Promise<IssuedWebhook> {
  if (!isWebhookProvider(provider)) throw new Error(`No contribution webhook for ${provider}`);
  const key = newSecret();
  const password = provider === 'actblue' ? newSecret() : null;
  const data = { webhookKeyHash: hashSecret(key), webhookPasswordHash: password ? hashSecret(password) : null, webhookIssuedAt: new Date() };
  if (target.kind === 'website') await prisma.integration.update({ where: { id: target.id }, data });
  else await prisma.organizationIntegration.update({ where: { id: target.id }, data });

  if (provider === 'actblue') {
    return {
      provider,
      url: webhookUrl(provider, key),
      urls: { donation: webhookUrl(provider, key), refund: webhookUrl(provider, key, 'refund'), cancellation: webhookUrl(provider, key, 'cancellation') },
      username: BASIC_AUTH_USERNAME,
      password: password!,
    };
  }
  return { provider, url: webhookUrl(provider, key) };
}

// ─── Parsing ────────────────────────────────────────────────────────────────

export interface ContributionInput {
  eventKey: string;
  kind: 'donation' | 'refund' | 'cancellation' | 'void' | 'chargeback' | 'other';
  providerEvent: string | null;
  externalId: string;
  amountCents: number | null;
  donorEmail: string | null;
  donorFirstName: string | null;
  donorLastName: string | null;
  refcode: string | null;
  formName: string | null;
  recurring: boolean;
  occurredAt: Date | null;
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown, max = 200): string | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t ? t.slice(0, max) : null;
};
const date = (v: unknown): Date | null => {
  const s = str(v, 64);
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** "25", "25.5", "25.00" or 25.5 → cents, without floating point for strings. Null when it is not an amount. */
export function toCents(v: unknown): number | null {
  const s = typeof v === 'number' && Number.isFinite(v) ? v.toFixed(2) : typeof v === 'string' ? v.trim().replace(/^\$/, '').replace(/,/g, '') : null;
  const m = s ? /^(-?)(\d{1,9})(?:\.(\d{1,2}))?$/.exec(s) : null;
  if (!m) return null;
  const cents = Number(m[2]) * 100 + Number((m[3] ?? '0').padEnd(2, '0'));
  return m[1] ? -cents : cents;
}

const bodyHash = (raw: string) => hashSecret(raw).slice(0, 32);

export function parseActBlue(body: unknown, event: (typeof ACTBLUE_EVENTS)[number], raw: string): ContributionInput[] {
  const root = obj(body);
  const donor = obj(root.donor);
  const contribution = obj(root.contribution);
  const form = obj(root.form);
  const refcodes = obj(contribution.refcodes);
  const period = str(contribution.recurringPeriod);
  const recurring = contribution.isRecurring === true || (period !== null && period.toLowerCase() !== 'once');
  const common = {
    kind: event,
    providerEvent: event,
    donorEmail: str(donor.email, 320),
    donorFirstName: str(donor.firstname),
    donorLastName: str(donor.lastname),
    refcode: str(refcodes.refcode),
    formName: str(form.name) ?? str(contribution.contributionForm),
    recurring,
  };
  const items = Array.isArray(root.lineitems) ? root.lineitems.map(obj) : [];
  const parsed = items
    .map((li) => ({ li, id: str(li.lineitemId, 64) }))
    .filter((x): x is { li: Obj; id: string } => x.id !== null)
    .map(({ li, id }) => ({
      ...common,
      eventKey: `${event}:${id}`,
      externalId: id,
      amountCents: toCents(li.amount),
      occurredAt: date(li.paidAt) ?? date(contribution.createdAt),
    }));
  if (parsed.length) return parsed;
  // Authenticated, but not a shape we know: keep it rather than lose it.
  const id = bodyHash(raw);
  return [{ ...common, kind: 'other', eventKey: `other:${id}`, externalId: id, amountCents: null, occurredAt: date(contribution.createdAt) }];
}

const ANEDOT_KINDS: Array<[RegExp, ContributionInput['kind']]> = [
  [/^donation_completed$/, 'donation'],
  [/refund/, 'refund'],
  [/void/, 'void'],
  [/chargeback/, 'chargeback'],
  [/cancel/, 'cancellation'],
];

export function parseAnedot(body: unknown, raw: string): ContributionInput[] {
  const root = obj(body);
  const event = str(root.event, 100);
  const p = obj(root.payload);
  const donation = obj(p.donation);
  const kind = (event && ANEDOT_KINDS.find(([re]) => re.test(event))?.[1]) || 'other';
  const donationId = str(donation.id, 64) ?? str(p.donation_id, 64);
  const frequency = str(p.frequency) ?? str(donation.frequency);
  // Anedot sends no event id. A donation and each kind of change to it are
  // keyed by the donation; partial refunds can repeat, so each distinct body is its own.
  const externalId = donationId ?? bodyHash(raw);
  const eventKey = `${event ?? 'unknown'}:${externalId}${event === 'donation_partially_refunded' || !donationId ? `:${bodyHash(raw)}` : ''}`;
  return [
    {
      eventKey,
      kind: donationId ? kind : 'other',
      providerEvent: event,
      externalId,
      amountCents: toCents(p.event_amount) ?? toCents(p.amount_in_dollars) ?? toCents(donation.amount_in_dollars),
      donorEmail: str(p.email, 320),
      donorFirstName: str(p.first_name),
      donorLastName: str(p.last_name),
      refcode: str(p.source_code) ?? str(donation.source_code),
      formName: str(p.action_page_name) ?? str(p.action_page),
      recurring: p.recurring === true || donation.recurring === true || (frequency !== null && !/^(once|one[-_ ]?time)$/i.test(frequency)),
      occurredAt: date(p.date_iso8601) ?? date(p.created_at),
    },
  ];
}

/**
 * WinRed (PW-406): one charge per delivery, identified by `revv_uid`, with the
 * default keys of WinRed's webhook (campaigns are told to keep them). A refund
 * arrives as the charge with `amount_refunded` set, which only grows, so each
 * refunded total is its own event.
 */
export function parseWinRed(body: unknown, raw: string): ContributionInput[] {
  const outer = obj(body);
  const root = outer.revv_uid === undefined && outer.data && typeof outer.data === 'object' ? obj(outer.data) : outer;
  const uid = str(root.revv_uid, 64) ?? str(root.charge_uid, 64);
  const type = str(root.type, 64) ?? str(root.event, 64) ?? str(root.event_type, 64);
  const refunded = toCents(root.amount_refunded);
  const kind: ContributionInput['kind'] = !uid
    ? 'other'
    : (type && /refund/i.test(type)) || (refunded !== null && refunded > 0)
      ? 'refund'
      : type && /cancel/i.test(type)
        ? 'cancellation'
        : 'donation';
  const externalId = uid ?? bodyHash(raw);
  const frequency = str(root.recurring_frequency) ?? str(root.frequency) ?? str(root.recurring_interval);
  return [
    {
      eventKey: kind === 'refund' ? `refund:${externalId}:${refunded ?? bodyHash(raw)}` : uid ? `${kind}:${externalId}` : `other:${externalId}`,
      kind,
      providerEvent: type,
      externalId,
      amountCents: kind === 'refund' && refunded !== null ? refunded : toCents(root.amount),
      donorEmail: str(root.email, 320),
      donorFirstName: str(root.first_name),
      donorLastName: str(root.last_name),
      refcode: str(root.source_code) ?? str(root.sc),
      formName: str(root.page_name),
      recurring: root.recurring === true || root.is_recurring === true || (frequency !== null && !/^(once|one[-_ ]?time|none)$/i.test(frequency)),
      occurredAt: date(root.created_at),
    },
  ];
}

// ─── Receiving ──────────────────────────────────────────────────────────────

export interface Received {
  status: number;
  body: Record<string, unknown>;
}

const lastLogged = new Map<string, number>();
/** One log row per provider and reason a minute, per instance: enough to see an attack or a misconfiguration, not enough to fill the log. */
async function logRejection(provider: string, reason: string, now = Date.now()): Promise<void> {
  const k = `${provider}:${reason}`;
  if ((lastLogged.get(k) ?? 0) > now - 60_000) return;
  lastLogged.set(k, now);
  logger.warn(`Contribution webhook rejected: ${reason}`, 'webhooks', { provider });
  await prisma.serverLog
    .create({ data: { level: 'WARN', source: 'webhooks', message: `[webhooks] ${provider} request rejected: ${reason}`, metadata: { provider, reason } } })
    .catch(() => undefined);
}

const reject = async (provider: string, reason: string, status = 401): Promise<Received> => {
  await logRejection(provider, reason);
  return { status, body: { error: status === 401 ? 'Unauthorized' : 'Bad request' } };
};

function sameHex(a: string, b: string): boolean {
  const x = Buffer.from(a, 'utf8');
  const y = Buffer.from(b, 'utf8');
  return x.length === y.length && timingSafeEqual(x, y);
}

function basicAuth(header: string | null): { user: string; pass: string } | null {
  const m = header ? /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(header.trim()) : null;
  if (!m) return null;
  const decoded = Buffer.from(m[1], 'base64').toString('utf8');
  const i = decoded.indexOf(':');
  return i < 0 ? null : { user: decoded.slice(0, i), pass: decoded.slice(i + 1) };
}

type Hook = {
  target: Target;
  organizationId: string;
  websiteId: string | null;
  provider: string;
  isActive: boolean;
  config: unknown;
  passwordHash: string | null;
};

async function findHook(keyHash: string): Promise<Hook | null> {
  const site = await prisma.integration.findUnique({
    where: { webhookKeyHash: keyHash },
    select: { id: true, provider: true, isActive: true, config: true, webhookPasswordHash: true, websiteId: true, website: { select: { organizationId: true } } },
  });
  if (site) {
    return { target: { kind: 'website', id: site.id }, organizationId: site.website.organizationId, websiteId: site.websiteId, provider: site.provider, isActive: site.isActive, config: site.config, passwordHash: site.webhookPasswordHash };
  }
  const org = await prisma.organizationIntegration.findUnique({
    where: { webhookKeyHash: keyHash },
    select: { id: true, provider: true, isActive: true, config: true, webhookPasswordHash: true, organizationId: true },
  });
  if (!org) return null;
  return { target: { kind: 'organization', id: org.id }, organizationId: org.organizationId, websiteId: null, provider: org.provider, isActive: org.isActive, config: org.config, passwordHash: org.webhookPasswordHash };
}

function anedotSecret(hook: Hook): string | null {
  try {
    const aad = hook.target.kind === 'website' ? aadFor(hook.websiteId!, hook.provider) : orgAadFor(hook.organizationId, hook.provider);
    return decryptConfig(hook.config, aad).webhookSecret?.trim() || null;
  } catch {
    return null;
  }
}

export async function receiveWebhook(input: { provider: string; key: string; headers: Headers; rawBody: string; search: URLSearchParams }): Promise<Received> {
  const { provider, key, headers, rawBody, search } = input;
  if (!isWebhookProvider(provider)) return { status: 404, body: { error: 'Not found' } };
  if (Buffer.byteLength(rawBody, 'utf8') > MAX_BODY_BYTES) return reject(provider, 'body too large', 413);
  if (!KEY_PATTERN.test(key)) return reject(provider, 'malformed webhook key');

  const hook = await findHook(hashSecret(key));
  if (!hook || hook.provider !== provider) return reject(provider, 'unknown webhook key');
  if (!hook.isActive) return reject(provider, 'the integration is disabled');

  if (provider === 'actblue') {
    const auth = basicAuth(headers.get('authorization'));
    if (!auth) return reject(provider, 'no Basic Auth credentials');
    if (!hook.passwordHash || auth.user !== BASIC_AUTH_USERNAME || !sameHex(hashSecret(auth.pass), hook.passwordHash)) return reject(provider, 'wrong Basic Auth credentials');
  } else if (provider === 'anedot') {
    const secret = anedotSecret(hook);
    if (!secret) return reject(provider, 'no webhook signing secret saved for this integration');
    const given = (headers.get('x-request-signature') ?? '').trim().toLowerCase();
    if (!given) return reject(provider, 'no signature');
    const expected = createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
    if (!sameHex(given, expected)) return reject(provider, 'bad signature');
  }
  // WinRed: the key in the URL, checked above, is the only credential it supports.

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return reject(provider, 'body is not JSON', 400);
  }

  let events: ContributionInput[];
  if (provider === 'actblue') {
    const event = search.get('event') ?? 'donation';
    if (!(ACTBLUE_EVENTS as readonly string[]).includes(event)) return reject(provider, 'unknown event in the URL', 400);
    events = parseActBlue(body, event as (typeof ACTBLUE_EVENTS)[number], rawBody);
  } else if (provider === 'anedot') {
    events = parseAnedot(body, rawBody);
  } else {
    events = parseWinRed(body, rawBody);
  }

  const payload = body as Prisma.InputJsonValue;
  const created = await prisma.contributionEvent.createMany({
    data: events.map((e) => ({
      ...e,
      organizationId: hook.organizationId,
      websiteId: hook.websiteId,
      integrationId: hook.target.kind === 'website' ? hook.target.id : null,
      orgIntegrationId: hook.target.kind === 'organization' ? hook.target.id : null,
      provider,
      payload,
    })),
    skipDuplicates: true,
  });
  const seen = { webhookLastEventAt: new Date() };
  if (hook.target.kind === 'website') await prisma.integration.update({ where: { id: hook.target.id }, data: seen });
  else await prisma.organizationIntegration.update({ where: { id: hook.target.id }, data: seen });
  // PW-405: send them to the CRM now; the schedule catches a start that fails.
  if (created.count > 0) await startContributionSync(hook.organizationId);

  return { status: 200, body: { received: events.length, stored: created.count } };
}
