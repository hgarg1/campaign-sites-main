/**
 * API endpoint to list all available system admin permissions
 * GET /api/admin/rbac/permissions - List all permissions (requires system_admin_portal:rbac:view_permissions)
 */

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { hasSystemAdminPermission } from '@/lib/rbac';
import { getRequestUserId } from '@/lib/request-session';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const userId = await getRequestUserId();
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Check permission to view permissions
    const hasPermission = await hasSystemAdminPermission(userId, 'system_admin_portal:rbac:view_permissions');
    if (!hasPermission) {
      return NextResponse.json(
        { error: 'Insufficient permissions' },
        { status: 403 }
      );
    }

    // Get search/filter parameters
    const { searchParams } = new URL(request.url);
    const search = searchParams.get('search')?.toLowerCase() || '';
    const category = searchParams.get('category') || '';

    // Query all permissions
    let query: any = {};

    if (search) {
      query.OR = [
        { claim: { contains: search, mode: 'insensitive' } },
        { description: { contains: search, mode: 'insensitive' } },
      ];
    }

    if (category) {
      query.category = category;
    }

    const permissions = await prisma.systemAdminPermission.findMany({
      where: query,
      orderBy: [{ category: 'asc' }, { claim: 'asc' }],
    });

    return NextResponse.json(permissions);
  } catch (error) {
    console.error('Failed to fetch permissions:', error);
    return NextResponse.json(
      { error: 'Failed to fetch permissions' },
      { status: 500 }
    );
  }
}
