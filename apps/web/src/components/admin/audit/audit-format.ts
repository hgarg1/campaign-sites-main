/**
 * How audit entries read on the audit trail page: actions in words, an emoji
 * for the kind of thing that happened, where the resource lives in the portal,
 * and the `changes` JSON as rows a person can scan.
 */

export const VIEW_PREFIX = 'VIEW_';
export const isView = (action: string) => action.startsWith(VIEW_PREFIX);

const ACRONYMS = new Set(['api', 'csv', 'dns', 'id', 'ip', 'mfa', 'rbac', 'seo', 'sms', 'smtp', 'ssl', 'url']);

/** WEBSITE_MARKED_TEST_SITE → "Website marked test site". */
export function humanizeAction(action: string): string {
  const words = action
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .split(/[_\s.:-]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());
  if (words.length === 0) return action;
  const out = words.map((w) => (ACRONYMS.has(w) ? w.toUpperCase() : w));
  out[0] = out[0].charAt(0).toUpperCase() + out[0].slice(1);
  return out.join(' ');
}

/** "SystemSettings" → "System settings". */
export function humanizeType(type: string): string {
  return humanizeAction(type);
}

const VERB_EMOJI: Array<[RegExp, string]> = [
  [/^VIEW_/, '👀'],
  [/DELET|REMOV|PURG/, '🗑️'],
  [/REVOK|SUSPEND|BLOCK|DISABL|DENY|REJECT/, '⛔'],
  [/RESTOR|REACTIVAT|UNSUSPEND|ENABL|APPROV/, '♻️'],
  [/PASSWORD|PASSKEY|MFA|SECURITY|LOGIN|SESSION/, '🔐'],
  [/EXPORT|DOWNLOAD/, '📤'],
  [/IMPORT|UPLOAD/, '📥'],
  [/CREAT|ADD|INVIT|PROVISION/, '✨'],
  [/PUBLISH|DEPLOY|LAUNCH/, '🚀'],
  [/ROLLBACK|ROLL_BACK|REVERT/, '⏪'],
  [/EMAIL|NOTIF|SEND/, '✉️'],
  [/ROLE|PERMISSION|CLAIM/, '🛡️'],
  [/UPDAT|CHANG|EDIT|SET|MARK|RENAM|MOV/, '✏️'],
];

const TYPE_EMOJI: Record<string, string> = {
  Website: '🌐',
  User: '👤',
  Organization: '🏛️',
  Monitoring: '📈',
  Analytics: '📊',
  SystemSettings: '⚙️',
  AuditLog: '🧾',
  EmailTemplate: '✉️',
  Role: '🛡️',
};

export function actionEmoji(action: string, resourceType: string): string {
  for (const [re, emoji] of VERB_EMOJI) if (re.test(action)) return emoji;
  return TYPE_EMOJI[resourceType] ?? '📝';
}

export function typeEmoji(resourceType: string): string {
  return TYPE_EMOJI[resourceType] ?? '📦';
}

/** Where the resource is in the admin portal, when it has a page there. */
export function resourceHref(resourceType: string, resourceId: string): string | null {
  if (!resourceId || resourceId === 'system' || resourceId === 'all') return null;
  const id = encodeURIComponent(resourceId);
  switch (resourceType) {
    case 'Website':
      return `/admin/portal/websites/${id}`;
    case 'User':
      return `/admin/portal/users/${id}`;
    case 'Organization':
      return `/admin/portal/organizations/${id}`;
    case 'SystemSettings':
      return '/admin/portal/settings?tab=security';
    default:
      return null;
  }
}

export function performerLabel(entry: { performedBy: string; performer: { name: string | null; email: string } | null }): string {
  if (entry.performer) return entry.performer.name || entry.performer.email;
  return entry.performedBy === 'system' ? 'System' : entry.performedBy;
}

export function initials(label: string): string {
  const parts = label.replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '?') + (parts[1]?.[0] ?? '')).toUpperCase();
}

const AVATAR_TONES = ['bg-sky-100 text-sky-800', 'bg-violet-100 text-violet-800', 'bg-emerald-100 text-emerald-800', 'bg-amber-100 text-amber-800', 'bg-rose-100 text-rose-800', 'bg-teal-100 text-teal-800'];
/** A steady colour per person, from their id. */
export function avatarTone(id: string): string {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return AVATAR_TONES[h % AVATAR_TONES.length];
}

const rtf = typeof Intl !== 'undefined' ? new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }) : null;
export function relativeTime(iso: string, now = Date.now()): string {
  const diff = new Date(iso).getTime() - now;
  const abs = Math.abs(diff);
  const units: Array<[Intl.RelativeTimeFormatUnit, number]> = [
    ['year', 365 * 86_400_000],
    ['month', 30 * 86_400_000],
    ['week', 7 * 86_400_000],
    ['day', 86_400_000],
    ['hour', 3_600_000],
    ['minute', 60_000],
  ];
  if (abs < 45_000) return 'just now';
  for (const [unit, ms] of units) {
    if (abs >= ms || unit === 'minute') return rtf ? rtf.format(Math.round(diff / ms), unit) : new Date(iso).toLocaleString();
  }
  return new Date(iso).toLocaleString();
}

export function fullTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short' });
}

/** "Today", "Yesterday", or the date: the heading of a day's group in the timeline. */
export function dayHeading(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(now) - start(d)) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', ...(d.getFullYear() !== now.getFullYear() && { year: 'numeric' }) });
}

export type ChangeRow =
  | { kind: 'diff'; field: string; from: unknown; to: unknown }
  | { kind: 'value'; field: string; value: unknown };

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isDiff = (v: unknown): v is { from: unknown; to: unknown } => isRecord(v) && 'from' in v && 'to' in v;

/**
 * The `changes` JSON as rows: `{ field: { from, to } }` become before→after
 * rows; `{ before: {...}, after: {...} }` is compared field by field; anything
 * else is listed as field and value.
 */
export function changeRows(changes: unknown): ChangeRow[] {
  if (!isRecord(changes)) return changes === null || changes === undefined ? [] : [{ kind: 'value', field: 'value', value: changes }];
  const { before, after } = changes;
  if (isRecord(before) && isRecord(after)) {
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
    const rows: ChangeRow[] = keys
      .filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]))
      .map((k) => ({ kind: 'diff', field: k, from: before[k], to: after[k] }));
    const rest = Object.entries(changes).filter(([k]) => k !== 'before' && k !== 'after');
    return [...rows, ...rest.map(([field, value]) => ({ kind: 'value' as const, field, value }))];
  }
  return Object.entries(changes).map(([field, value]) => (isDiff(value) ? { kind: 'diff', field, from: value.from, to: value.to } : { kind: 'value', field, value }));
}

/** "password.minLength" → "Password › min length". */
export function fieldLabel(field: string): string {
  return field
    .split('.')
    .map((p) => humanizeAction(p))
    .join(' › ');
}

export function showValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return value.toLocaleString();
  return JSON.stringify(value);
}
