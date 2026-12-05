import { DIRECTIONS, type Direction, type Party } from '@campaignsites/site-spec';
import type { TemplateDef } from '@campaignsites/site-components/src/templates';
import { prisma } from '@/lib/database';

/**
 * PW-106: Template rows hold a SiteSpec skeleton in `sourceCode`
 * ({ kind: 'site-spec-skeleton', specVersion, direction, pages }). The seed
 * migration writes the built-in ones; a row in any other shape is not offered.
 */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

export interface TemplateRow {
  id: string;
  name: string;
  description: string | null;
  thumbnail: string | null;
  category: string;
  tags: string[];
  sourceCode: unknown;
}

export function skeletonOf(row: TemplateRow): TemplateDef | null {
  const src = row.sourceCode;
  if (!isObj(src) || src.kind !== 'site-spec-skeleton' || !Array.isArray(src.pages) || !src.pages.length) return null;
  const direction = (DIRECTIONS as readonly string[]).includes(src.direction as string) ? (src.direction as Direction) : 'modern-minimal';
  return {
    key: row.id as TemplateDef['key'],
    name: row.name,
    description: row.description ?? '',
    category: row.category,
    tags: row.tags,
    direction,
    pages: src.pages as TemplateDef['pages'],
  };
}

const SELECT = { id: true, name: true, description: true, thumbnail: true, category: true, tags: true, sourceCode: true } as const;

/** The public templates the wizard offers, without their page bodies. */
export async function listSiteTemplates() {
  const rows = await prisma.template.findMany({ where: { isPublic: true }, select: SELECT, orderBy: [{ createdAt: 'asc' }, { name: 'asc' }] });
  return rows.flatMap((row) => {
    const t = skeletonOf(row);
    if (!t) return [];
    return [{
      id: row.id,
      name: row.name,
      description: row.description,
      thumbnail: row.thumbnail,
      category: row.category,
      tags: row.tags,
      direction: t.direction,
      pages: t.pages.map((p) => p.title),
    }];
  });
}

/** The org's party, which picks a new site's starting palette. */
export async function orgParty(orgId: string): Promise<Party | undefined> {
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { partyAffiliation: true } });
  return org?.partyAffiliation ?? undefined;
}

export async function loadSiteTemplate(id: string): Promise<TemplateDef | null> {
  const row = await prisma.template.findFirst({ where: { id, isPublic: true }, select: SELECT });
  return row ? skeletonOf(row) : null;
}
