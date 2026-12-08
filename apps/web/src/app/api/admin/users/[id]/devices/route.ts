/**
 * GET /api/admin/users/[id]/devices: the phones a user is signed in on in the
 * mobile app. Needs users:read, like the rest of the user page.
 */

import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/require-admin';
import { listSignedInDevices } from '@/lib/mobile-devices';
import { logger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: { id: string } }) {
  const auth = await requireAdmin('system_admin_portal:users:read');
  if (!auth.ok) return auth.error;
  try {
    return NextResponse.json({ devices: await listSignedInDevices(params.id) });
  } catch (error) {
    logger.error('Failed to list a user’s devices', 'mobile-devices', error, { userId: params.id });
    return NextResponse.json({ error: 'Devices could not be loaded. Try again.' }, { status: 500 });
  }
}
