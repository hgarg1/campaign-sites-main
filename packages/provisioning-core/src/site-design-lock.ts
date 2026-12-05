import { z } from 'zod';
import { DIRECTIONS, type Direction, type ThemeInput } from '@campaignsites/site-spec';
import { prisma } from '@campaignsites/database';

/**
 * PW-106/PW-115: a parent org can lock the campaign sites of every org below
 * it to one design direction and, optionally, its brand colors. The setting
 * lives in the parent's `branding.siteDesign`; the nearest ancestor with a lock
 * wins. A lock never applies to the org that set it, only to its descendants.
 *
 * Enforced when a site is created, when the editor saves the theme, and when a
 * release is built, so an old draft cannot slip past a lock set later.
 */

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
export const siteDesignSetting = z
  .object({
    lockChildren: z.boolean(),
    direction: z.enum(DIRECTIONS).optional(),
    brand: hex.optional(),
    accent: hex.optional(),
  })
  .strict()
  .refine((s) => !s.lockChildren || s.direction || s.brand || s.accent, 'Choose what to lock');
export type SiteDesignSetting = z.infer<typeof siteDesignSetting>;

export interface SiteDesignLock {
  direction?: Direction;
  brand?: string;
  accent?: string;
  sourceOrgId: string;
  sourceOrgName: string;
}

export function readSetting(branding: unknown): SiteDesignSetting | null {
  const raw = (branding as Record<string, unknown> | null)?.siteDesign;
  const parsed = siteDesignSetting.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** The lock that applies to an org's sites, from its nearest locking ancestor, or null. */
export async function resolveSiteDesignLock(orgId: string): Promise<SiteDesignLock | null> {
  const ancestors = await prisma.organizationAncestry.findMany({
    where: { descendantId: orgId, depth: { gt: 0 } },
    orderBy: { depth: 'asc' },
    select: { ancestorId: true },
  });
  if (!ancestors.length) return null;
  const orgs = await prisma.organization.findMany({
    where: { id: { in: ancestors.map((a) => a.ancestorId) } },
    select: { id: true, name: true, branding: true },
  });
  const byId = new Map(orgs.map((o) => [o.id, o]));
  for (const { ancestorId } of ancestors) {
    const org = byId.get(ancestorId);
    const setting = org ? readSetting(org.branding) : null;
    if (org && setting?.lockChildren) {
      return {
        ...(setting.direction ? { direction: setting.direction } : {}),
        ...(setting.brand ? { brand: setting.brand } : {}),
        ...(setting.accent ? { accent: setting.accent } : {}),
        sourceOrgId: org.id,
        sourceOrgName: org.name,
      };
    }
  }
  return null;
}

/** The theme with locked values applied. */
export function applySiteDesignLock<T extends Partial<ThemeInput>>(theme: T, lock: SiteDesignLock | null): T {
  if (!lock) return theme;
  return {
    ...theme,
    ...(lock.direction ? { direction: lock.direction } : {}),
    ...(lock.brand ? { brand: lock.brand } : {}),
    ...(lock.accent ? { accent: lock.accent } : {}),
  };
}

/** Theme fields an edit tried to change against the lock (for a clear 409 in the editor). */
export function lockedThemeChanges(theme: Partial<ThemeInput>, lock: SiteDesignLock | null): string[] {
  if (!lock) return [];
  return (['direction', 'brand', 'accent'] as const).filter((k) => lock[k] && theme[k] && theme[k]!.toLowerCase() !== lock[k]!.toLowerCase());
}
