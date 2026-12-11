/**
 * ADD-13: who may use a component. Every catalogue component may be used by
 * everyone, except one a platform admin scoped (CatalogComponent, SCOPED):
 * only an organization with an entitlement for it, or a descendant of one
 * whose entitlement includes descendants. Promoting it to the catalogue
 * deletes its entitlements (lib/addition-staff.ts), and it is everyone's.
 *
 * A key is `type.variant` (site-spec catalogue.ts); a scoped key without a
 * dot covers every variant of the type.
 *
 * A6: a component built for an addition is everyone's to wait for until its
 * first use is signed off, so neither the editor nor a build can put it on a
 * site before a platform admin has seen it work.
 */
import { isScopableComponent, specComponents, type SpecIssue } from '@campaignsites/site-spec';
import { prisma, type Prisma } from '@campaignsites/database';

/** The client to read with: a transaction's, so a scoping lock held there covers the reads (ADD-22). */
export type EntitlementDb = Pick<Prisma.TransactionClient, 'catalogComponent' | 'additionRequest' | 'organizationAncestry' | 'website'>;

export type ComponentAccess = (key: string) => boolean;

/**
 * The component keys this organization may not use (usually none):
 *   - one scoped to other organizations;
 *   - A6: one built for an addition whose first use no platform admin has
 *     signed off yet, for everyone, whatever its scope, except where `allow`
 *     names it (that addition's own preview, and its fit).
 * A standard component (site-spec STANDARD_COMPONENTS) is never withheld.
 */
export async function unavailableComponents(organizationId: string, opts: { allow?: string | null } = {}, db: EntitlementDb = prisma): Promise<string[]> {
  const built = (
    await db.catalogComponent.findMany({
      select: { key: true, scope: true, entitlements: { select: { organizationId: true, includeDescendants: true } } },
    })
  ).filter((c) => isScopableComponent(c.key));
  if (!built.length) return [];
  const signed = new Set(
    (
      await db.additionRequest.findMany({
        where: { componentKey: { in: built.map((c) => c.key) }, signedOffAt: { not: null } },
        select: { componentKey: true },
        distinct: ['componentKey'],
      })
    ).map((r) => r.componentKey),
  );
  const scoped = built.filter((c) => c.scope === 'SCOPED');
  const ancestors = scoped.length
    ? new Set((await db.organizationAncestry.findMany({ where: { descendantId: organizationId, depth: { gt: 0 } }, select: { ancestorId: true } })).map((r) => r.ancestorId))
    : new Set<string>();
  const out = new Set<string>();
  for (const c of built) {
    if (c.key === opts.allow) continue;
    if (!signed.has(c.key)) {
      out.add(c.key);
      continue;
    }
    if (c.scope === 'SCOPED' && !c.entitlements.some((e) => e.organizationId === organizationId || (e.includeDescendants && ancestors.has(e.organizationId)))) out.add(c.key);
  }
  return [...out].sort();
}

/** Whether a key is among `unavailable` (a key without a dot covers its whole type). */
export function isUnavailable(unavailable: ReadonlyArray<string>, key: string): boolean {
  return unavailable.includes(key) || unavailable.includes(key.split('.')[0]);
}

/** What this organization may use. Cheap when nothing is scoped (the common case). */
export async function componentAccess(organizationId: string, opts: { allow?: string | null } = {}, db: EntitlementDb = prisma): Promise<ComponentAccess> {
  const denied = await unavailableComponents(organizationId, opts, db);
  if (!denied.length) return () => true;
  return (key) => !isUnavailable(denied, key);
}

/** The components a spec uses that its website's organization may not. */
export async function unentitledComponentIssues(websiteId: string, spec: unknown, opts: { allow?: string | null } = {}, db: EntitlementDb = prisma): Promise<SpecIssue[]> {
  const keys = specComponents(spec);
  if (!keys.length) return [];
  const site = await db.website.findUnique({ where: { id: websiteId }, select: { organizationId: true } });
  if (!site) return [];
  const may = await componentAccess(site.organizationId, opts, db);
  return keys
    .filter((k) => !may(k))
    .map((k) => ({ severity: 'error' as const, path: 'pages', message: `The “${k}” section is not available to this organization.` }));
}
