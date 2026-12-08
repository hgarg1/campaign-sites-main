/**
 * The Organization Hierarchy chart on an org's page drew only the org and what
 * sits under it, so a parent set on the hierarchy page never showed. It now
 * draws the ancestors above it (root at the top) and co-owners beside the
 * parent, each linked down to the org.
 */
import { graphOf, withRelatives, type HierarchyOrgNode, type HierarchyRelative } from '@/components/shared/HierarchyGraph';

const node = (id: string, children: HierarchyOrgNode[] = []): HierarchyOrgNode => ({
  id,
  name: id,
  slug: id,
  ownStatus: 'ACTIVE',
  effectiveStatus: 'ACTIVE',
  children,
});
const rel = (id: string): HierarchyRelative => ({ id, name: id, slug: id, ownStatus: 'ACTIVE' });

describe('hierarchy chart: the orgs above the one in view', () => {
  it('draws the parent and its ancestors above the org, root first, each linked down', () => {
    const org = node('campaign', [node('chapter')]);
    const tree = graphOf(org);
    // The hierarchy API lists ancestors closest first.
    const { nodes, links } = withRelatives(tree.nodes, tree.links, org, [rel('state-party'), rel('national-party')], []);
    expect(nodes.map((n) => [n.id, n.level])).toEqual([
      ['national-party', -2],
      ['state-party', -1],
      ['campaign', 0],
      ['chapter', 1],
    ]);
    expect(links).toEqual(
      expect.arrayContaining([
        { parentId: 'state-party', childId: 'campaign', coOwned: false },
        { parentId: 'national-party', childId: 'state-party', coOwned: false },
        { parentId: 'campaign', childId: 'chapter', coOwned: false },
      ]),
    );
  });

  it('draws a co-owner beside the parent with a co-owned link, and an org already shown once', () => {
    const org = node('campaign');
    const tree = graphOf(org);
    const { nodes, links } = withRelatives(tree.nodes, tree.links, org, [rel('party')], [rel('coalition'), rel('party')]);
    expect(nodes.filter((n) => n.level === -1).map((n) => [n.id, n.primaryParentId])).toEqual([
      ['party', 'parent'],
      ['coalition', 'owner'],
    ]);
    expect(links).toContainEqual({ parentId: 'coalition', childId: 'campaign', coOwned: true });
    expect(links.filter((l) => l.parentId === 'party')).toHaveLength(1);
  });

  it('draws just the tree for a root organization', () => {
    const org = node('root', [node('child')]);
    const tree = graphOf(org);
    expect(withRelatives(tree.nodes, tree.links, org, [], [])).toEqual({ nodes: tree.nodes, links: tree.links });
  });
});
