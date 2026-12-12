/**
 * @jest-environment node
 *
 * GET /api/admin/monitoring/health (which takes precedence over the
 * catch-all's honest branch) drew its load and latency from Math.random and
 * its uptimes from constants (99.98, 99.99, 95.5). It now returns
 * monitoringHealth() from lib/site-monitor: measured figures, null where
 * nothing is measured.
 */
const monitoringHealth = jest.fn();
const hasSystemAdminPermission = jest.fn();
const parse = jest.fn();
let cookie: string | undefined = 'tok';
jest.mock('@/lib/site-monitor', () => ({ monitoringHealth: () => monitoringHealth() }));
jest.mock('@/lib/rbac', () => ({ hasSystemAdminPermission: (...a: unknown[]) => hasSystemAdminPermission(...a) }));
jest.mock('@/lib/session-auth', () => ({ parseAndVerifySessionToken: (...a: unknown[]) => parse(...a) }));
jest.mock('@/lib/audit-log', () => ({ logSystemAdminAction: jest.fn(async () => {}), logSystemAdminViewOnce: jest.fn(async () => {}) }));
jest.mock('next/headers', () => ({ cookies: async () => ({ get: () => (cookie ? { value: cookie } : undefined) }), headers: async () => ({ get: () => null }) }));

import { GET } from '@/app/api/admin/monitoring/health/route';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

const ROWS = [
  { name: 'Live sites', status: 'UP', uptime: 99.5, latency: 120, load: 0, lastChecked: '2026-12-08T00:00:00.000Z', message: '3 monitored' },
  { name: 'Donate links', status: 'UP', uptime: null, latency: null, load: 0, lastChecked: '2026-12-08T00:00:00.000Z', message: '2 links tracked' },
  { name: 'Database', status: 'UP', uptime: null, latency: 4, load: null, lastChecked: '2026-12-08T00:00:00.000Z', message: 'A round trip timed just now' },
];

beforeEach(() => {
  jest.clearAllMocks();
  cookie = 'tok';
  parse.mockResolvedValue({ userId: 'admin1' });
  hasSystemAdminPermission.mockResolvedValue(true);
  monitoringHealth.mockResolvedValue(ROWS);
});

describe('the monitoring health route', () => {
  it('returns the measured rows, and never draws a random number', async () => {
    const random = jest.spyOn(Math, 'random');
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(ROWS);
    expect(random).not.toHaveBeenCalled();
    random.mockRestore();
  });

  it('has no random or hard-coded figures in its source, and the stray copy is gone', () => {
    const dir = join(__dirname, '..', '..', 'app', 'api', 'admin', 'monitoring', 'health');
    const src = readFileSync(join(dir, 'route.ts'), 'utf8');
    expect(src).not.toMatch(/Math\.random|99\.9|95\.5/);
    expect(existsSync(join(dir, 'route.ts.new'))).toBe(false);
  });

  it('401 without a session and 403 without the claim', async () => {
    cookie = undefined;
    expect((await GET()).status).toBe(401);
    cookie = 'tok';
    hasSystemAdminPermission.mockResolvedValue(false);
    expect((await GET()).status).toBe(403);
    expect(monitoringHealth).not.toHaveBeenCalled();
  });

  it('500 when the figures cannot be read, rather than inventing them', async () => {
    monitoringHealth.mockRejectedValue(new Error('db down'));
    jest.spyOn(console, 'error').mockImplementation(() => {});
    expect((await GET()).status).toBe(500);
  });
});
