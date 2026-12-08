/**
 * @jest-environment node
 *
 * The audit trail page: views (VIEW_*) are told apart from changes, activity
 * is bucketed by day or week, an entry comes with what happened around it,
 * and the CSV export is safe to open in a spreadsheet and is itself audited.
 */
import { NextRequest } from 'next/server';

const db = {
  systemAdminAuditLog: { findMany: jest.fn(), findUnique: jest.fn(), findFirst: jest.fn(), count: jest.fn(), groupBy: jest.fn() },
  user: { findMany: jest.fn() },
};
const audit = jest.fn();
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/require-admin', () => ({ requireAdmin: jest.fn(async () => ({ ok: true, userId: 'admin1' })) }));
jest.mock('@/lib/audit-log', () => ({ logSystemAdminAction: (...a: unknown[]) => audit(...a) }));

import { auditWhere } from '@/lib/admin-logs';
import { bucketActivity, csvCell } from '@/lib/audit-trail';
import { GET as exportCsv } from '@/app/api/admin/logs/audit/export/route';
import { GET as entry } from '@/app/api/admin/logs/audit/[id]/route';
import { GET as summary } from '@/app/api/admin/logs/audit/summary/route';
import { changeRows, humanizeAction, resourceHref } from '@/components/admin/audit/audit-format';

const row = (over: Record<string, unknown> = {}) => ({
  id: 'e1',
  action: 'WEBSITE_MARKED_TEST_SITE',
  resourceType: 'Website',
  resourceId: 'w1',
  resourceName: 'Ruiz for Mayor',
  changes: { isTestSite: { from: false, to: true } },
  performedBy: 'admin1',
  performedAt: new Date('2026-12-08T08:00:00Z'),
  justification: 'QA build',
  status: 'success',
  errorMessage: null,
  createdAt: new Date('2026-12-08T08:00:00Z'),
  ...over,
});

beforeEach(() => {
  jest.clearAllMocks();
  db.user.findMany.mockResolvedValue([{ id: 'admin1', email: 'avery@example.com', name: 'Avery Admin' }]);
});

describe('filters', () => {
  it('tell changes from views', () => {
    const where = (kind: string) => auditWhere(new URLSearchParams({ kind }));
    expect(where('changes').AND).toEqual([{ NOT: { action: { startsWith: 'VIEW_' } } }]);
    expect(where('views').AND).toEqual([{ action: { startsWith: 'VIEW_' } }]);
    expect(where('').AND).toEqual([]);
  });

  it('leave out a facet’s own choice when counting it', () => {
    const params = new URLSearchParams({ action: 'USER_DELETED', resourceType: 'User', resourceId: 'u1' });
    expect(auditWhere(params, ['action'])).not.toHaveProperty('action');
    expect(auditWhere(params, ['action'])).toMatchObject({ resourceType: 'User', resourceId: 'u1' });
  });
});

describe('activity', () => {
  it('counts changes, views and failures per day across the range, empty days included', () => {
    const { bucket, buckets } = bucketActivity(
      [
        { performedAt: new Date('2026-12-07T23:59:00Z'), action: 'USER_DELETED', status: 'failure' },
        { performedAt: new Date('2026-12-07T10:00:00Z'), action: 'VIEW_HEALTH_STATUS', status: 'success' },
        { performedAt: new Date('2026-12-05T10:00:00Z'), action: 'VIEW_HEALTH_STATUS', status: 'success' },
      ],
      new Date('2026-12-05T00:00:00Z'),
      new Date('2026-12-08T00:00:00Z'),
    );
    expect(bucket).toBe('day');
    expect(buckets).toEqual([
      { start: '2026-12-05', changes: 0, views: 1, failures: 0 },
      { start: '2026-12-06', changes: 0, views: 0, failures: 0 },
      { start: '2026-12-07', changes: 1, views: 1, failures: 1 },
    ]);
  });

  it('goes weekly over long ranges, weeks starting Monday', () => {
    const { bucket, buckets } = bucketActivity([], new Date('2026-01-01T00:00:00Z'), new Date('2026-12-08T00:00:00Z'));
    expect(bucket).toBe('week');
    expect(buckets[0].start).toBe('2025-12-29');
    expect(new Date(`${buckets[1].start}T00:00:00Z`).getUTCDay()).toBe(1);
  });

  it('summarizes totals and facets with names for people', async () => {
    db.systemAdminAuditLog.count.mockResolvedValueOnce(5).mockResolvedValueOnce(1).mockResolvedValueOnce(2).mockResolvedValueOnce(3);
    db.systemAdminAuditLog.groupBy.mockImplementation(async ({ by }: { by: string[] }) =>
      by[0] === 'performedBy' ? [{ performedBy: 'admin1', _count: { _all: 5 } }] : [{ [by[0]]: 'X', _count: { _all: 5 } }],
    );
    db.systemAdminAuditLog.findMany.mockResolvedValue([]);
    db.systemAdminAuditLog.findFirst.mockResolvedValue({ performedAt: new Date('2026-12-08T08:00:00Z') });
    const res = await summary(new NextRequest('https://web.test/api/admin/logs/audit/summary?from=2026-12-01&to=2026-12-07'));
    const body = await res.json();
    expect(body.totals).toEqual({ total: 5, failures: 1, changes: 2, views: 3, people: 1 });
    expect(body.activity).toMatchObject({ from: '2026-12-01', to: '2026-12-07', bucket: 'day' });
    expect(body.activity.buckets).toHaveLength(7);
    expect(body.facets.performers[0]).toEqual({ value: 'admin1', count: 5, user: expect.objectContaining({ name: 'Avery Admin' }) });
  });
});

describe('one entry', () => {
  it('comes with the same resource’s history and the same person’s actions around it', async () => {
    db.systemAdminAuditLog.findUnique.mockResolvedValue(row());
    db.systemAdminAuditLog.findMany
      .mockResolvedValueOnce([row({ id: 'e0', action: 'WEBSITE_UPDATED' })])
      .mockResolvedValueOnce([row({ id: 'e2', action: 'VIEW_HEALTH_STATUS', resourceType: 'Monitoring' })]);
    db.systemAdminAuditLog.count.mockResolvedValue(2);
    const res = await entry(new NextRequest('https://web.test/api/admin/logs/audit/e1'), { params: { id: 'e1' } });
    const body = await res.json();
    expect(body.entry).toMatchObject({ id: 'e1', performer: { name: 'Avery Admin' } });
    expect(body.related.sameResource.map((r: { id: string }) => r.id)).toEqual(['e0']);
    expect(body.related.samePerson.map((r: { id: string }) => r.id)).toEqual(['e2']);
    expect(db.systemAdminAuditLog.findMany.mock.calls[0][0].where).toEqual({ resourceType: 'Website', resourceId: 'w1', NOT: { id: 'e1' } });
  });

  it('is a 404 when it does not exist', async () => {
    db.systemAdminAuditLog.findUnique.mockResolvedValue(null);
    expect((await entry(new NextRequest('https://web.test/x'), { params: { id: 'nope' } })).status).toBe(404);
  });
});

describe('export', () => {
  it('quotes cells and defuses formulas', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell(null)).toBe('""');
    expect(csvCell({ a: 1 })).toBe('"{""a"":1}"');
  });

  it('downloads the filtered entries as CSV and audits the export', async () => {
    db.systemAdminAuditLog.findMany.mockResolvedValue([row()]);
    const res = await exportCsv(new NextRequest('https://web.test/api/admin/logs/audit/export?kind=changes&q=ruiz'));
    expect(res.headers.get('content-type')).toContain('text/csv');
    expect(res.headers.get('content-disposition')).toMatch(/attachment; filename="audit-trail-\d{4}-\d{2}-\d{2}\.csv"/);
    const [header, first] = (await res.text()).trim().split('\r\n');
    expect(header.split(',')).toContain('performerEmail');
    expect(first).toContain('"WEBSITE_MARKED_TEST_SITE"');
    expect(first).toContain('"avery@example.com"');
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'AUDIT_LOG_EXPORTED', performedBy: 'admin1', changes: { filters: { q: 'ruiz', kind: 'changes' }, rows: 1, capped: false } }));
  });
});

describe('how entries read', () => {
  it('in words', () => {
    expect(humanizeAction('WEBSITE_MARKED_TEST_SITE')).toBe('Website marked test site');
    expect(humanizeAction('SECURITY_SETTINGS_UPDATED')).toBe('Security settings updated');
    expect(humanizeAction('VIEW_SEO_STATS')).toBe('View SEO stats');
  });

  it('with changes as before and after', () => {
    expect(changeRows({ 'password.minLength': { from: 8, to: 12 }, note: 'x' })).toEqual([
      { kind: 'diff', field: 'password.minLength', from: 8, to: 12 },
      { kind: 'value', field: 'note', value: 'x' },
    ]);
    expect(changeRows({ before: { a: 1, b: 2 }, after: { a: 1, b: 3 } })).toEqual([{ kind: 'diff', field: 'b', from: 2, to: 3 }]);
    expect(changeRows(null)).toEqual([]);
  });

  it('linking to the resource where it has a page', () => {
    expect(resourceHref('Website', 'w1')).toBe('/admin/portal/websites/w1');
    expect(resourceHref('Monitoring', 'system')).toBeNull();
  });
});
