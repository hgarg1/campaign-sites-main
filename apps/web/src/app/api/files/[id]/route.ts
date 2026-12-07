import { NextRequest, NextResponse } from 'next/server';
import { authorizeFileDownload, downloadHeaders } from '@/lib/stored-file-access';

export const dynamic = 'force-dynamic';

/**
 * PW-307: GET /api/files/{id} — a private upload (`stored-file:{id}`), as an
 * attachment, to its organization's owners and to admins with the right
 * permission. See lib/stored-file-access.ts.
 */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const access = await authorizeFileDownload(params.id);
  if (!access.ok) {
    return NextResponse.json(
      {
        error:
          access.status === 401 ? 'Not authenticated' : access.status === 403 ? 'This file was flagged by the malware scan and cannot be downloaded.' : 'Not found',
      },
      { status: access.status, headers: { 'Cache-Control': 'private, no-store' } },
    );
  }
  return new NextResponse(Buffer.from(access.file.data), { status: 200, headers: downloadHeaders(access.file) });
}
