/** How a build or store submission is said in the admin workspace's App releases (MOB-34). */
import type { MobileAdminBuild, MobileAdminReleaseStatus, MobileAdminSubmission } from '@campaignsites/api-types';
import { PLATFORM } from '@/components/AdminStatus';
import { ago, agoSpoken } from '@/lib/open-target';

const PROFILE: Record<string, string> = { production: 'Production', preview: 'Preview (testing)', development: 'Development' };
const profileWord = (p: string) => PROFILE[p] ?? p.charAt(0).toUpperCase() + p.slice(1);

/** A build in a line: "iOS 1.4.0 (52), Production". */
export function buildTitle(b: MobileAdminBuild): string {
  const version = b.appVersion ? ` ${b.appVersion}${b.buildNumber ? ` (${b.buildNumber})` : ''}` : '';
  return `${PLATFORM[b.platform]}${version}${b.profile ? `, ${profileWord(b.profile)}` : ''}`;
}

/** Where a submission sends a build: App Store Connect, or Google Play's internal testing as a draft (eas.json submit). */
const STORE = { ios: 'App Store Connect', android: 'Google Play (internal testing)' } as const;

/** A submission in a line: "iOS 1.4.0 (52) to App Store Connect". */
export function submissionTitle(s: MobileAdminSubmission): string {
  return `${PLATFORM[s.platform]}${s.version ? ` ${s.version}` : ''} to ${STORE[s.platform]}`;
}

/** How a build was distributed, in words. */
export function distributionWord(b: MobileAdminBuild): string | null {
  if (!b.distribution) return null;
  if (b.distribution === 'internal') return 'Internal: installs from Expo, not a store';
  if (b.distribution === 'store') return b.platform === 'ios' ? 'App Store' : 'Google Play';
  if (b.distribution === 'simulator') return 'Simulator only';
  return b.distribution;
}

export const STATUS_WORD: Record<MobileAdminReleaseStatus, string> = { finished: 'Finished', errored: 'Failed', canceled: 'Cancelled', other: 'In progress' };

/** When it started: the row's time is its start, not its end. */
export const started = (iso: string) => `started ${ago(iso).toLowerCase()}`;

/** What a screen reader says for a row. */
export function buildRowLabel(b: MobileAdminBuild): string {
  return `${buildTitle(b)}. ${STATUS_WORD[b.status]}, started ${agoSpoken(b.startedAt)}.`;
}
export function submissionRowLabel(s: MobileAdminSubmission): string {
  return `${submissionTitle(s)}. ${STATUS_WORD[s.status]}, started ${agoSpoken(s.startedAt)}.`;
}
