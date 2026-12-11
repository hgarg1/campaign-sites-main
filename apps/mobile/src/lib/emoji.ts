/**
 * Where the app puts the brand's emoji (@campaignsites/design-tokens emoji.ts):
 * the tabs, the pushed screens' titles, and each kind of notification. The
 * areas use the web navigation's emoji, so a person moving between the two
 * sees the same marks for the same places.
 */
import { ADMIN, AREA, SIGN, STAGE } from '@campaignsites/design-tokens';

/** The tab bar: Home is the web's Dashboard, Sites its Websites, Votes its Governance. */
export const TAB_EMOJI = {
  index: AREA.dashboard,
  sites: AREA.websites,
  votes: AREA.governance,
  activity: AREA.notifications,
  more: '☰',
} as const;

/** The platform-admin workspace's tabs (MOB-29): the web Admin Portal's emoji for the same areas. */
export const ADMIN_TAB_EMOJI = {
  index: ADMIN.dashboard,
  alerts: ADMIN.monitoring,
  users: ADMIN.users,
  more: '☰',
} as const;

/** Each kind of admin alert (MOB-30): the mark its campaign notification has. */
export const ADMIN_ALERT_EMOJI = {
  site: SIGN.warning,
  donate_link: SIGN.warning,
  contribution_sync: AREA.contributions,
  build: SIGN.build,
} as const;

/** The screens pushed above the tabs, by route name: the emoji beside their header title. */
export const SCREEN_EMOJI = {
  'proposal/[id]': SIGN.vote,
  'site/[id]': AREA.websites,
  contributions: AREA.contributions,
  team: AREA.team,
  'settings/notifications': AREA.notifications,
} as const;

/** Each kind of notification in Activity; anything else gets the bell. */
const NOTIFICATION_EMOJI: Record<string, string> = {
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

export function notificationEmoji(type: string): string {
  return NOTIFICATION_EMOJI[type] ?? AREA.notifications;
}

/** The notification settings' groups, by title. */
export const GROUP_EMOJI: Record<string, string> = {
  Sites: AREA.websites,
  Votes: AREA.governance,
  'Team and contributions': AREA.team,
  'Site additions': SIGN.sparkle,
};
