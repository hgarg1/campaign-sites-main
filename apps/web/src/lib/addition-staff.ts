/**
 * ADD-11 / ADD-15: the platform-staff side of site additions. Staff hear of a
 * request that needs them (a component to build, a fit that failed, a first
 * use to sign off), through claims (system_admin_portal:additions:*), never
 * through tenant roles.
 */
import { NotificationEventType } from '@prisma/client';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { notifyStaffWithClaim } from '@/lib/notifications';
import { emailService } from '@/lib/email-service';
import { ensureNotificationTemplate } from '@/lib/build-notifications';
import { platformDomain } from '@/lib/site-address';

export const ADDITION_CLAIMS = {
  read: 'system_admin_portal:additions:read',
  triage: 'system_admin_portal:additions:triage',
  build: 'system_admin_portal:additions:build',
  catalog: 'system_admin_portal:additions:catalog',
} as const;

export const adminRequestPath = (id: string) => `/admin/portal/additions?id=${encodeURIComponent(id)}`;

async function about(requestId: string) {
  return prisma.additionRequest.findUnique({
    where: { id: requestId },
    select: { id: true, title: true, fit: true, fitAttempts: true, buildJobId: true, websiteId: true, organizationId: true, website: { select: { name: true } }, organization: { select: { name: true } } },
  });
}

type Event = 'needs_component' | 'fit_failed' | 'signoff';

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/**
 * The gist of a fit's component brief, for the notice and its email: what was
 * asked, the fields a new section needs, and the closest sections there are.
 * Model text, so kept short and plain (the email escapes it).
 */
export function briefGist(fit: unknown): string {
  const brief = (fit as { brief?: unknown } | null)?.brief as { asks?: unknown; fields?: unknown; closest?: unknown } | undefined;
  if (!brief || typeof brief !== 'object') return '';
  const parts: string[] = [];
  if (typeof brief.asks === 'string' && brief.asks.trim()) parts.push(`Asked for: ${clip(brief.asks.trim(), 240)}`);
  const fields = Array.isArray(brief.fields) ? brief.fields.map((f) => (f as { name?: unknown } | null)?.name).filter((n): n is string => typeof n === 'string' && !!n) : [];
  if (fields.length) parts.push(`It needs ${fields.length} ${fields.length === 1 ? 'field' : 'fields'}: ${clip(fields.join(', '), 200)}.`);
  const closest = Array.isArray(brief.closest) ? brief.closest.filter((k): k is string => typeof k === 'string' && !!k) : [];
  if (closest.length) parts.push(`Closest sections: ${closest.slice(0, 3).join(', ')}.`);
  return parts.join(' ');
}

const EVENTS: Record<Event, { type: NotificationEventType; claim: string; title: (t: string) => string; body: (site: string, org: string, fit: unknown) => string }> = {
  needs_component: {
    type: NotificationEventType.ADDITION_NEEDS_COMPONENT,
    claim: ADDITION_CLAIMS.build,
    title: (t) => `Needs a new component: ${t}`,
    body: (site, org, fit) => {
      const gist = briefGist(fit);
      return `A site addition for ${site} (${org}) asks for something no catalogue section does.${gist ? ` ${gist}` : ''} The full brief is in the additions queue.`;
    },
  },
  fit_failed: {
    type: NotificationEventType.ADDITION_ESCALATED,
    claim: ADDITION_CLAIMS.triage,
    title: (t) => `A site addition needs a look: ${t}`,
    body: (site, org) => `The preview for a site addition to ${site} (${org}) could not be prepared automatically. The tenant was told platform staff will follow up.`,
  },
  signoff: {
    type: NotificationEventType.ADDITION_SIGNOFF_REQUESTED,
    claim: ADDITION_CLAIMS.build,
    title: (t) => `First use of a new component to sign off: ${t}`,
    body: (site, org) => `A preview for ${site} (${org}) is the first to use a newly built component. It needs a platform sign-off before the tenant can ask for approval.`,
  },
};

/** Tells the staff who can act. Once per request, event and attempt; never throws. */
export async function tellStaff(requestId: string, event: Event): Promise<void> {
  try {
    const r = await about(requestId);
    if (!r) return;
    const e = EVENTS[event];
    const title = e.title(r.title);
    let body = e.body(r.website.name, r.organization.name, r.fit);
    if (event === 'needs_component') {
      // BILL-20 / B12: outside the plan, a build is quoted through sales.
      const { componentPlan } = await import('@/lib/billing/gates');
      const plan = await componentPlan(r.organizationId).catch(() => null);
      if (plan && !plan.included) {
        body += plan.ended
          ? ` Their ${plan.planName} plan has ended, so new components aren’t included: quote a one-off build before starting one.`
          : ` Their ${plan.planName} plan doesn’t include new components: quote a one-off build before starting one.`;
      }
    }
    const told = await notifyStaffWithClaim(e.claim, `addition:${event}:${r.id}:${r.fitAttempts}:${r.buildJobId ?? ''}`, {
      type: e.type,
      title,
      body,
      data: { additionId: r.id, websiteId: r.websiteId, organizationId: r.organizationId, actionPath: adminRequestPath(r.id) },
    });
    if (!told.length) return;
    // Email too, to those who have not turned this kind of notice off.
    const users = await prisma.user.findMany({ where: { id: { in: told } }, select: { email: true, notificationSettings: { select: { disabledTypes: true } } } });
    await ensureNotificationTemplate();
    for (const u of users) {
      if (!u.email || (u.notificationSettings?.disabledTypes ?? []).includes(e.type)) continue;
      await emailService
        .send({ templateKey: 'notification', recipient: u.email, variables: { title, message: body, actionUrl: `https://${platformDomain()}${adminRequestPath(r.id)}`, actionText: 'Open the additions queue' } })
        .catch((error: unknown) => logger.warn('Staff addition email failed', 'provisioning', { requestId, error: error instanceof Error ? error.message : String(error) }));
    }
  } catch (error) {
    logger.warn('Could not tell platform staff about a site addition', 'provisioning', { requestId, event, error: error instanceof Error ? error.message : String(error) });
  }
}
