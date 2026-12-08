/**
 * "This device has used a passkey for this email": the sign-in page's hint.
 *
 * When a passkey signs in, or is registered, the device gets a long-lived,
 * httpOnly, signed cookie. It holds a keyed hash of the account's email (never
 * the email) and a hash of the device's coarse traits: browser family and
 * platform. The sign-in page asks the hint endpoint about the email being
 * typed, and the answer is yes only when that cookie is present, its signature
 * holds, the traits match this request, and the account still has a passkey.
 *
 * So the hint cannot be used to find out whether an email has an account or a
 * passkey: a browser that has not used a passkey for that email always gets
 * no. Nothing is collected beyond what every request already sends: no canvas,
 * font or hardware probing.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export const PASSKEY_DEVICE_COOKIE = 'cs_passkey_device';
/** Half a year: a device that has not used its passkey since stops being reminded. */
export const PASSKEY_DEVICE_MAX_AGE = 60 * 60 * 24 * 180;
/** Accounts remembered per device (a shared computer, a person with two accounts). */
const MAX_ACCOUNTS = 5;

interface Payload {
  /** Keyed hashes of the emails that have used a passkey here. */
  e: string[];
  /** Hash of the device's traits when the cookie was set. */
  t: string;
  /** Issued at, in seconds. */
  iat: number;
}

function secret(): string {
  return process.env.AUTH_SESSION_SECRET ?? 'dev-session-secret';
}

const mac = (purpose: string, value: string) =>
  createHmac('sha256', secret()).update(`${purpose}:${value}`).digest('base64url');

/** The keyed hash an email is remembered by. */
export function emailKey(email: string): string {
  return mac('passkey-device-email', email.trim().toLowerCase()).slice(0, 22);
}

/**
 * The device's coarse traits: platform and browser family, from the client hint
 * when the browser sends one, else the user agent. Versions are left out, so a
 * browser update does not forget the device.
 */
export function deviceTraits(headers: { get(name: string): string | null }): string {
  const ua = headers.get('user-agent') ?? '';
  const hinted = (headers.get('sec-ch-ua-platform') ?? '').replace(/"/g, '').trim();
  const platform =
    hinted ||
    (/iPhone|iPad|iPod/.test(ua) ? 'iOS'
      : /Android/.test(ua) ? 'Android'
      : /CrOS/.test(ua) ? 'Chrome OS'
      : /Mac OS X|Macintosh/.test(ua) ? 'macOS'
      : /Windows/.test(ua) ? 'Windows'
      : /Linux/.test(ua) ? 'Linux'
      : 'other');
  const browser = /Edg\//.test(ua) ? 'Edge'
    : /OPR\//.test(ua) ? 'Opera'
    : /Firefox\//.test(ua) ? 'Firefox'
    : /Chrome\/|CriOS\//.test(ua) ? 'Chrome'
    : /Safari\//.test(ua) ? 'Safari'
    : 'other';
  return mac('passkey-device-traits', `${platform}|${browser}`).slice(0, 22);
}

function encode(p: Payload): string {
  const body = Buffer.from(JSON.stringify(p)).toString('base64url');
  return `${body}.${mac('passkey-device-cookie', body)}`;
}

function decode(token: string | undefined | null): Payload | null {
  if (!token) return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expected = mac('passkey-device-cookie', body);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Payload;
    if (!Array.isArray(p.e) || typeof p.t !== 'string' || typeof p.iat !== 'number') return null;
    if (Math.floor(Date.now() / 1000) - p.iat > PASSKEY_DEVICE_MAX_AGE) return null;
    return p;
  } catch {
    return null;
  }
}

/**
 * The cookie value to set after a passkey was used or registered here: the
 * email joins any already remembered on this device (most recent first), and
 * the traits and the clock are renewed.
 */
export function rememberPasskeyDevice(
  current: string | undefined | null,
  email: string,
  headers: { get(name: string): string | null },
): string {
  const key = emailKey(email);
  const traits = deviceTraits(headers);
  const prior = decode(current);
  // Remembered emails survive only while the device is the same kind of device.
  const kept = prior && prior.t === traits ? prior.e.filter((k) => k !== key) : [];
  return encode({ e: [key, ...kept].slice(0, MAX_ACCOUNTS), t: traits, iat: Math.floor(Date.now() / 1000) });
}

/** Whether this device's cookie says it has used a passkey for this email. */
export function deviceKnowsPasskey(
  token: string | undefined | null,
  email: string,
  headers: { get(name: string): string | null },
): boolean {
  const p = decode(token);
  if (!p || p.t !== deviceTraits(headers)) return false;
  return p.e.includes(emailKey(email));
}

export const passkeyDeviceCookieOptions = {
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: process.env.NODE_ENV === 'production',
  path: '/',
  maxAge: PASSKEY_DEVICE_MAX_AGE,
};
