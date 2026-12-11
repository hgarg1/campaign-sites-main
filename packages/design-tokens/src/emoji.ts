/**
 * The brand's emoji: one vocabulary for the web portals and the mobile app.
 * Every area, section and action that has an emoji on the web has the same one
 * in the app, so the two read as one product. Taken from the web's own use
 * (the tenant navigation, page sections, the build panel); add to it here, not
 * in a screen.
 *
 * Emoji are decoration next to a word, never instead of one: screen readers
 * skip them (aria-hidden on the web; hidden from accessibility in the app).
 */

/** Each area of the campaign workspace, as the web's navigation shows it. */
export const AREA = {
  dashboard: '📊',
  websites: '🌐',
  hierarchy: '🌳',
  ownership: '🤝',
  governance: '⚖️',
  team: '👥',
  integrations: '🔌',
  contributions: '💵',
  analytics: '📈',
  usage: '💾',
  settings: '⚙️',
  mobileApp: '📱',
  notifications: '🔔',
  profile: '👤',
  organization: '🏢',
} as const;

/**
 * The platform-admin workspace: the web Admin Portal's mark and its
 * navigation's emoji for the same areas (AdminNavigation).
 */
export const ADMIN = {
  portal: '🛡️',
  dashboard: '📊',
  users: '👥',
  organizations: '🏢',
  websites: '🌐',
  builds: '⚙️',
  monitoring: '📈',
  security: '🔐',
  mobile: '📱',
} as const;

/**
 * Where something stands, as the build panel marks it. Text marks, not
 * pictures, so they take the status colour.
 */
export const STAGE = {
  waiting: '○',
  running: '◐',
  done: '✓',
  failed: '✗',
  cancelled: '⊘',
} as const;

/** What a button or a section does or holds. */
export const SIGN = {
  approve: '✓',
  reject: '✗',
  close: '✕',
  retry: '🔄',
  view: '👁️',
  remove: '🗑️',
  signOut: '🚪',
  invite: '✉️',
  passkey: '🔑',
  verify: '🔐',
  link: '🔗',
  publish: '🚀',
  build: '🛠️',
  web: '🖥️',
  vote: '🗳️',
  rules: '📜',
  history: '📋',
  incoming: '📥',
  roles: '🎭',
  money: '💰',
  receipt: '🧾',
  locked: '🔒',
  unlocked: '🔓',
  warning: '⚠️',
  blocked: '🚫',
  /** Suspend an account, as the web's user page marks it (MOB-31). */
  suspend: '⛔',
  tip: '💡',
  attention: '✋',
  offline: '📴',
  celebrate: '🎉',
  wave: '👋',
  sparkle: '✨',
  /** A page of a site (a site addition's target). */
  page: '📄',
  recovered: '✅',
  failedBig: '❌',
} as const;
