/**
 * PW-307: the only way a stored private file is read back.
 *
 * A file belongs to the record that references it as `stored-file:<id>`:
 *   - intake files (brief, logo, compliance) to the intake's organization:
 *     its direct OWNERs may download them, as may system admins holding
 *     `system_admin_portal:organizations:read`;
 *   - careers files (resume, CV) to the hiring team: system admins holding
 *     `system_admin_portal:download:export_data` only.
 * A file no record references is served to no one.
 *
 * Every answer other than success is the same 404, so the route does not
 * confirm that an id exists. Every download is audited.
 * `__tests__/security/stored-file-access.test.ts` enforces that nothing else
 * reads `storedFile` rows.
 */

import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { checkResolved, resolveSystemAdminPermissions } from '@/lib/rbac';
import { logSystemAdminAction } from '@/lib/audit-log';
import { getAuthUserId, verifyOrgMember, writeAuditLog } from '@/app/api/tenant/auth-utils';
import { STORED_FILE_PREFIX } from '@/lib/private-file-store';

export const INTAKE_FILE_CLAIM = 'system_admin_portal:organizations:read';
export const CAREERS_FILE_CLAIM = 'system_admin_portal:download:export_data';

export type FileOwner =
  | { kind: 'intake'; intakeId: string; organizationId: string }
  | { kind: 'careers'; applicationId: string };

export interface DownloadableFile {
  id: string;
  purpose: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  scanStatus: string;
  data: Uint8Array;
}

export type FileAccess =
  | { ok: true; file: DownloadableFile; via: 'owner' | 'admin'; userId: string; owner: FileOwner }
  | { ok: false; status: 401 | 403 | 404 };

export async function fileOwner(fileId: string): Promise<FileOwner | null> {
  const ref = `${STORED_FILE_PREFIX}${fileId}`;
  const intake = await prisma.getStartedIntake.findFirst({
    where: { OR: [{ campaignBriefFilePath: ref }, { brandLogoFilePath: ref }, { complianceFilePath: ref }] },
    select: { id: true, organizationId: true },
  });
  if (intake) return { kind: 'intake', intakeId: intake.id, organizationId: intake.organizationId };
  const application = await prisma.jobApplication.findFirst({
    where: { OR: [{ resumeFilePath: ref }, { cvFilePath: ref }] },
    select: { id: true },
  });
  return application ? { kind: 'careers', applicationId: application.id } : null;
}

async function adminHolds(userId: string, claim: string): Promise<boolean> {
  try {
    return checkResolved(await resolveSystemAdminPermissions(userId), claim);
  } catch (error) {
    logger.error('Admin permission lookup failed', 'auth', { userId, error: error instanceof Error ? error.message : String(error) });
    return false;
  }
}

/** Who may download this file, and the file itself if the signed-in user may. */
export async function authorizeFileDownload(fileId: string): Promise<FileAccess> {
  const userId = await getAuthUserId();
  if (!userId) return { ok: false, status: 401 };
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { deletedAt: true, suspendedAt: true } });
  if (!user || user.deletedAt || user.suspendedAt) return { ok: false, status: 401 };

  if (!/^[A-Za-z0-9_-]{1,64}$/.test(fileId)) return { ok: false, status: 404 };
  const owner = await fileOwner(fileId);
  if (!owner) return { ok: false, status: 404 };

  let via: 'owner' | 'admin' | null = null;
  if (owner.kind === 'intake' && (await verifyOrgMember(userId, owner.organizationId, ['OWNER']))) via = 'owner';
  else if (await adminHolds(userId, owner.kind === 'intake' ? INTAKE_FILE_CLAIM : CAREERS_FILE_CLAIM)) via = 'admin';
  if (!via) return { ok: false, status: 404 };

  const file = await prisma.storedFile.findUnique({
    where: { id: fileId },
    select: { id: true, purpose: true, fileName: true, mimeType: true, sizeBytes: true, sha256: true, scanStatus: true, data: true },
  });
  if (!file) return { ok: false, status: 404 };
  // PW-307: a file stored before scanning, and flagged by the later scan (scripts/scan-stored-files.ts).
  if (file.scanStatus === 'infected') return { ok: false, status: 403 };

  if (via === 'owner' && owner.kind === 'intake') {
    await writeAuditLog({ orgId: owner.organizationId, actorUserId: userId, action: 'file.download', extra: { fileId, purpose: file.purpose, intakeId: owner.intakeId } });
  } else {
    await logSystemAdminAction({
      action: 'FILE_DOWNLOAD',
      resourceType: 'StoredFile',
      resourceId: fileId,
      resourceName: file.purpose,
      changes: owner.kind === 'intake' ? { intakeId: owner.intakeId, organizationId: owner.organizationId } : { applicationId: owner.applicationId },
      performedBy: userId,
      status: 'success',
    });
  }
  return { ok: true, file, via, userId, owner };
}

/** The headers every download carries: never rendered inline, never sniffed, never cached. */
export function downloadHeaders(file: Pick<DownloadableFile, 'fileName' | 'mimeType' | 'sizeBytes' | 'scanStatus'>): Headers {
  const ascii = file.fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return new Headers({
    'Content-Type': file.mimeType,
    'Content-Length': String(file.sizeBytes),
    'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Cache-Control': 'private, no-store',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Malware-Scan': file.scanStatus,
  });
}
