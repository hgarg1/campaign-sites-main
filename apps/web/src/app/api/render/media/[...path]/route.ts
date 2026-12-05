import { NextRequest, NextResponse } from 'next/server';
import { hasRendererAuth, rendererSecret } from '@campaignsites/provisioning-core';
import { derivativeResponse } from '@/lib/site-media';

export const dynamic = 'force-dynamic';

/** GET /api/render/media/<id>/<ratio>/<fx>-<fy>/<w>.<fmt> (renderer only; PW-114). */
export async function GET(req: NextRequest, { params }: { params: { path: string[] } }) {
  if (!rendererSecret()) return NextResponse.json({ error: 'Renderer access is not configured' }, { status: 503 });
  if (!hasRendererAuth(req.headers.get('authorization'))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    return await derivativeResponse(params.path);
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
