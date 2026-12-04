import { Prisma } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { authorizeWebsiteRequest, type WebsitePermission } from '@/lib/website-access';

export const dynamic = 'force-dynamic';

type Params = { params: { orgId: string; websiteId: string; pageId: string } };

/** Authorizes the website, then finds the page only within that website. */
async function loadPage(params: Params['params'], permission: WebsitePermission) {
  const access = await authorizeWebsiteRequest({
    orgId: params.orgId,
    websiteId: params.websiteId,
    permission,
  });
  if (!access.ok) return { ok: false as const, response: access.response };

  const page = await prisma.page.findFirst({
    where: { id: params.pageId, websiteId: access.website!.id },
  });
  if (!page) {
    return { ok: false as const, response: NextResponse.json({ error: 'Not found' }, { status: 404 }) };
  }
  return { ok: true as const, page };
}

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const result = await loadPage(params, { resource: 'websites', action: 'read' });
    if (!result.ok) return result.response;
    return NextResponse.json(result.page);
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const result = await loadPage(params, { resource: 'websites', action: 'update' });
    if (!result.ok) return result.response;

    const body = await req.json();
    const { path, title } = body ?? {};

    const updated = await prisma.page.update({
      where: { id: result.page.id },
      data: {
        ...(typeof path === 'string' && path && { path }),
        ...(typeof title === 'string' && title && { title }),
      },
    });

    return NextResponse.json(updated);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return NextResponse.json({ error: 'A page with that path already exists' }, { status: 409 });
    }
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const result = await loadPage(params, { resource: 'websites', action: 'update' });
    if (!result.ok) return result.response;

    await prisma.page.delete({ where: { id: result.page.id } });
    return new NextResponse(null, { status: 204 });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
