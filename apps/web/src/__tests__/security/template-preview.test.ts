/**
 * @jest-environment node
 *
 * The email template preview posts what the editor has typed; the route only
 * answered GET, so every preview failed with 405. Both now render the template
 * with sample values, and POST may replace the template's own variables.
 */
import { NextRequest } from 'next/server';

const db = { emailTemplate: { findUnique: jest.fn() } };
const renderTemplate = jest.fn(async (_key: string, vars: Record<string, unknown>) => ({
  subject: `Hi ${vars.userName}`,
  htmlContent: `<p>${vars.userName}</p>`,
  textContent: `${vars.userName}`,
  variables: vars,
}));
let allowed = true;
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/require-admin', () => ({
  requireAdmin: jest.fn(async () => (allowed ? { ok: true, userId: 'admin1' } : { ok: false, error: new Response('{}', { status: 403 }) })),
}));
jest.mock('@/lib/email-template-utils', () => ({ renderTemplate: (...a: [string, Record<string, unknown>]) => renderTemplate(...a) }));

import { GET, POST } from '@/app/api/admin/email/templates/[key]/preview/route';

const url = 'https://web.test/api/admin/email/templates/welcome/preview';
const params = { params: { key: 'welcome' } };

beforeEach(() => {
  allowed = true;
  renderTemplate.mockClear();
  db.emailTemplate.findUnique.mockResolvedValue({ name: 'Welcome', description: null, category: 'auth', variables: ['userName', 'supportEmail'], requiredVars: ['userName'] });
});

it('answers POST, using the typed values for the template’s own variables only', async () => {
  const res = await POST(new NextRequest(url, { method: 'POST', body: JSON.stringify({ userName: 'Riley', injected: 'x' }) }), params);
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body).toMatchObject({ subject: 'Hi Riley', html: '<p>Riley</p>', text: 'Riley', metadata: { name: 'Welcome', category: 'auth', description: '' } });
  expect(renderTemplate.mock.calls[0][1]).not.toHaveProperty('injected');
});

it('answers GET with sample values', async () => {
  const res = await GET(new NextRequest(url), params);
  expect((await res.json()).subject).toBe('Hi John Doe');
});

it('is a 404 for an unknown template, and refused without the permission', async () => {
  db.emailTemplate.findUnique.mockResolvedValue(null);
  expect((await GET(new NextRequest(url), params)).status).toBe(404);
  allowed = false;
  expect((await POST(new NextRequest(url, { method: 'POST', body: '{}' }), params)).status).toBe(403);
  expect(renderTemplate).not.toHaveBeenCalled();
});
