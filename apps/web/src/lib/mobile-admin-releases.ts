/**
 * MOB-34: App releases in the admin workspace: the mobile app's builds and
 * store submissions, read as the web's Mobile App Operations page reads them
 * (lib/mobile-history), shaped for the phone. Read only: releases are started
 * by hand with the EAS CLI (docs/MOBILE_APP_PLAN.md §7).
 */
import type { MobileBuild, MobileSubmission } from '@prisma/client';
import type { MobileAdminBuild, MobileAdminRelease, MobileAdminReleaseList, MobileAdminReleaseStatus, MobileAdminSubmission } from '@campaignsites/api-types';
import { prisma } from './database';
import { mobileHistory, pipelineConfigured, type HistoryQuery } from './mobile-history';

const STATUS = new Set(['finished', 'errored', 'canceled']);
const status = (s: string): MobileAdminReleaseStatus => (STATUS.has(s) ? (s as MobileAdminReleaseStatus) : 'other');
const platform = (p: string): 'ios' | 'android' => (p === 'ios' ? 'ios' : 'android');
const error = (code: string | null, message: string | null) => message ?? code ?? null;


export function buildView(b: MobileBuild): MobileAdminBuild {
  return {
    id: b.id,
    platform: platform(b.platform),
    status: status(b.status),
    profile: b.profile,
    distribution: b.distribution,
    appVersion: b.appVersion,
    buildNumber: b.buildNumber,
    runtimeVersion: b.runtimeVersion,
    channel: b.channel,
    commit: b.gitCommitHash ? b.gitCommitHash.slice(0, 7) : null,
    commitMessage: b.gitCommitMessage,
    detailsUrl: b.detailsUrl,
    error: b.status === 'errored' ? error(b.errorCode, b.errorMessage) : null,
    startedAt: b.expoCreatedAt.toISOString(),
    completedAt: b.completedAt?.toISOString() ?? null,
  };
}

/** A build's version in words: "1.4.0 (52)". */
const versionOf = (b: Pick<MobileBuild, 'appVersion' | 'buildNumber'> | null | undefined) =>
  b?.appVersion ? `${b.appVersion}${b.buildNumber ? ` (${b.buildNumber})` : ''}` : null;

export function submissionView(s: MobileSubmission, build?: Pick<MobileBuild, 'appVersion' | 'buildNumber'> | null): MobileAdminSubmission {
  return {
    id: s.id,
    platform: platform(s.platform),
    status: status(s.status),
    buildId: s.buildId,
    version: versionOf(build),
    detailsUrl: s.detailsUrl,
    logsUrl: s.logsUrl,
    error: s.status === 'errored' ? error(s.errorCode, s.errorMessage) : null,
    startedAt: s.expoCreatedAt.toISOString(),
    completedAt: s.completedAt?.toISOString() ?? null,
  };
}

/** The latest page: the app shows the newest 25 and leaves older ones to the web. */
export async function releaseList(q: Omit<HistoryQuery, 'after'>): Promise<MobileAdminReleaseList> {
  const page = await mobileHistory({ ...q, after: null });
  const base = { configured: pipelineConfigured(), more: page.next !== null };
  if (page.kind === 'builds') return { ...base, kind: 'builds', items: page.items.map(buildView) };
  // Each submission with its build's version, so the rows can be told apart.
  const ids = [...new Set(page.items.map((s) => s.buildId).filter((id): id is string => id !== null))];
  const builds = ids.length ? await prisma.mobileBuild.findMany({ where: { id: { in: ids } }, select: { id: true, appVersion: true, buildNumber: true } }) : [];
  const byId = new Map(builds.map((b) => [b.id, b]));
  return { ...base, kind: 'submissions', items: page.items.map((s) => submissionView(s, s.buildId ? byId.get(s.buildId) : null)) };
}

/** One build with the submissions that sent it to a store, or one submission with its build. */
export async function releaseDetail(kind: 'builds' | 'submissions', id: string): Promise<MobileAdminRelease | null> {
  if (kind === 'builds') {
    const build = await prisma.mobileBuild.findUnique({ where: { id } });
    if (!build) return null;
    const submissions = await prisma.mobileSubmission.findMany({ where: { buildId: id }, orderBy: [{ expoCreatedAt: 'desc' }, { id: 'desc' }], take: 10 });
    return { kind, build: buildView(build), submissions: submissions.map((s) => submissionView(s, build)) };
  }
  const submission = await prisma.mobileSubmission.findUnique({ where: { id } });
  if (!submission) return null;
  const build = submission.buildId ? await prisma.mobileBuild.findUnique({ where: { id: submission.buildId } }) : null;
  return { kind, submission: submissionView(submission, build), build: build ? buildView(build) : null };
}
