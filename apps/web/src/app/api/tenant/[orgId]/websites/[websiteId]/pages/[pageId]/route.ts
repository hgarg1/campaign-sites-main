import { Prisma } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { authorizeWebsiteRequest, type WebsitePermission } from '@/lib/website-access';
import { validatePageEdit } from '@/lib/site-editor';
import { recordRename } from '@/lib/page-redirects';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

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

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }

    // PW-115: sections are validated against their schema and variant limits;
    // invalid content is refused, never stored.
    const edit = validatePageEdit(body, result.page);
    if (!edit.ok) return NextResponse.json({ error: 'Some fields need fixing', issues: edit.issues }, { status: 422 });

    const page = result.page;
    const updated = await prisma.$transaction(async (tx) => {
      const saved = await tx.page.update({
        where: { id: page.id },
        data: {
          ...(edit.data.title !== undefined && { title: edit.data.title }),
          ...(edit.data.path !== undefined && { path: edit.data.path }),
          ...(edit.data.content && { content: edit.data.content as Prisma.InputJsonValue }),
          ...(edit.data.seo && { seo: edit.data.seo as Prisma.InputJsonValue }),
        },
      });
      // SEO-44: the old address redirects here once the rename is published.
      if (edit.data.path !== undefined && edit.data.path !== page.path) await recordRename(tx, page.websiteId, page.path, edit.data.path);
      return saved;
    });

    publishSoon(topics.site(page.websiteId).pages);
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
    publishSoon(topics.site(result.page.websiteId).pages);
    return new NextResponse(null, { status: 204 });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
