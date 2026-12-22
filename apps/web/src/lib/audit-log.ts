/**
 * Audit logging for system admin and tenant admin actions
 */

import { prisma } from './database';
import { publishSoon } from './live-publish';
import { topics } from './live-topics';

export interface AuditLogEntry {
  action: string;
  resourceType: string;
  resourceId: string;
  resourceName?: string;
  changes?: Record<string, any>;
  justification?: string;
  performedBy?: string;
  performedAt?: string;
  status: 'success' | 'failure';
  errorMessage?: string;
}

/**
 * Log a system admin action directly to the database
 * This is the primary method for logging all admin actions
 */
export async function logSystemAdminAction(entry: AuditLogEntry): Promise<void> {
  try {
    await prisma.systemAdminAuditLog.create({
      data: {
        action: entry.action,
        resourceType: entry.resourceType,
        resourceId: entry.resourceId,
        resourceName: entry.resourceName || undefined,
        changes: entry.changes || undefined,
        justification: entry.justification || undefined,
        performedBy: entry.performedBy || 'system',
        performedAt: entry.performedAt ? new Date(entry.performedAt) : new Date(),
        status: entry.status,
        errorMessage: entry.errorMessage || undefined,
      },
    });
    // PUSH-7: the admin logs page hears each entry (one topic, not awaited, never throws).
    publishSoon(topics.admin.logs);
  } catch (error) {
    console.error('Failed to log system admin action to database:', error);
    // Don't throw - logging failures should not break the main operation
  }
}

/** A view is recorded once per person and resource in this window, however often the page refreshes. */
export const VIEW_AUDIT_WINDOW_MS = 10 * 60 * 1000;

/**
 * Log a view (a GET a page repeats on its live refresh) at most once per
 * VIEW_AUDIT_WINDOW_MS per person, action and resource, so polling does not
 * bury real admin actions in the audit trail. If the check fails it logs.
 */
export async function logSystemAdminViewOnce(entry: AuditLogEntry): Promise<void> {
  try {
    const recent = await prisma.systemAdminAuditLog.findFirst({
      where: {
        action: entry.action,
        resourceId: entry.resourceId,
        performedBy: entry.performedBy || 'system',
        status: entry.status,
        performedAt: { gte: new Date(Date.now() - VIEW_AUDIT_WINDOW_MS) },
      },
      select: { id: true },
    });
    if (recent) return;
  } catch {
    /* log it */
  }
  await logSystemAdminAction(entry);
}

// Tenant-side actions are recorded by `writeAuditLog` in
// apps/web/src/app/api/tenant/auth-utils.ts, which writes to the database
// directly. A previous `logTenantAdminAction` helper here issued a relative
// fetch to this app's own API from server code — which always throws, since
// server-side fetch requires an absolute URL — and had no callers.
