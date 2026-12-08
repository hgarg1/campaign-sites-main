/**
 * @jest-environment node
 *
 * The organization tree every hierarchy view draws (buildOrgTree): children by
 * parent and by ownership alike. An org given an owner while it had no parent
 * once had the ownership and the ancestry but never showed under its owner.
 */
import type { PrismaClient } from '@prisma/client';

jest.mock('@/lib/database', () => ({ prisma: {} }));

import { buildOrgTree } from '@/lib/ancestry';

type Org = { id: string; name: string; parentId: string | null };
type Edge = { parentOrgId: string; childOrgId: string; isPrimary: boolean; status: 'ACTIVE' | 'REMOVED'; addedAt: Date };

/** A fake database holding orgs, their closure table and ownership edges. */
function fakeDb(orgs: Org[], edges: Edge[]): PrismaClient {
  const byId = new Map(orgs.map((o) => [o.id, o]));
  const links = new Map<string, string[]>(); // child -> direct parents
  const add = (child: string, parent: string) => links.set(child, [...(links.get(child) ?? []), parent]);
  for (const o of orgs) if (o.parentId) add(o.id, o.parentId);
  for (const e of edges) if (e.status === 'ACTIVE' && byId.get(e.childOrgId)?.parentId !== e.parentOrgId) add(e.childOrgId, e.parentOrgId);
  // Closure: every ancestor of every org, at its shortest depth.
  const closure: Array<{ ancestorId: string; descendantId: string; depth: number }> = [];
  for (const o of orgs) {
    const best = new Map<string, number>([[o.id, 0]]);
    const queue = [o.id];
    while (queue.length) {
      const id = queue.shift()!;
      for (const p of links.get(id) ?? []) {
        if (!best.has(p)) {
          best.set(p, best.get(id)! + 1);
          queue.push(p);
        }
      }
    }
    for (const [a, depth] of best) closure.push({ ancestorId: a, descendantId: o.id, depth });
  }
  const shape = (o: Org) => ({ ...o, slug: o.id, partyAffiliation: null, ownStatus: 'ACTIVE', canCreateChildren: false, setupCompletedAt: null });
  return {
    organization: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => (byId.has(where.id) ? shape(byId.get(where.id)!) : null)),
      findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.map((id) => shape(byId.get(id)!))),
    },
    organizationAncestry: {
      findMany: jest.fn(async ({ where }: { where: { ancestorId?: string; descendantId?: string } }) =>
        closure
          .filter((r) => r.depth > 0 && (where.ancestorId ? r.ancestorId === where.ancestorId : r.descendantId === where.descendantId))
          .sort((a, b) => a.depth - b.depth)
          .map((r) => ({ ...r, ancestor: shape(byId.get(r.ancestorId)!), descendant: shape(byId.get(r.descendantId)!) })),
      ),
    },
    organizationOwnership: {
      findMany: jest.fn(async ({ where }: { where: { childOrgId: { in: string[] } } }) =>
        edges.filter((e) => e.status === 'ACTIVE' && where.childOrgId.in.includes(e.childOrgId)).sort((a, b) => a.addedAt.getTime() - b.addedAt.getTime()),
      ),
    },
  } as unknown as PrismaClient;
}

const names = (node: { children: Array<{ id: string }> }) => node.children.map((c) => c.id).sort();

describe('buildOrgTree', () => {
  it('shows an org under the owner it was given without a parentId', async () => {
    const db = fakeDb(
      [
        { id: 'party', name: 'State party', parentId: null },
        { id: 'delacroix', name: 'Delacroix-Byrne for Congress', parentId: null },
      ],
      [{ parentOrgId: 'party', childOrgId: 'delacroix', isPrimary: true, status: 'ACTIVE', addedAt: new Date(1) }],
    );
    const tree = await buildOrgTree('party', db);
    expect(names(tree!)).toEqual(['delacroix']);
    expect(tree!.children[0].primaryParentId).toBe('party');
  });

  it('shows a co-owned org under each owner, and marks which parent is its main one', async () => {
    const db = fakeDb(
      [
        { id: 'root', name: 'Coalition', parentId: null },
        { id: 'a', name: 'County A', parentId: 'root' },
        { id: 'b', name: 'County B', parentId: 'root' },
        { id: 'shared', name: 'Joint campaign', parentId: 'a' },
      ],
      [
        { parentOrgId: 'a', childOrgId: 'shared', isPrimary: true, status: 'ACTIVE', addedAt: new Date(1) },
        { parentOrgId: 'b', childOrgId: 'shared', isPrimary: false, status: 'ACTIVE', addedAt: new Date(2) },
      ],
    );
    const tree = await buildOrgTree('root', db);
    const a = tree!.children.find((c) => c.id === 'a')!;
    const b = tree!.children.find((c) => c.id === 'b')!;
    expect(names(a)).toEqual(['shared']);
    expect(names(b)).toEqual(['shared']);
    expect(b.children[0].primaryParentId).toBe('a'); // co-owned under b
  });

  it('ignores an owner that has been removed, and lists a child once per parent', async () => {
    const db = fakeDb(
      [
        { id: 'p', name: 'Parent', parentId: null },
        { id: 'c', name: 'Child', parentId: 'p' },
        { id: 'gone', name: 'Former owner', parentId: null },
      ],
      [
        { parentOrgId: 'p', childOrgId: 'c', isPrimary: true, status: 'ACTIVE', addedAt: new Date(1) },
        { parentOrgId: 'gone', childOrgId: 'c', isPrimary: false, status: 'REMOVED', addedAt: new Date(2) },
      ],
    );
    expect(names((await buildOrgTree('p', db))!)).toEqual(['c']);
    expect(names((await buildOrgTree('gone', db))!)).toEqual([]);
  });
});
