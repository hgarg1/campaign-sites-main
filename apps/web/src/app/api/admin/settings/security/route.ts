import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { hasSystemAdminPermission } from '@/lib/rbac';
import { prisma } from '@/lib/database';
import { logSystemAdminAction } from '@/lib/audit-log';
import { passwordPolicyRequirementText } from '@/lib/password-policy';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';
import {
  defaultSecurityConfig,
  getSecurityConfig,
  saveSecurityConfig,
  SECURITY_BOUNDS,
  SECURITY_CONFIG_KEY,
  securityConfigInput,
  type SecurityConfig,
} from '@/lib/security-config';

export const dynamic = 'force-dynamic';

/** The rules that hold whatever is set: shown, never configurable. */
const ALWAYS = {
  sessionEndsWhen: ['the password is changed or reset (other devices)', 'the account is suspended', 'the account is deleted'],
  password: ['No space at the start or end'],
};

const EDIT_CLAIMS = ['system_admin_portal:settings:write', 'system_admin_portal:security:write'] as const;

async function view(userId: string, config: SecurityConfig) {
  const row = await prisma.systemConfig.findUnique({ where: { key: SECURITY_CONFIG_KEY }, select: { updatedAt: true, updatedByUserId: true } });
  const by = row?.updatedByUserId
    ? await prisma.user.findUnique({ where: { id: row.updatedByUserId }, select: { name: true, email: true } })
    : null;
  const canEdit = (await Promise.all(EDIT_CLAIMS.map((c) => hasSystemAdminPermission(userId, c)))).every(Boolean);
  return {
    config,
    defaults: defaultSecurityConfig(),
    bounds: SECURITY_BOUNDS,
    requirements: [...passwordPolicyRequirementText(config.password), ...ALWAYS.password],
    always: ALWAYS,
    updatedAt: row?.updatedAt ?? null,
    updatedBy: by ? by.name ?? by.email : null,
    canEdit,
  };
}

/** GET /api/admin/settings/security: the sign-in and password rules in force, with their bounds. */
export async function GET() {
  const auth = await requireAdmin('system_admin_portal:settings:read');
  if (!auth.ok) return auth.error;
  return NextResponse.json(await view(auth.userId, await getSecurityConfig()), { headers: { 'cache-control': 'no-store' } });
}

/**
 * PUT /api/admin/settings/security { config, justification }: change the rules.
 * Needs both settings:write and security:write, a reason, and every value in
 * bounds. Audited with what changed. Takes effect within about 30 seconds on
 * every server (lib/security-config caches it that long).
 */
export async function PUT(request: NextRequest) {
  const auth = await requireAdmin('system_admin_portal:security:write');
  if (!auth.ok) return auth.error;
  if (!(await hasSystemAdminPermission(auth.userId, 'system_admin_portal:settings:write'))) {
    return NextResponse.json({ error: 'Changing security settings needs the settings and security write permissions.' }, { status: 403 });
  }

  const body = (await request.json().catch(() => null)) as { config?: unknown; justification?: unknown } | null;
  const justification = typeof body?.justification === 'string' ? body.justification.trim().slice(0, 1000) : '';
  if (!justification) return NextResponse.json({ error: 'Say why the rules are changing.', code: 'justification' }, { status: 400 });
  const parsed = securityConfigInput.safeParse(body?.config);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return NextResponse.json({ error: issue?.message ?? 'A value is out of range.', field: issue?.path.join('.') ?? null }, { status: 400 });
  }

  const before = await getSecurityConfig();
  const after = await saveSecurityConfig(parsed.data, auth.userId);
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const group of ['password', 'session', 'attempts'] as const) {
    for (const [key, to] of Object.entries(after[group])) {
      const from = (before[group] as Record<string, unknown>)[key];
      if (from !== to) changes[`${group}.${key}`] = { from, to };
    }
  }
  await logSystemAdminAction({
    action: 'SECURITY_SETTINGS_UPDATED',
    resourceType: 'SystemSettings',
    resourceId: SECURITY_CONFIG_KEY,
    resourceName: 'Security settings',
    changes,
    justification,
    performedBy: auth.userId,
    status: 'success',
  });
  publishSoon(topics.admin.settings);
  return NextResponse.json(await view(auth.userId, after));
}
