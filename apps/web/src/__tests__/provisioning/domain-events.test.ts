/**
 * @jest-environment node
 *
 * PW-301: every change an org's sites must follow emits exactly one domain
 * event, recorded as an OpsJob and run as a workflow. A failure to start never
 * fails the action that caused it; the sweep starts it later.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const db = {
  opsJob: { create: jest.fn(), update: jest.fn(), updateMany: jest.fn(), findMany: jest.fn(), findUnique: jest.fn() },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));
jest.mock('workflow/api', () => ({ start: jest.fn() }));

import { start } from 'workflow/api';
import { logger } from '@/lib/logger';
import { emitDomainEvent, retryUnstartedEvents, DOMAIN_EVENTS, GOVERNANCE_EVENTS } from '@/lib/domain-events';
import { handleDomainEvent } from '@/workflows/domain-event';

const startMock = start as unknown as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  db.opsJob.create.mockResolvedValue({ id: 'job1' });
  db.opsJob.update.mockResolvedValue({});
  db.opsJob.updateMany.mockResolvedValue({ count: 0 });
  startMock.mockResolvedValue({ runId: 'wrun_1' });
});

describe('emitDomainEvent', () => {
  it('records the event as a job of its kind and starts its workflow', async () => {
    const out = await emitDomainEvent('org.suspended', { orgId: 'o1', actorUserId: 'u1', source: 'admin.suspend' });
    expect(out).toEqual({ ok: true, jobId: 'job1' });
    expect(db.opsJob.create).toHaveBeenCalledWith({
      data: {
        kind: 'org.cascade',
        subjectType: 'Organization',
        subjectId: 'o1',
        input: { type: 'org.suspended', orgId: 'o1', actorUserId: 'u1', source: 'admin.suspend' },
      },
      select: { id: true },
    });
    expect(startMock).toHaveBeenCalledWith(handleDomainEvent, [{ jobId: 'job1' }]);
    expect(db.opsJob.updateMany).toHaveBeenCalledWith({ where: { id: 'job1', runId: null }, data: { runId: 'wrun_1', error: null } });
  });

  it('does not throw when the workflow cannot start: it logs, notes the job and leaves it for the sweep', async () => {
    startMock.mockRejectedValue(new Error('queue down'));
    const out = await emitDomainEvent('org.reactivated', { orgId: 'o1', source: 'admin.reactivate' });
    expect(out).toEqual({ ok: false, jobId: 'job1' });
    expect(logger.error).toHaveBeenCalled();
    expect(db.opsJob.update).toHaveBeenCalledWith({ where: { id: 'job1' }, data: { error: 'Not started: queue down' } });
  });

  it('does not throw when even the job cannot be recorded', async () => {
    db.opsJob.create.mockRejectedValue(new Error('db down'));
    await expect(emitDomainEvent('org.reparented', { orgId: 'o1', source: 'x' })).resolves.toEqual({ ok: false, jobId: null });
    expect(logger.error).toHaveBeenCalled();
  });

  it('sends status and tree changes to the cascade, inherited settings to re-assembly', () => {
    expect(DOMAIN_EVENTS['org.deactivated']).toBe('org.cascade');
    expect(DOMAIN_EVENTS['org.reparented']).toBe('org.cascade');
    expect(DOMAIN_EVENTS['org.branding_changed']).toBe('org.inherited');
    expect(GOVERNANCE_EVENTS.UPDATE_RBAC).toBeUndefined();
    expect(GOVERNANCE_EVENTS.SET_GOVERNANCE_RULE).toBeUndefined();
  });
});

describe('retryUnstartedEvents', () => {
  it('starts events that never started, after a grace period, and gives up after a day', async () => {
    db.opsJob.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValue({ count: 1 });
    db.opsJob.findMany.mockResolvedValue([{ id: 'a' }, { id: 'b' }]);
    startMock.mockResolvedValueOnce({ runId: 'r_a' }).mockRejectedValueOnce(new Error('still down'));
    const now = new Date('2026-12-06T12:00:00Z');
    const out = await retryUnstartedEvents({ now, limit: 10 });
    expect(out).toEqual({ started: 1, failed: 1, gaveUp: 1 });
    const query = db.opsJob.findMany.mock.calls[0][0];
    expect(query.where).toMatchObject({ status: 'PENDING', runId: null, createdAt: { lt: new Date('2026-12-06T11:55:00Z') } });
    expect(query.take).toBe(10);
    expect(db.opsJob.update).toHaveBeenCalledWith({ where: { id: 'a' }, data: { attempt: { increment: 1 } } });
    expect(db.opsJob.update).toHaveBeenCalledWith({ where: { id: 'b' }, data: { error: 'Not started: still down' } });
  });
});

describe('handleDomainEvent', () => {
  it('claims the job, runs it and records the result', async () => {
    db.opsJob.findUnique.mockResolvedValue({ kind: 'org.unknown', input: { type: 'x', orgId: 'o1' }, status: 'PENDING' });
    const out = await handleDomainEvent({ jobId: 'job1' });
    expect(out).toEqual({ handled: false });
    expect(db.opsJob.update).toHaveBeenNthCalledWith(1, expect.objectContaining({ data: expect.objectContaining({ status: 'IN_PROGRESS' }) }));
    expect(db.opsJob.update).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'COMPLETED' }) }));
  });

  it('does nothing for a job that already finished', async () => {
    db.opsJob.findUnique.mockResolvedValue({ kind: 'org.cascade', input: {}, status: 'COMPLETED' });
    expect(await handleDomainEvent({ jobId: 'job1' })).toEqual({ skipped: 'already finished' });
    expect(db.opsJob.update).not.toHaveBeenCalled();
  });
});

/**
 * Structural: the code that changes an org's status, its parents or its
 * site design lock, and how many events each file emits. A new writer fails
 * this test until it emits (or is listed as exempt, with the reason).
 */
describe('call sites', () => {
  const SRC = join(__dirname, '..', '..');
  const EXPECTED: Record<string, number> = {
    'lib/governance.ts': 1, // executeAction: one per executed proposal (GOVERNANCE_EVENTS)
    // changeOrganizationStatus: one per suspend, deactivate or reactivate, from the web's
    // routes (organizations/[orgId]/…) and the app's (MOB-32).
    'lib/admin-org-status.ts': 1,
    'app/api/admin/organizations/batch/suspend/route.ts': 1, // one per org suspended
    // suspend, deactivate, reactivate trees; set parent; hierarchy commit (added and removed
    // edges, one per edge); remove parent. (PATCH organizations/:id no longer sets status: that
    // goes through the suspend, deactivate and reactivate routes.)
    'app/api/admin/[...slug]/route.ts': 7,
    'app/api/tenant/[orgId]/owners/route.ts': 2, // add and remove a co-parent
    'app/api/tenant/[orgId]/site-design/route.ts': 1,
  };
  /** Writers that need no event, and why. */
  const EXEMPT: Record<string, string> = {
    'lib/ancestry.ts': 'defines insertAncestry and removeAncestry; callers emit',
    'lib/domain-events.ts': 'the helper itself',
    'app/api/tenant/[orgId]/children/route.ts': 'creates a new child org, which has no sites yet',
    'app/api/tenant/[orgId]/setup/route.ts': 'first-time setup of a new org, which has no sites yet',
  };
  const WRITES = [
    /ownStatus:\s*(?:'(?:SUSPENDED|DEACTIVATED|ACTIVE)'|body\.status|rule\.to)/, // a status write (reads use where/select)
    /\b(?:insertAncestry|removeAncestry)\(/,
    /siteDesign:\s*setting/,
  ];

  function files(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) return ['__tests__', 'sim', '__pipeline__'].includes(name) ? [] : files(full);
      return /\.tsx?$/.test(name) ? [full] : [];
    });
  }

  // Server code only: pages and components show status, they do not write it.
  const server = (rel: string) => rel.startsWith('lib/') || rel.startsWith('app/api/') || rel.startsWith('workflows/');
  const relOf = (f: string) => relative(SRC, f).split('\\').join('/');
  const found = files(SRC).filter((f) => server(relOf(f))).map((f) => {
    const text = readFileSync(f, 'utf8');
    const rel = relOf(f);
    const statusWrites = text.split('\n').filter((l) => WRITES.some((w) => w.test(l)) && !/where:|select:|ownStatus: \{ not/.test(l));
    return { rel, writes: statusWrites.length, emits: (text.match(/\bemitDomainEvent\(/g) ?? []).length };
  });

  it('emits from exactly the listed places', () => {
    const emitting = Object.fromEntries(found.filter((f) => f.emits && f.rel !== 'lib/domain-events.ts').map((f) => [f.rel, f.emits]));
    expect(emitting).toEqual(EXPECTED);
  });

  it('every file that changes status, parents or the design lock emits, unless exempt', () => {
    const missing = found.filter((f) => f.writes > 0 && !f.emits && !EXEMPT[f.rel]).map((f) => f.rel);
    expect(missing).toEqual([]);
  });
});
