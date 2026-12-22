/**
 * Request and response shapes the mobile app and the web API share
 * (docs/MOBILE_APP_PLAN.md §4). Types only, no runtime code: the web routes
 * build their responses with these types (`satisfies` or a declared return
 * type), and the app reads them, so a change on either side fails the other's
 * typecheck instead of drifting silently.
 *
 * The package's only runtime code is live updates' (PUSH-9), each its own
 * entry so this one stays types only: `@campaignsites/api-types/live-topics`
 * (the topic names) and `@campaignsites/api-types/live-timing` (cadences).
 */

export type MobilePlatform = 'ios' | 'android';
export type SignInMethod = 'password' | 'passkey';

/** The `device` part of a mobile sign-in body. */
export type MobileDeviceInput = {
  platform: MobilePlatform;
  /** The phone's own name, as the person set it. */
  name?: string;
  appVersion?: string;
  /** The device this phone signed in as before, so that one is signed out. */
  previousDeviceId?: string;
};

export type SignedInUser = { id: string; name: string | null; email: string; role: string };

/** POST /api/mobile/auth/login and /api/mobile/auth/passkey, on success. */
export type MobileSession = {
  /** Sent as `Authorization: Bearer`; kept in the phone's secure storage. */
  token: string;
  expiresAt: string;
  device: { id: string; platform: string; name: string | null };
  user: SignedInUser;
  signedInWith: SignInMethod;
  /**
   * A temporary password, or one past the expiry an admin set. The mobile login
   * refuses those (password_change_required) instead of issuing a session, so
   * this is false on any session the app receives.
   */
  requiresPasswordChange: boolean;
  passwordExpired: boolean;
};

/** POST /api/mobile/auth/login, body. */
export type MobilePasswordSignIn = { email: string; password: string; device: MobileDeviceInput };

/** Error codes the sign-in routes answer with, besides a message. */
export type SignInErrorCode = 'throttled' | 'passkey_required' | 'passkey_setup_required' | 'password_change_required' | 'device_required';

export type ApiError = { error: string; code?: string };

/** GET /api/mobile/auth/passkey. `options` are WebAuthn request options (JSON form). */
export type PasskeyChallenge = {
  options: {
    challenge: string;
    rpId?: string;
    timeout?: number;
    userVerification?: 'required' | 'preferred' | 'discouraged';
    allowCredentials?: { id: string; type: 'public-key'; transports?: string[] }[];
  };
  challengeToken: string;
};

/** GET /api/mobile/passkey/register (MOB-15): whether adding a passkey needs the password (signed in over 10 minutes ago). */
export type PasskeyRegistrationCheck = { needsPassword: boolean };

/**
 * POST /api/mobile/passkey/register `{ step: 'options', password? }` (MOB-15):
 * WebAuthn creation options (JSON form, passed to the phone as they are) and
 * the token to send back with `{ step: 'verify', registrationToken, response }`.
 */
export type PasskeyRegistration = {
  options: {
    challenge: string;
    rp: { id: string; name: string };
    user: { id: string; name: string; displayName: string };
    pubKeyCredParams: { type: 'public-key'; alg: number }[];
    timeout?: number;
    excludeCredentials?: { id: string; type: 'public-key'; transports?: string[] }[];
    authenticatorSelection?: { residentKey?: 'discouraged' | 'preferred' | 'required'; userVerification?: 'discouraged' | 'preferred' | 'required' };
    attestation?: 'none' | 'indirect' | 'direct' | 'enterprise';
  };
  registrationToken: string;
};

/** One window's contributions (MOB-17). Amounts in cents, US dollars. */
export type MobileContributionTotal = {
  raisedCents: number;
  /** Donations. */
  count: number;
  /** Of those, recurring ones. */
  recurring: number;
  /** Refunds, voids and chargebacks, as a positive amount. */
  refundedCents: number;
  refunds: number;
};

/** A contribution, as little as the phone needs: never the donor's email, address or refcode. */
export type MobileContribution = {
  id: string;
  kind: 'donation' | 'refund';
  amountCents: number | null;
  /** First name and last initial, "Maria G."; null when the provider sent none. */
  donor: string | null;
  recurring: boolean;
  at: string;
  /** The site it came through, or the provider. */
  via: string;
};

/** GET /api/tenant/{orgId}/mobile/contributions (MOB-17): owners and admins. */
export type MobileContributions = {
  /** Rolling: the last 24 hours, 7 days and 30 days. */
  totals: { day: MobileContributionTotal; week: MobileContributionTotal; month: MobileContributionTotal };
  /** The newest 25 donations and refunds. */
  recent: MobileContribution[];
  /** Contributions that didn't reach the campaign's CRM; fixed on the web. */
  notSynced: number;
  asOf: string;
};

export type MemberRole = 'OWNER' | 'ADMIN' | 'MEMBER';

/** GET /api/tenant/{orgId}/members → { data: TeamMember[] }: any member may read it. */
export type TeamMember = {
  id: string;
  userId: string;
  role: MemberRole;
  user: { id: string; name: string | null; email: string };
};

/** GET /api/tenant/{orgId}/invites → { data: TeamInvite[] }: owners and admins. The link's token never leaves the server. */
export type TeamInvite = {
  id: string;
  email: string;
  role: MemberRole;
  status: 'PENDING' | 'ACCEPTED' | 'REVOKED' | 'EXPIRED';
  createdAt: string;
  expiresAt: string;
};

/**
 * POST /api/tenant/{orgId}/invites { email, role }. `added`: they already had
 * an account and are on the team now. Otherwise the link was emailed, or, if
 * the email failed, `link` is given this once to share another way.
 */
export type InviteResult = TeamInvite & { added: boolean; emailed: boolean; link: string | null };

/** GET and PATCH /api/notifications/settings: the person's notification preferences. */
export type NotificationSettings = {
  /** Off: notifications arrive already read. */
  inApp: boolean;
  /** Off: nothing is pushed to their phones. */
  push: boolean;
  /** Types neither recorded nor pushed. */
  disabledTypes: string[];
};

/** POST /api/mobile/auth/passkey, body. `response` is the passkey's WebAuthn answer (JSON form). */
export type MobilePasskeySignIn = { challengeToken: string; response: unknown; device: MobileDeviceInput };

export type OrganizationSummary = { id: string; name: string; slug: string };

/** GET /api/auth/me. */
export type Me = {
  id: string;
  email: string;
  name: string | null;
  role: string;
  requirePasskey: boolean;
  passwordChangedAt: string | Date | null;
  lastLoginAt: string | Date | null;
  signedInWith: SignInMethod | null;
  organizations: OrganizationSummary[];
};

export type WebsiteStatus = 'DRAFT' | 'BUILDING' | 'AUDITING' | 'DEPLOYING' | 'PUBLISHED' | 'FAILED';

/** A campaign site as the app lists it: no site content, only what triage needs. */
export type MobileSite = {
  id: string;
  name: string;
  /** The build pipeline's status. A live site can be rebuilding, or have failed a rebuild, and stay live. */
  status: WebsiteStatus;
  /** Whether visitors see the site now. */
  live: boolean;
  /**
   * MOB-37: what its address shows when it isn't live: its maintenance page,
   * nothing while suspended, or that the campaign has ended (archived). A site
   * never published is `normal` and not live.
   */
  mode: 'normal' | 'maintenance' | 'suspended' | 'archived';
  /** Whether it has been published (a live version), whatever its mode shows now. */
  published: boolean;
  /** The address visitors use: the primary custom domain, else the platform subdomain. */
  url: string;
  updatedAt: string;
  /** The last build's failure, when the site's status is FAILED. */
  lastFailure: { at: string; message: string } | null;
  /**
   * A version waiting on this person (MOB-14): an approval they may decide, or a
   * verified version newer than the live one that they may publish.
   */
  waiting: 'approval' | 'publish' | null;
};

/** GET /api/tenant/[orgId]/mobile/overview: one call for a campaign workspace's Home and Sites. */
export type MobileOverview = {
  organization: { id: string; name: string; role: string | null };
  /** The campaign's colour (party default, then its own branding), before the app's contrast rule. */
  theme: { primaryColor: string; logoUrl: string | null };
  /** Null when the person's role cannot see the campaign's sites. */
  sites: MobileSite[] | null;
  votes: {
    /** Proposals on organizations this one owns, waiting for its vote. */
    pending: number;
    /** Whether this person can cast this organization's vote (an admin or owner). */
    canVote: boolean;
  };
};

export type ReleaseStatus = 'READY' | 'LIVE' | 'SUPERSEDED' | 'REJECTED';

/** A built version of a site (GET …/websites/{id}/releases). Only the fields the app reads are named. */
export type SiteRelease = {
  id: string;
  status: ReleaseStatus;
  createdAt: string;
  publishedAt: string | null;
  /** Why it may not go live, when its verification failed. */
  failedChecks: string[] | null;
  /** The approval request, when publishing it needs one. */
  approval: { status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'CANCELLED'; requestedAt: string; expiresAt: string; note: string | null } | null;
  /** ADD-4: a build run, the editor's draft, or a site addition. */
  origin?: 'RUN' | 'EDITOR' | 'ADDITION';
  /** ADD-16: for a site addition's release, the request it is the preview of. */
  addition?: MobileAddition | null;
};

export type AdditionStatus =
  | 'DRAFT'
  | 'FITTING'
  | 'FIT_FAILED'
  | 'NEEDS_COMPONENT'
  | 'COMPONENT_BUILDING'
  | 'PREVIEW_READY'
  | 'AWAITING_SIGNOFF'
  | 'AWAITING_APPROVAL'
  | 'APPROVED'
  | 'LIVE'
  | 'DECLINED'
  | 'REJECTED'
  | 'EXPIRED'
  | 'WITHDRAWN'
  | 'STALE';

/**
 * ADD-16: a site addition, as the app sees it on its release. Its prompt, text
 * and photos stay on the web's request page.
 */
export type MobileAddition = {
  id: string;
  /** The requester's short name for it. */
  title: string;
  status: AdditionStatus;
  /** Who asked for it, by name. */
  requestedBy: string | null;
  /** Whether this person asked for it. */
  mine: boolean;
  /** ADD-23: this person asked for it and it can still be stopped (the withdraw route decides). */
  canWithdraw?: boolean;
  /** Whether this person may approve or reject it now (A2: not their own, unless they are the only approver). */
  canDecide: boolean;
  /** Made on a live site that has changed since: a fresh preview is prepared, and this one can't be decided on. */
  stale: boolean;
  /** For approvers: the review asked for a human look at its wording. Null for others. */
  flagged: boolean | null;
  /** For an approved one waiting for someone to publish it: when it lapses. */
  lapsesAt: string | null;
  /** ADD-23: the page it is on, by its address ('' is the home page). Optional for an older server. */
  pageSlug?: string;
  /** ADD-23: set when it asks for a new page of its own: that page's title. */
  newPageTitle?: string | null;
};

/** GET /api/tenant/{orgId}/websites/{id}/releases: newest first, at most 50. */
export type SiteReleases = {
  liveReleaseId: string | null;
  /** Whether the caller may decide on an approval request. */
  canApprove: boolean;
  /** Whether the caller may put a release live (MOB-14). */
  canPublish: boolean;
  releases: SiteRelease[];
};

/** POST …/releases/{id}/preview: a signed link that works until expiresAt. */
export type PreviewLink = { url: string; expiresAt: string };

/**
 * A governance proposal as the governance routes return it (JSON of the row
 * with its child and initiator organizations and votes). Only the fields the
 * app reads are named.
 */
export type ProposalSummary = {
  id: string;
  actionType: string;
  status: string;
  createdAt: string;
  expiresAt: string;
  childOrg: { id: string; name: string };
  initiatorOrg: { id: string; name: string };
  votes: { id: string; voterOrgId: string; decision: 'APPROVE' | 'REJECT'; comment: string | null; votedAt: string }[];
};

/** GET /api/tenant/[orgId]/governance/[proposalId]: the proposal and how far it is from resolving. */
export type ProposalDetail = ProposalSummary & {
  progress: {
    ruleSummary: string;
    approvalPercent: number;
    rejectionPercent: number;
    thresholdPercent: number;
    stillReachable: boolean;
    votedCount: number;
    totalCount: number;
    outstandingOrgNames: string[];
  };
};

/** POST /api/tenant/[orgId]/governance/[proposalId]?action=vote, body. */
export type CastVote = { decision: 'APPROVE' | 'REJECT'; comment?: string };

/** One of the person's notifications (GET /api/notifications). */
export type ActivityItem = {
  id: string;
  type: string;
  title: string;
  body: string;
  /** What it is about: proposalId, websiteId, runId … (by type). */
  data: Record<string, unknown> | null;
  orgId: string | null;
  readAt: string | null;
  createdAt: string;
};

/** GET /api/notifications?page=&limit= */
export type ActivityPage = { data: ActivityItem[]; total: number; unreadCount: number; page: number; limit: number };

/** PUT /api/mobile/push-token: this phone's Expo push token, or null to stop. */
export type PushTokenRequest = { token: string | null };

/**
 * MOB-27: the platform-admin workspace (docs/MOBILE_APP_PLAN.md §15). Whether
 * this account may open it on this session: `passkey_required` when it may,
 * but signed in with a password.
 */
export type MobileAdminAccess = 'granted' | 'passkey_required' | 'none';

/** What an admin may do in the app, each from the same claim the web checks. */
export type MobileAdminCapability =
  | 'alerts'
  | 'builds'
  | 'users'
  | 'suspendUsers'
  | 'reinstateUsers'
  | 'signOutDevices'
  | 'organizations'
  | 'suspendOrganizations'
  | 'reactivateOrganizations'
  | 'websites'
  | 'rebuildWebsites'
  | 'archiveWebsites'
  | 'previewWebsites'
  | 'releases';

/** GET /api/mobile/admin/me. `can` is empty unless access is granted. */
export type MobileAdminMe = { access: MobileAdminAccess; can: MobileAdminCapability[] };

/** The codes a /api/mobile/admin route refuses with (403, never 401, which signs the app out). */
export type MobileAdminErrorCode = 'app_only' | 'no_mobile_admin_access' | 'passkey_required' | 'missing_claim' | 'step_up_required';

/**
 * MOB-28: step-up. A destructive admin action needs its own confirmation with
 * the person's passkey: GET /api/mobile/admin/step-up?action=…&target=… gives
 * the challenge, POST { challengeToken, response } confirms it, and the action
 * on that target may then be taken once, until `until`.
 */
export type StepUpAction = 'suspend_user' | 'sign_out_device' | 'suspend_organization' | 'archive_website';
export type StepUpChallenge = PasskeyChallenge;
export type StepUpConfirm = { challengeToken: string; response: unknown };
export type StepUpResult = { until: string };

/**
 * MOB-30: the admin workspace's Alerts (GET /api/mobile/admin/alerts): the
 * services' health and what is open now, as the web's Monitoring shows them,
 * and failed builds for an admin who may see builds.
 */
export type MobileAdminServiceStatus = 'UP' | 'DEGRADED' | 'DOWN';
export type MobileAdminService = { name: string; status: MobileAdminServiceStatus; message: string | null; lastChecked: string };
export type MobileAdminAlertKind = 'site' | 'donate_link' | 'contribution_sync' | 'build';
export type MobileAdminAlert = {
  id: string;
  kind: MobileAdminAlertKind;
  level: 'critical' | 'warning';
  /** The website's or organization's name. */
  title: string;
  detail: string;
  since: string;
  websiteId: string | null;
  organizationId: string | null;
};
export type MobileAdminAlerts = {
  services: MobileAdminService[];
  alerts: MobileAdminAlert[];
  /** Whether failed builds are included (the role may see builds). */
  builds: boolean;
  asOf: string;
};

/** MOB-31: a person's account, as the web's users list shows it. */
export type MobileAdminUserRole = 'USER' | 'ADMIN' | 'GLOBAL_ADMIN';
export type MobileAdminUserStatus = 'active' | 'suspended' | 'deleted';

export type MobileAdminUserRow = {
  id: string;
  email: string;
  name: string | null;
  role: MobileAdminUserRole;
  status: MobileAdminUserStatus;
  lastLogin: string | null;
  organizationCount: number;
};

/** GET /api/mobile/admin/users?q=&page= */
export type MobileAdminUserList = { users: MobileAdminUserRow[]; total: number; page: number; pageSize: number };

/** GET /api/mobile/admin/users/[id]: as the web's user page shows them, with the phones they're signed in on. */
export type MobileAdminUserDetail = {
  id: string;
  email: string;
  name: string | null;
  role: MobileAdminUserRole;
  status: MobileAdminUserStatus;
  createdAt: string;
  lastLogin: string | null;
  suspendedAt: string | null;
  /** Who suspended them: a name, or an email. */
  suspendedBy: string | null;
  passkeyCount: number;
  organizations: { id: string; name: string; role: 'OWNER' | 'ADMIN' | 'MEMBER' }[];
  /** The platform-admin roles they hold, if active. */
  adminRoles: string[];
  devices: { id: string; label: string; platform: string; appVersion: string | null; signedInAt: string; lastSeenAt: string | null }[];
};

/**
 * MOB-32: an organization's status. Its own is what was set on it; its
 * effective one is the worst of its own and every organization's above it
 * (one suspended above takes its access away too).
 */
export type MobileAdminOrgStatus = 'active' | 'suspended' | 'deactivated';

export type MobileAdminOrgRow = {
  id: string;
  name: string;
  slug: string;
  /** Effective. */
  status: MobileAdminOrgStatus;
  ownStatus: MobileAdminOrgStatus;
  memberCount: number;
  websiteCount: number;
};

/** GET /api/mobile/admin/organizations?q=&page= */
export type MobileAdminOrgList = { organizations: MobileAdminOrgRow[]; total: number; page: number; pageSize: number };

/** GET /api/mobile/admin/organizations/[id] */
export type MobileAdminOrgDetail = {
  id: string;
  name: string;
  slug: string;
  /** Effective. */
  status: MobileAdminOrgStatus;
  ownStatus: MobileAdminOrgStatus;
  /** The organization above whose status sets this one's effective status, when that isn't its own. */
  heldBy: { id: string; name: string; status: MobileAdminOrgStatus } | null;
  /** The organization above that decided its own status (a governance proposal), while that status stands. */
  decidedBy: { id: string; name: string } | null;
  createdAt: string;
  /** When its own status stopped being active. */
  suspendedAt: string | null;
  parent: { id: string; name: string } | null;
  /** The first few owners; ownerCount counts them all. */
  owners: { id: string; name: string | null; email: string }[];
  ownerCount: number;
  memberCount: number;
  websiteCount: number;
  /** MOB-37: its websites, newest first, the first ORG_WEBSITES_SHOWN of websiteCount. */
  websites: { id: string; name: string; mode: MobileAdminSiteMode; live: boolean }[];
  childCount: number;
  /** What its action in the app (suspend when active, reactivate when suspended) would reach below it; null when deactivated. */
  reach: {
    action: 'suspend' | 'reactivate';
    descendantCount: number;
    /** Those below whose access the change moves. */
    affectedCount: number;
    /** The first few of them. */
    affected: { id: string; name: string }[];
    untouchedCount: number;
  } | null;
};

/** MOB-33: a website's renderer mode: normal, maintenance, suspended (taken down) or archived (the campaign has ended). */
export type MobileAdminSiteMode = 'normal' | 'maintenance' | 'suspended' | 'archived';

export type MobileAdminWebsiteRow = {
  id: string;
  name: string;
  slug: string;
  /** The primary domain serving it, else the first active one; null when it has none of its own. */
  address: string | null;
  /** Its platform address (<slug>.<platform host>), which serves it whether or not it has a domain. */
  platformHost: string;
  organization: { id: string; name: string };
  mode: MobileAdminSiteMode;
  /** It has a live release (whether shown depends on the mode). */
  live: boolean;
  /** A build is running. */
  building: boolean;
};

/** GET /api/mobile/admin/websites?q=&page= */
export type MobileAdminWebsiteList = { websites: MobileAdminWebsiteRow[]; total: number; page: number; pageSize: number };

/** GET /api/mobile/admin/websites/[id] */
export type MobileAdminWebsiteDetail = MobileAdminWebsiteRow & {
  /** Whether its organization's effective status is active (a rebuild is refused otherwise). */
  organization: { id: string; name: string; active: boolean };
  modeSince: string | null;
  /** Suspended because its organization is: it comes back when the organization is reactivated. */
  suspendedWithOrganization: boolean;
  publishedAt: string | null;
  archivedAt: string | null;
  createdAt: string;
  testSite: boolean;
  identityConfirmed: boolean;
  lastBuild: {
    outcome: 'running' | 'failed' | 'built' | 'cancelled';
    startedAt: string;
    finishedAt: string | null;
    /** What the run was doing when it failed, in words ("building the release"). */
    failedStage: string | null;
    /** The run, opened in Builds (MOB-36). */
    runId: string;
  } | null;
  /** MOB-37: where it can be seen, as the web's links panel shows it. */
  links: MobileAdminWebsiteLinks;
};

/** Whether its address shows the site: live, its maintenance page, nothing (suspended), the ended page (archived), or nothing yet. */
export type MobileAdminLiveState = 'live' | 'maintenance' | 'suspended' | 'archived' | 'not_published';

export type MobileAdminWebsiteLinks = {
  live: {
    state: MobileAdminLiveState;
    /** The address people use (its primary domain, else its platform address); null when it serves nothing. */
    url: string | null;
    /** The platform address, which also serves a site with a domain; null when it serves nothing. */
    platformUrl: string | null;
    publishedAt: string | null;
  };
  /** The newest built release that isn't live, which a preview link shows; null when there's none. */
  preview: {
    /** The release, so a link issued for an older one is known to be stale. */
    releaseId: string;
    createdAt: string;
    /** The preview check passed. */
    verified: boolean;
    /** Its go-live approval, when its campaign asks for one: PENDING, APPROVED, REJECTED. */
    approval: string | null;
  } | null;
  /** Whether the organization's policies let an admin issue a preview link: denied by them, or they couldn't be read. */
  previewPolicy: { allowed: true } | { allowed: false; why: 'denied' | 'unreadable' };
};

/** POST /api/mobile/admin/websites/[id]/preview { justification }: a link that works for two hours. */
export type MobileAdminPreviewLink = { url: string; expiresAt: string; releaseId: string };

/** MOB-34: how a build or a store submission ended, as Expo's webhook said (anything else: other). */
export type MobileAdminReleaseStatus = 'finished' | 'errored' | 'canceled' | 'other';

export type MobileAdminBuild = {
  id: string;
  platform: 'ios' | 'android';
  status: MobileAdminReleaseStatus;
  /** eas.json build profile: development, preview, production. */
  profile: string | null;
  /** store, internal or simulator. */
  distribution: string | null;
  appVersion: string | null;
  buildNumber: string | null;
  runtimeVersion: string | null;
  channel: string | null;
  /** The first 7 characters of the commit. */
  commit: string | null;
  commitMessage: string | null;
  /** On expo.dev, where an internal build's install code is too (one isn't installed from the phone: every profile shares the store app's id, so it would replace it). */
  detailsUrl: string | null;
  error: string | null;
  startedAt: string;
  completedAt: string | null;
};

export type MobileAdminSubmission = {
  id: string;
  platform: 'ios' | 'android';
  status: MobileAdminReleaseStatus;
  /** The build it sent to the store, when it came from one. */
  buildId: string | null;
  /** That build's version, "1.4.0 (52)", when it was reported. */
  version: string | null;
  detailsUrl: string | null;
  logsUrl: string | null;
  error: string | null;
  startedAt: string;
  completedAt: string | null;
};

/** GET /api/mobile/admin/releases?kind=builds|submissions&platform=&profile= : the latest 25. */
export type MobileAdminReleaseList = {
  /** Whether the pipeline is set up here (yes or no only). */
  configured: { projectId: boolean; webhookSecret: boolean };
  /** There are older ones (on the web). */
  more: boolean;
} & ({ kind: 'builds'; items: MobileAdminBuild[] } | { kind: 'submissions'; items: MobileAdminSubmission[] });

/** GET /api/mobile/admin/releases/[id]?kind= : one, with what it is linked to. */
export type MobileAdminRelease =
  | { kind: 'builds'; build: MobileAdminBuild; submissions: MobileAdminSubmission[] }
  | { kind: 'submissions'; submission: MobileAdminSubmission; build: MobileAdminBuild | null };

/**
 * MOB-36: Builds in the admin workspace: websites' build runs, as the web's
 * Build Jobs page reads them (lib/admin-jobs), with the web's jobs:read claim.
 * A run is one build of a website, a row per stage.
 */
export type MobileAdminRunOutcome = 'running' | 'failed' | 'built' | 'cancelled';
/** Who asked for the run: its campaign, the website's creation, or a platform admin. */
export type MobileAdminRunSource = 'tenant' | 'create' | 'admin';

export type MobileAdminBuildRun = {
  /** The run's id. */
  id: string;
  website: { id: string; name: string };
  organization: { id: string; name: string };
  outcome: MobileAdminRunOutcome;
  /** What the run was doing when it failed, in words ("building the release"). */
  failedStage: string | null;
  startedAt: string;
  finishedAt: string | null;
  source: MobileAdminRunSource | null;
};

/** The queue in builds (not stages): building now, and built and failed today (UTC). */
export type MobileAdminBuildQueue = {
  building: number;
  builtToday: number;
  failedToday: number;
  /** Minutes a build took on average today, start to publishing; null when none was published. */
  averageMinutes: number | null;
};

export type MobileAdminBuildShow = 'all' | 'failed' | 'running';

/** GET /api/mobile/admin/builds?show=all|failed|running : the latest 25 runs. */
export type MobileAdminBuildRunList = {
  show: MobileAdminBuildShow;
  runs: MobileAdminBuildRun[];
  /** There are older ones (on the web). */
  more: boolean;
  queue: MobileAdminBuildQueue;
  /** The platform's measured AI spend in US dollars, today and this month (UTC); null for a role the web doesn't show it to. */
  spend: { today: number; month: number } | null;
};

export type MobileAdminBuildStageStatus = 'waiting' | 'running' | 'done' | 'failed' | 'cancelled';

export type MobileAdminBuildStage = {
  /** The stage, in words ("Writing the pages"). */
  name: string;
  status: MobileAdminBuildStageStatus;
  startedAt: string | null;
  completedAt: string | null;
  error: string | null;
  /** 1 for a first try; more when the step was retried. */
  attempt: number;
  costUsd: number | null;
  modelCalls: number;
  failedModelCalls: number;
};

/** GET /api/mobile/admin/builds/[id] : one run, its stages in order. Prompts and responses stay on the web. */
export type MobileAdminBuildRunDetail = MobileAdminBuildRun & {
  stages: MobileAdminBuildStage[];
  /** The stages' measured model spend together; null when none was measured. */
  costUsd: number | null;
  /** The admin who started it, by name; null unless an admin did. */
  startedBy: string | null;
  /** The reason that admin gave. */
  justification: string | null;
};
