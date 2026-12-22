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
  /** Archive a website: its campaign has ended (MOB-33). */
  archive: '🗄️',
  tip: '💡',
  attention: '✋',
  offline: '📴',
  /** What is shown updates on its own, as the web's live indicator says (PUSH-9). */
  live: '🟢',
  celebrate: '🎉',
  wave: '👋',
  sparkle: '✨',
  /** A page of a site (a site addition's target). */
  page: '📄',
  recovered: '✅',
  failedBig: '❌',
} as const;

/**
 * Each kind of notification, as the app's Activity and the web's tenant bell
 * show it (ADD-20); anything else gets the bell (`noticeEmoji`).
 */
export const NOTICE: Readonly<Record<string, string>> = {
  WEBSITE_BUILD_FAILED: SIGN.build,
  WEBSITE_APPROVAL_REQUESTED: SIGN.attention,
  WEBSITE_PUBLISHED: SIGN.publish,
  WEBSITE_DOMAIN_LIVE: SIGN.link,
  WEBSITE_DOMAIN_PROBLEM: SIGN.warning,
  SITE_PROBLEM: SIGN.warning,
  SITE_RECOVERED: SIGN.recovered,
  DONATE_LINK_BROKEN: SIGN.warning,
  DONATE_LINK_RECOVERED: SIGN.recovered,
  GOVERNANCE_VOTE_REQUESTED: SIGN.vote,
  GOVERNANCE_PROPOSAL_APPROVED: SIGN.recovered,
  GOVERNANCE_PROPOSAL_REJECTED: SIGN.failedBig,
  GOVERNANCE_PROPOSAL_EXPIRED: STAGE.cancelled,
  ORG_MEMBER_ADDED: AREA.team,
  ORG_MEMBER_REMOVED: SIGN.signOut,
  ORG_ROLE_CHANGED: SIGN.roles,
  CONTRIBUTION_SYNC_FAILED: AREA.contributions,
  ADDITION_APPROVAL_REQUESTED: SIGN.attention,
  ADDITION_PREVIEW_READY: SIGN.view,
  ADDITION_UPDATED: SIGN.history,
  ADDITION_LIVE: SIGN.sparkle,
};

export function noticeEmoji(type: string): string {
  return NOTICE[type] ?? AREA.notifications;
}
