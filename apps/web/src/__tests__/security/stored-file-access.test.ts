/**
 * @jest-environment node
 *
 * PW-307: private uploads come back only through GET /api/files/{id}: to the
 * intake organization's owners, or to admins with the right permission, as an
 * attachment with nosniff, and audited. Nothing else reads `storedFile` rows.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { NextRequest } from 'next/server';

const db = {
  user: { findUnique: jest.fn() },
  getStartedIntake: { findFirst: jest.fn() },
  jobApplication: { findFirst: jest.fn() },
  storedFile: { findUnique: jest.fn() },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));
jest.mock('@/lib/audit-log', () => ({ logSystemAdminAction: jest.fn(async () => undefined) }));
jest.mock('@/lib/rbac', () => ({
  resolveSystemAdminPermissions: jest.fn(async (userId: string) => userId),
  checkResolved: jest.fn(),
}));
jest.mock('@/app/api/tenant/auth-utils', () => ({
  getAuthUserId: jest.fn(),
  verifyOrgMember: jest.fn(),
  writeAuditLog: jest.fn(async () => undefined),
}));

import { getAuthUserId, verifyOrgMember, writeAuditLog } from '@/app/api/tenant/auth-utils';
import { checkResolved } from '@/lib/rbac';
import { logSystemAdminAction } from '@/lib/audit-log';
import { GET } from '@/app/api/files/[id]/route';

const session = getAuthUserId as jest.Mock;
const member = verifyOrgMember as jest.Mock;
const claims = checkResolved as jest.Mock;

/** Users: owner-1 owns org-1; admin-orgs holds organizations:read; admin-hr holds download:export_data. */
const ADMIN_CLAIMS: Record<string, string[]> = {
  'admin-orgs': ['system_admin_portal:organizations:read'],
  'admin-hr': ['system_admin_portal:download:export_data'],
};
const FILES: Record<string, { purpose: string; fileName: string; mimeType: string }> = {
  brief1: { purpose: 'intake.brief', fileName: 'Plan “final”.pdf', mimeType: 'application/pdf' },
  cv1: { purpose: 'careers.cv', fileName: 'cv.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
  orphan: { purpose: 'intake.logo', fileName: 'x.png', mimeType: 'image/png' },
};

beforeEach(() => {
  jest.clearAllMocks();
  db.user.findUnique.mockImplementation(async ({ where }) => (where.id === 'gone' ? { deletedAt: new Date(), suspendedAt: null } : { deletedAt: null, suspendedAt: null }));
  db.getStartedIntake.findFirst.mockImplementation(async ({ where }) =>
    where.OR.some((c: Record<string, string>) => Object.values(c).includes('stored-file:brief1')) ? { id: 'intake-1', organizationId: 'org-1' } : null,
  );
  db.jobApplication.findFirst.mockImplementation(async ({ where }) =>
    where.OR.some((c: Record<string, string>) => Object.values(c).includes('stored-file:cv1')) ? { id: 'app-1' } : null,
  );
  db.storedFile.findUnique.mockImplementation(async ({ where }) => {
    const f = FILES[where.id];
    return f ? { id: where.id, ...f, sizeBytes: 5, sha256: 'x', scanStatus: 'unscanned', data: Buffer.from('%PDF-') } : null;
  });
  member.mockImplementation(async (userId: string, orgId: string, roles: string[]) =>
    userId === 'owner-1' && orgId === 'org-1' && roles.includes('OWNER') ? { role: 'OWNER' } : null,
  );
  claims.mockImplementation((userId: string, claim: string) => (ADMIN_CLAIMS[userId] ?? []).includes(claim));
});

const get = (id: string, as: string | null) => {
  session.mockResolvedValue(as);
  return GET(new NextRequest(`https://campaign-sites.com/api/files/${id}`), { params: { id } });
};

describe('GET /api/files/{id}', () => {
  it('serves an intake file to its org owner as an attachment, with nosniff, and audits it', async () => {
    const res = await get('brief1', 'owner-1');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('content-disposition')).toBe(`attachment; filename="Plan _final_.pdf"; filename*=UTF-8''${encodeURIComponent('Plan “final”.pdf')}`);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.get('x-malware-scan')).toBe('unscanned');
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe('%PDF-');
    expect(writeAuditLog).toHaveBeenCalledWith({ orgId: 'org-1', actorUserId: 'owner-1', action: 'file.download', extra: { fileId: 'brief1', purpose: 'intake.brief', intakeId: 'intake-1' } });
    expect(logSystemAdminAction).not.toHaveBeenCalled();
  });

  it('serves to an admin only with the permission for that kind of file, and audits it as an admin action', async () => {
    expect((await get('brief1', 'admin-orgs')).status).toBe(200);
    expect(logSystemAdminAction).toHaveBeenCalledWith(expect.objectContaining({ action: 'FILE_DOWNLOAD', resourceId: 'brief1', performedBy: 'admin-orgs', status: 'success' }));
    expect((await get('cv1', 'admin-hr')).status).toBe(200);

    expect((await get('cv1', 'admin-orgs')).status).toBe(404);
    expect((await get('brief1', 'admin-hr')).status).toBe(404);
  });

  it('gives everyone else the same 404, and never loads the bytes', async () => {
    expect((await get('brief1', 'someone-else')).status).toBe(404);
    expect((await get('cv1', 'owner-1')).status).toBe(404); // owners of an org have no claim to applicants' CVs
    expect((await get('orphan', 'admin-orgs')).status).toBe(404); // a file no record references
    expect((await get('does-not-exist', 'admin-orgs')).status).toBe(404);
    expect((await get('../../etc/passwd', 'admin-orgs')).status).toBe(404);
    expect(db.storedFile.findUnique).not.toHaveBeenCalled();
    expect(writeAuditLog).not.toHaveBeenCalled();
  });

  it('refuses a file the later scan flagged, even to its owner, and audits nothing', async () => {
    db.storedFile.findUnique.mockResolvedValueOnce({ id: 'brief1', ...FILES.brief1, sizeBytes: 5, sha256: 'x', scanStatus: 'infected', data: Buffer.from('%PDF-') });
    const res = await get('brief1', 'owner-1');
    expect(res.status).toBe(403);
    expect((await res.json()).error).toMatch(/malware scan/);
    expect(writeAuditLog).not.toHaveBeenCalled();
  });

  it('needs a live session', async () => {
    expect((await get('brief1', null)).status).toBe(401);
    expect((await get('brief1', 'gone')).status).toBe(401);
  });
});

// ─── Structural ──────────────────────────────────────────────────────────────

const SRC = join(__dirname, '..', '..');
const relOf = (p: string) => relative(SRC, p).split('\\').join('/');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return ['__tests__', '__pipeline__', 'sim', 'test', 'node_modules'].includes(name) ? [] : sourceFiles(p); // test harnesses are not served
    return /\.(ts|tsx)$/.test(name) ? [p] : [];
  });
}

/** Files allowed to read stored file rows, and why. */
const READERS: Record<string, string> = {
  'lib/stored-file-access.ts': 'the authorized download path',
  'packages/provisioning-core/src/ingest-source.ts': "the pipeline reading the site's own org's brief (never served)",
  'scripts/scan-stored-files.ts': 'the one-off scan of files stored before scanning (an operator script; serves nothing)',
};
/** The shared packages, which run inside the web app too. */
const REPO = join(SRC, '..', '..', '..');
const PACKAGES = readdirSync(join(REPO, 'packages'))
  .map((name) => join(REPO, 'packages', name, 'src'))
  .filter((p) => { try { return statSync(p).isDirectory(); } catch { return false; } });

describe('no route serves a stored file without the authorization check', () => {
  const files = sourceFiles(SRC).map((p) => ({ rel: relOf(p), text: readFileSync(p, 'utf8') }));

  it('only the allowed modules read stored_files rows', () => {
    const shared = PACKAGES.flatMap(sourceFiles).map((p) => ({ rel: relative(REPO, p).split(sep).join('/'), text: readFileSync(p, 'utf8') }));
    const readers = [...files, ...shared]
      .filter((f) => /\bstoredFile\s*\.\s*(find\w*|aggregate|groupBy)\b|\$queryRaw[\s\S]{0,300}stored_files/.test(f.text))
      .map((f) => f.rel)
      .sort();
    expect(readers).toEqual(Object.keys(READERS).sort());
  });

  it('every route that uses the access module goes through authorizeFileDownload', () => {
    const users = files.filter((f) => f.rel.startsWith('app/') && f.text.includes('@/lib/stored-file-access'));
    expect(users.map((f) => f.rel)).toEqual(['app/api/files/[id]/route.ts']);
    for (const f of users) expect(f.text).toMatch(/await authorizeFileDownload\(/);
  });

  it('uploads are no longer written where the web server would serve them', () => {
    const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const writers = files.filter((f) => /public[/\\]uploads|['"`]\/uploads\//.test(code(f.text))).map((f) => f.rel);
    expect(writers).toEqual([]);
  });
});
