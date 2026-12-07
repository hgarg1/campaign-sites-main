/**
 * Global admins: the people with full access to the admin portal (User.role
 * GLOBAL_ADMIN, a SystemAdmin record and the Global_Admin role).
 *
 *   pnpm --filter @campaignsites/web admins -- list
 *   pnpm --filter @campaignsites/web admins -- grant <email> --name "<name>" --password-file <path> [--apply]
 *   pnpm --filter @campaignsites/web admins -- remove <email> [--transfer-to <email>] [--apply]
 *
 * Dry run unless --apply. Needs DATABASE_URL.
 *
 * grant: sets up the Global_Admin role and the portal's permission claims if
 * they are missing, then makes the person a global admin. A new account gets
 * a random password, written to --password-file (never printed), and must
 * change it at first sign-in.
 *
 * remove: hands the person's organization memberships to --transfer-to
 * (keeping the stronger role where both are members), deletes their SystemAdmin
 * record (its role assignments, delegations and overrides go with it) and
 * deletes the account (passkeys, notification settings and memberships
 * cascade). Refuses to remove the last active global admin.
 */

import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prisma } from '../lib/database';
import { hashPassword } from '../lib/password-hash';

const args = process.argv.slice(2).filter((a) => a !== '--');
const apply = args.includes('--apply');
const flag = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const [cmd, rawEmail] = args;
const email = rawEmail?.trim().toLowerCase();
const say = (s: string) => console.log(apply ? s : `[dry run] ${s}`);

const ROLE_RANK: Record<string, number> = { MEMBER: 0, ADMIN: 1, OWNER: 2 };

async function list() {
  const admins = await prisma.user.findMany({
    where: { role: { in: ['ADMIN', 'GLOBAL_ADMIN'] } },
    select: { id: true, email: true, role: true, suspendedAt: true, deletedAt: true, passwordChangedAt: true },
    orderBy: { email: 'asc' },
  });
  const records = await prisma.systemAdmin.findMany({ select: { userId: true, isActive: true, roleAssignments: { select: { role: { select: { name: true } } } } } });
  const byUser = new Map(records.map((r) => [r.userId, r]));
  if (admins.length === 0) console.log('No admin accounts.');
  for (const a of admins) {
    const r = byUser.get(a.id);
    const roles = r ? r.roleAssignments.map((x) => x.role.name).join(', ') || 'no portal role' : 'no portal record';
    const state = a.deletedAt ? 'deleted' : a.suspendedAt ? 'suspended' : r && !r.isActive ? 'portal inactive' : 'active';
    console.log(`${a.email}\t${a.role}\t${roles}\t${state}${a.passwordChangedAt ? '' : '\tmust change password'}`);
  }
}

/** The Global_Admin role with the wildcard claim, and every claim the portal defines. */
async function ensureGlobalAdminRole() {
  const role = await prisma.systemAdminRole.findUnique({ where: { name: 'Global_Admin' } });
  const claimsFile = JSON.parse(readFileSync(join(process.cwd(), 'public', 'system-admin-portal-claims.json'), 'utf8'));
  const claims: Array<{ claim: string; description: string; type: string; category: string }> = [];
  for (const [category, value] of Object.entries<{ claims?: Array<{ claim: string; description: string; type: string }> }>(claimsFile.claims.system_admin_portal.categories)) {
    for (const c of value.claims ?? []) claims.push({ ...c, category });
  }
  const existing = new Set((await prisma.systemAdminPermission.findMany({ select: { claim: true } })).map((p) => p.claim));
  const missing = claims.filter((c) => !existing.has(c.claim));
  if (role && existing.has('system_admin_portal:*') && missing.length === 0) return role;
  say(`set up the Global_Admin role${missing.length ? ` and ${missing.length} permission claims` : ''}`);
  if (!apply) return role;
  for (const c of missing) {
    await prisma.systemAdminPermission.create({
      data: { claim: c.claim, description: c.description, category: c.category, action: c.type, operationType: c.type === 'READ' ? 'READ' : 'WRITE' },
    });
  }
  const ensured = await prisma.systemAdminRole.upsert({
    where: { name: 'Global_Admin' },
    update: {},
    create: { name: 'Global_Admin', description: 'Full system administrator with all permissions', isBuiltIn: true },
  });
  const wildcard = await prisma.systemAdminPermission.upsert({
    where: { claim: 'system_admin_portal:*' },
    update: {},
    create: { claim: 'system_admin_portal:*', description: 'Full access to all system admin portal features', category: 'system_admin_portal', action: '*', operationType: 'ALL' },
  });
  await prisma.systemAdminRolePermission.upsert({
    where: { roleId_permissionId: { roleId: ensured.id, permissionId: wildcard.id } },
    update: {},
    create: { roleId: ensured.id, permissionId: wildcard.id },
  });
  return ensured;
}

async function grant() {
  const name = flag('--name')?.trim();
  const passwordFile = flag('--password-file');
  if (!email || !name) throw new Error('grant needs <email> and --name');
  const role = await ensureGlobalAdminRole();
  let user = await prisma.user.findUnique({ where: { email }, select: { id: true, role: true, name: true } });
  if (!user) {
    if (!passwordFile) throw new Error('A new account needs --password-file <path> for its first password');
    say(`create ${email} as GLOBAL_ADMIN; its first password goes to ${passwordFile}`);
    if (apply) {
      // Meets the password policy: upper, lower, digit, symbol.
      const password = `Ga-${randomBytes(18).toString('base64url')}7x!`;
      user = await prisma.user.create({
        data: { email, name, role: 'GLOBAL_ADMIN', passwordHash: await hashPassword(password), passwordChangedAt: null },
        select: { id: true, role: true, name: true },
      });
      writeFileSync(passwordFile, JSON.stringify({ email, password, note: 'Must be changed at first sign-in.', at: new Date().toISOString() }, null, 2) + '\n', { mode: 0o600 });
    }
  } else if (user.role !== 'GLOBAL_ADMIN') {
    say(`raise ${email} from ${user.role} to GLOBAL_ADMIN`);
    if (apply) await prisma.user.update({ where: { id: user.id }, data: { role: 'GLOBAL_ADMIN' } });
  }
  if (!apply || !user || !role) return;
  const record = await prisma.systemAdmin.upsert({
    where: { userId: user.id },
    update: { email, isActive: true },
    create: { userId: user.id, email, name },
  });
  const assigned = await prisma.systemAdminRoleAssignment.findFirst({ where: { adminId: record.id, roleId: role.id } });
  if (!assigned) await prisma.systemAdminRoleAssignment.create({ data: { adminId: record.id, roleId: role.id, assignedBy: user.id } });
  console.log(`${email} is a global admin.`);
}

async function remove() {
  if (!email) throw new Error('remove needs <email>');
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true, role: true } });
  if (!user) {
    console.log(`${email}: no such account`);
    return;
  }
  const others = await prisma.user.count({ where: { role: 'GLOBAL_ADMIN', deletedAt: null, suspendedAt: null, NOT: { id: user.id } } });
  if (others === 0) throw new Error(`Refusing: ${email} is the last active global admin. Grant someone else first.`);

  const to = flag('--transfer-to')?.trim().toLowerCase();
  const memberships = await prisma.organizationMember.findMany({
    where: { userId: user.id },
    select: { id: true, role: true, customRoleId: true, organizationId: true, organization: { select: { name: true } } },
  });
  if (memberships.length && !to) throw new Error(`${email} belongs to ${memberships.length} organization(s); pass --transfer-to <email> to hand them over`);
  const target = to ? await prisma.user.findUnique({ where: { email: to }, select: { id: true } }) : null;
  if (to && !target) throw new Error(`--transfer-to ${to}: no such account`);

  for (const m of memberships) {
    const theirs = await prisma.organizationMember.findFirst({ where: { organizationId: m.organizationId, userId: target!.id }, select: { id: true, role: true } });
    if (!theirs) {
      say(`${m.organization.name}: ${to} joins as ${m.role}`);
      if (apply) await prisma.organizationMember.update({ where: { id: m.id }, data: { userId: target!.id } });
    } else if (ROLE_RANK[m.role] > ROLE_RANK[theirs.role]) {
      say(`${m.organization.name}: ${to} goes from ${theirs.role} to ${m.role}`);
      if (apply) await prisma.organizationMember.update({ where: { id: theirs.id }, data: { role: m.role } });
    } else {
      say(`${m.organization.name}: ${to} is already ${theirs.role}`);
    }
  }
  say(`delete ${email}'s admin-portal record and account`);
  if (!apply) return;
  await prisma.$transaction([prisma.systemAdmin.deleteMany({ where: { userId: user.id } }), prisma.user.delete({ where: { id: user.id } })]);
  console.log(`${email} removed.`);
}

const commands: Record<string, () => Promise<void>> = { list, grant, remove };
(commands[cmd ?? ''] ?? (async () => {
  console.error('Usage: admins -- list | grant <email> --name "<name>" --password-file <path> | remove <email> [--transfer-to <email>]  [--apply]');
  process.exitCode = 2;
}))()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
