/**
 * Where the app puts the brand's emoji (@campaignsites/design-tokens emoji.ts):
 * the tabs, the pushed screens' titles, and each kind of notification. The
 * areas use the web navigation's emoji, so a person moving between the two
 * sees the same marks for the same places.
 */
import { ADMIN, AREA, SIGN, noticeEmoji } from '@campaignsites/design-tokens';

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
  organizations: ADMIN.organizations,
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

/** Each kind of notification in Activity: the same marks as the web's tenant bell (design-tokens NOTICE). */
export function notificationEmoji(type: string): string {
  return noticeEmoji(type);
}

/** The notification settings' groups, by title. */
export const GROUP_EMOJI: Record<string, string> = {
  Sites: AREA.websites,
  Votes: AREA.governance,
  'Team and contributions': AREA.team,
  'Site additions': SIGN.sparkle,
};
