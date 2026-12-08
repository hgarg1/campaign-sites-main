/**
 * @jest-environment node
 *
 * Mobile App Operations' status route says which Expo pipeline settings are
 * configured, yes or no, behind its own claim. The values are credentials and
 * must never appear in the response.
 */
import { NextResponse } from 'next/server';

const requireAdmin = jest.fn();
jest.mock('@/lib/require-admin', () => ({ requireAdmin: (claim: string) => requireAdmin(claim) }));

import { GET } from '@/app/api/admin/mobile/status/route';

const SECRET_TOKEN = 'expo-robot-token-should-never-leak';
const SECRET_HOOK = 'webhook-secret-should-never-leak';

afterEach(() => {
  delete process.env.EXPO_PROJECT_ID;
  delete process.env.EXPO_TOKEN;
  delete process.env.EXPO_WEBHOOK_SECRET;
  jest.clearAllMocks();
});

it('needs system_admin_portal:mobile:read', async () => {
  requireAdmin.mockResolvedValue({ ok: false, error: NextResponse.json({ error: 'Insufficient permissions' }, { status: 403 }) });
  const res = await GET();
  expect(res.status).toBe(403);
  expect(requireAdmin).toHaveBeenCalledWith('system_admin_portal:mobile:read');
});

it('reports each setting as set or not, never its value', async () => {
  requireAdmin.mockResolvedValue({ ok: true, userId: 'admin1' });
  process.env.EXPO_PROJECT_ID = 'a1b2c3d4-project';
  process.env.EXPO_TOKEN = SECRET_TOKEN;
  process.env.EXPO_WEBHOOK_SECRET = '   ';
  const res = await GET();
  const text = await res.text();
  expect(JSON.parse(text)).toEqual({ configured: { projectId: true, token: true, webhookSecret: false } });
  expect(text).not.toContain(SECRET_TOKEN);
  expect(text).not.toContain('a1b2c3d4-project');
});

it('reports nothing configured on a deployment without the settings', async () => {
  requireAdmin.mockResolvedValue({ ok: true, userId: 'admin1' });
  process.env.EXPO_WEBHOOK_SECRET = SECRET_HOOK;
  const body = await (await GET()).json();
  expect(body.configured).toEqual({ projectId: false, token: false, webhookSecret: true });
  expect(JSON.stringify(body)).not.toContain(SECRET_HOOK);
});
