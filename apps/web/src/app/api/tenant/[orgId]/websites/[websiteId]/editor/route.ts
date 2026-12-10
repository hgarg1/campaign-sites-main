import { NextRequest, NextResponse } from 'next/server';
import { PARTIES, knownComponents, type Party } from '@campaignsites/site-spec';
import { PARTY_LOOKS } from '@campaignsites/site-components/src/theme/parties';
import { prisma } from '@/lib/database';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { applySiteDesignLock, resolveSiteDesignLock, unavailableComponents } from '@campaignsites/provisioning-core';
import { orgParty } from '@/lib/site-templates';

export const dynamic = 'force-dynamic';

type Params = { params: { orgId: string; websiteId: string } };
const KNOWN = new Set(knownComponents());
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** PW-115: everything the section editor loads in one request. */
export async function GET(_req: NextRequest, { params }: Params) {
  const access = await authorizeWebsiteRequest({ orgId: params.orgId, websiteId: params.websiteId, permission: { resource: 'websites', action: 'read' } });
  if (!access.ok) return access.response;
  const website = access.website!;
  try {
    const [pages, lock, orgPartyValue, unavailable] = await Promise.all([
      prisma.page.findMany({ where: { websiteId: website.id }, select: { id: true, path: true, title: true, content: true, seo: true }, orderBy: { path: 'asc' } }),
      resolveSiteDesignLock(params.orgId),
      orgParty(params.orgId),
      // ADD-13: sections scoped to other organizations are not offered (release creation refuses them too).
      // Only keys this build draws, which the editor's own bundle names anyway: never another
      // organization's component that has not shipped.
      unavailableComponents(website.organizationId).then((keys) => keys.filter((k) => KNOWN.has(k))),
    ]);
    const draft = isObj(website.siteDraft) ? website.siteDraft : {};
    const draftParty = isObj(draft.site) && (PARTIES as readonly string[]).includes(draft.site.party as string) ? (draft.site.party as Party) : undefined;
    const party = draftParty ?? orgPartyValue ?? 'NONPARTISAN';
    const theme = applySiteDesignLock((isObj(draft.theme) ? draft.theme : PARTY_LOOKS[party].theme) as Obj, lock);
    return NextResponse.json({
      website: { id: website.id, name: website.name, slug: website.slug },
      draft: { ...draft, theme },
      pages,
      lock,
      mediaBase: `/api/tenant/${params.orgId}/websites/${website.id}/media/file`,
      unavailable,
    });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
