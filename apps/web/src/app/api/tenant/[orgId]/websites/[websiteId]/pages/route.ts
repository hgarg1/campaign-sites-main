import { Prisma } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

type Params = { params: { orgId: string; websiteId: string } };

export async function GET(_req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({
    orgId: params.orgId,
    websiteId: params.websiteId,
    permission: { resource: 'websites', action: 'read' },
  });
  if (!access.ok) return access.response;

  try {
    const pages = await prisma.page.findMany({
      where: { websiteId: access.website!.id },
      orderBy: { createdAt: 'asc' },
    });

    return NextResponse.json({ data: pages });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function POST(req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({
    orgId: params.orgId,
    websiteId: params.websiteId,
    permission: { resource: 'websites', action: 'update' },
  });
  if (!access.ok) return access.response;

  try {
    const body = await req.json();
    const { path, title } = body ?? {};

    if (typeof path !== 'string' || !path || typeof title !== 'string' || !title) {
      return NextResponse.json({ error: 'path and title required' }, { status: 400 });
    }

    const page = await prisma.page.create({
      data: { path, title, content: {}, websiteId: access.website!.id },
    });

    publishSoon(topics.site(access.website!.id).pages);
    return NextResponse.json(page, { status: 201 });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return NextResponse.json({ error: 'A page with that path already exists' }, { status: 409 });
    }
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
