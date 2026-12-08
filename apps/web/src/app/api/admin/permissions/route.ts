/**
 * API endpoint to resolve system admin permissions
 * GET /api/admin/permissions - Returns all available system permissions that the admin can manage
 */

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { hasSystemAdminPermission, resolveSystemAdminPermissions } from '@/lib/rbac';
import { getRequestUserId } from '@/lib/request-session';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const userId = await getRequestUserId();
    if (!userId) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401 }
      );
    }

    // Resolve the user's permissions
    const permissions = await resolveSystemAdminPermissions(userId);
    
    return NextResponse.json(permissions);
  } catch (error) {
    console.error('Permission fetch failed:', error);
    return NextResponse.json(
      { error: 'Failed to fetch permissions' },
      { status: 500 }
    );
  }
}

