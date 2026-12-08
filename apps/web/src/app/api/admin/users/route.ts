import { NextRequest, NextResponse } from 'next/server';
import { randomBytes } from 'node:crypto';
import { hashPassword } from '@/lib/password-hash';
import { requireAdmin } from '@/lib/require-admin';
import { listAdminUsers, UserFilterError } from '@/lib/admin-users';
import { setSystemAdminRole } from '@/lib/admin-role-assignment';

export const dynamic = 'force-dynamic';

function positiveInt(value: string | null, fallback: number, max: number): number {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) && n >= 1 ? Math.min(n, max) : fallback;
}

// GET /api/admin/users - List users, filtered and paged in the database.
// Filters: role, status (active|suspended|deleted), search, createdFrom/createdTo,
// lastLoginFrom/lastLoginTo (YYYY-MM-DD), activity (active_week|active_month|dormant).
export async function GET(request: NextRequest) {
  const auth = await requireAdmin('system_admin_portal:users:read');
  if (!auth.ok) return auth.error;

  try {
    const { searchParams } = new URL(request.url);
    const page = positiveInt(searchParams.get('page'), 1, 100_000);
    const pageSize = positiveInt(searchParams.get('pageSize'), 20, 100);
    const result = await listAdminUsers(
      {
        role: searchParams.get('role'),
        status: searchParams.get('status'),
        search: searchParams.get('search'),
        activity: searchParams.get('activity'),
        createdFrom: searchParams.get('createdFrom'),
        createdTo: searchParams.get('createdTo'),
        lastLoginFrom: searchParams.get('lastLoginFrom'),
        lastLoginTo: searchParams.get('lastLoginTo'),
      },
      page,
      pageSize
    );
    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    if (error instanceof UserFilterError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error('Failed to fetch users:', error);
    return NextResponse.json({ error: 'Failed to fetch users' }, { status: 500 });
  }
}

// POST /api/admin/users - Create new system admin user
export async function POST(request: NextRequest) {
  try {
    const { cookies } = await import('next/headers');
    const { parseAndVerifySessionToken } = await import('@/lib/session-auth');
    const { prisma } = await import('@/lib/database');
    const { hasSystemAdminPermission } = await import('@/lib/rbac');
    const { logSystemAdminAction } = await import('@/lib/audit-log');

    // Get authenticated user
    const cookieStore = await cookies();
    const sessionToken = cookieStore.get('campaignsites_session')?.value;
    if (!sessionToken) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const parsedToken = await parseAndVerifySessionToken(sessionToken);
    const userId = parsedToken?.userId;
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Check permission
    const hasPermission = await hasSystemAdminPermission(
      userId,
      'system_admin_portal:users:create'
    );
    if (!hasPermission) {
      await logSystemAdminAction({
        action: 'CREATE_USER_DENIED',
        resourceType: 'User',
        resourceId: 'pending',
        resourceName: 'Create new user',
        performedBy: userId,
        status: 'failure',
        errorMessage: 'Insufficient permissions',
      });

      return NextResponse.json(
        { error: 'Insufficient permissions for system_admin_portal:users:create' },
        { status: 403 }
      );
    }

    const body = await request.json();
    const { email, name, roleId, justification } = body;
    // The account type. The portal's pages admit GLOBAL_ADMIN accounts only, so that
    // is the default for an account made here; what it may do is set by `roleId`.
    const role = body.role ?? 'GLOBAL_ADMIN';

    // Validate input
    if (!email || !name || !roleId || typeof roleId !== 'string') {
      return NextResponse.json({ error: 'email, name, and roleId are required' }, { status: 400 });
    }

    if (!['ADMIN', 'GLOBAL_ADMIN'].includes(role)) {
      return NextResponse.json({ error: 'role must be ADMIN or GLOBAL_ADMIN' }, { status: 400 });
    }

    // Giving the new account its admin role is a role assignment, with that claim.
    if (!(await hasSystemAdminPermission(userId, 'system_admin_portal:rbac:assign_role'))) {
      return NextResponse.json(
        { error: 'Insufficient permissions for system_admin_portal:rbac:assign_role' },
        { status: 403 }
      );
    }

    const adminRole = await prisma.systemAdminRole.findUnique({
      where: { id: roleId },
      select: { id: true, name: true },
    });
    if (!adminRole) {
      return NextResponse.json({ error: 'Role not found' }, { status: 400 });
    }

    if (!justification || typeof justification !== 'string') {
      return NextResponse.json({ error: 'justification is required' }, { status: 400 });
    }

    // Validate email format
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return NextResponse.json({ error: 'Invalid email format' }, { status: 400 });
    }

    // Check if email already exists
    const normalizedEmail = email.trim().toLowerCase();
    const existingUser = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true },
    });

    if (existingUser) {
      await logSystemAdminAction({
        action: 'CREATE_USER_FAILED',
        resourceType: 'User',
        resourceId: normalizedEmail,
        resourceName: `User ${normalizedEmail}`,
        performedBy: userId,
        justification,
        status: 'failure',
        errorMessage: 'Email already exists',
      });

      return NextResponse.json({ error: 'User with this email already exists' }, { status: 409 });
    }

    // A temporary password, returned once to the admin who creates the user. Hashed like every
    // other password (scrypt, lib/password-hash): it was hashed with bcrypt, which login never
    // verified, so the temporary password could not be used.
    const tempPassword = randomBytes(12).toString('base64url');
    const passwordHash = await hashPassword(tempPassword);

    // The account, its SystemAdmin record and its role assignment are made together.
    const { newUser, assignment } = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email: normalizedEmail,
          name: name.trim(),
          role: role as 'ADMIN' | 'GLOBAL_ADMIN',
          passwordHash,
        },
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          createdAt: true,
        },
      });
      const assigned = await setSystemAdminRole(tx, { user: created, roleId: adminRole.id, actorId: userId });
      if (!assigned.ok) throw new Error(assigned.error);
      return { newUser: created, assignment: assigned };
    });

    // Log success
    await logSystemAdminAction({
      action: 'CREATE_USER',
      resourceType: 'User',
      resourceId: newUser.id,
      resourceName: `${newUser.name} (${newUser.email})`,
      performedBy: userId,
      justification,
      status: 'success',
      changes: {
        email: newUser.email,
        name: newUser.name,
        role: newUser.role,
        adminRole: adminRole.name,
      },
    });

    await logSystemAdminAction({
      action: 'ROLE_ASSIGNED',
      resourceType: 'SystemAdminRoleAssignment',
      resourceId: assignment.assignmentId,
      resourceName: `${newUser.name || newUser.email} ← ${adminRole.name}`,
      performedBy: userId,
      justification,
      status: 'success',
    });

    return NextResponse.json(
      {
        message: 'User created successfully',
        data: { ...newUser, adminRole: adminRole.name },
        tempPassword: tempPassword,
        tempPasswordNote: 'User must change this password on first login',
      },
      { status: 201 }
    );
  } catch (error) {
    console.error('Failed to create user:', error);

    // Log error
    const { cookies } = await import('next/headers');
    const { parseAndVerifySessionToken } = await import('@/lib/session-auth');
    const { logSystemAdminAction } = await import('@/lib/audit-log');

    const cookieStore = await cookies();
    const sessionToken = cookieStore.get('campaignsites_session')?.value;
    if (sessionToken) {
      try {
        const parsedToken = await parseAndVerifySessionToken(sessionToken);
        if (parsedToken?.userId) {
          await logSystemAdminAction({
            action: 'CREATE_USER_ERROR',
            resourceType: 'User',
            resourceId: 'unknown',
            resourceName: 'Create user - server error',
            performedBy: parsedToken.userId,
            status: 'failure',
            errorMessage: error instanceof Error ? error.message : 'Unknown error',
          });
        }
      } catch (logError) {
        console.error('Failed to log error:', logError);
      }
    }

    return NextResponse.json({ error: 'Failed to create user' }, { status: 500 });
  }
}
