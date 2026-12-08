'use client';

import { useState, useCallback, useEffect } from 'react';
import ReactFlow, {
  Node,
  Edge,
  useNodesState,
  useEdgesState,
  Background,
  Controls,
  MiniMap,
} from 'reactflow';
import 'reactflow/dist/style.css';
import { OrganizationNodeModal } from './OrganizationNodeModal';

export interface HierarchyOrgNode {
  id: string;
  name: string;
  slug: string;
  ownStatus: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
  effectiveStatus: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
  children: HierarchyOrgNode[];
  memberCount?: number;
  websiteCount?: number;
  setupCompletedAt?: string | null;
  partyAffiliation?: string | null;
  /** The org's main parent; under any other parent it is a co-owned child. */
  primaryParentId?: string | null;
}

export interface HierarchyGraphProps {
  org: HierarchyOrgNode;
  onHierarchyChange?: () => Promise<void> | void;
  editable?: boolean;
}

interface OrgNodeData {
  label: string;
  status: string;
  org: HierarchyOrgNode;
}

const nodeStyle = {
  padding: '12px 16px',
  borderRadius: '8px',
  fontSize: '13px',
  fontWeight: 600,
  border: '2px solid',
  cursor: 'pointer',
  transition: 'all 0.2s',
};

const getNodeColor = (status: string) => {
  switch (status) {
    case 'ACTIVE':
      return { bg: '#10b981', border: '#059669', text: 'white' };
    case 'SUSPENDED':
      return { bg: '#f59e0b', border: '#d97706', text: 'white' };
    case 'DEACTIVATED':
      return { bg: '#ef4444', border: '#dc2626', text: 'white' };
    default:
      return { bg: '#6b7280', border: '#4b5563', text: 'white' };
  }
};

function OrganizationNode({ data }: { data: OrgNodeData }) {
  const colors = getNodeColor(data.status);
  return (
    <div
      style={{
        ...nodeStyle,
        backgroundColor: colors.bg,
        borderColor: colors.border,
        color: colors.text,
      }}
      // Elevation rather than scale — these nodes carry an org name and two
      // counts, and scaling resampled all of it on hover.
      className="shadow-floating transition-shadow duration-base ease-enter hover:shadow-overlay"
    >
      <div className="font-bold">{data.label}</div>
      {(data.org.memberCount !== undefined || data.org.websiteCount !== undefined) && (
        <div className="text-xs opacity-90 mt-1">
          {data.org.memberCount ?? 0} members • {data.org.websiteCount ?? 0} sites
        </div>
      )}
    </div>
  );
}

interface GraphLink {
  parentId: string;
  childId: string;
  /** The child's main parent is another org: this parent co-owns it. */
  coOwned: boolean;
}

/**
 * The tree as a graph: each org once, at the shallowest level it is reached,
 * and one link per parent and child. An org with several owners appears under
 * each of them in the tree, but is one box here with a line from each owner.
 */
function graphOf(root: HierarchyOrgNode): { nodes: Array<HierarchyOrgNode & { level: number }>; links: GraphLink[] } {
  const nodes = new Map<string, HierarchyOrgNode & { level: number }>();
  const links = new Map<string, GraphLink>();
  const queue: Array<{ node: HierarchyOrgNode; level: number }> = [{ node: root, level: 0 }];
  nodes.set(root.id, { ...root, level: 0 });
  while (queue.length) {
    const { node, level } = queue.shift()!;
    for (const child of node.children) {
      const key = `${node.id}-${child.id}`;
      if (!links.has(key)) {
        links.set(key, { parentId: node.id, childId: child.id, coOwned: !!child.primaryParentId && child.primaryParentId !== node.id });
      }
      if (!nodes.has(child.id)) {
        nodes.set(child.id, { ...child, level: level + 1 });
        queue.push({ node: child, level: level + 1 });
      }
    }
  }
  return { nodes: [...nodes.values()], links: [...links.values()] };
}

// Lay the orgs out in rows by level.
function layoutNodes(nodes: Array<HierarchyOrgNode & { level: number }>): Record<string, { x: number; y: number }> {
  const positions: Record<string, { x: number; y: number }> = {};
  const levelCounts: Record<number, number> = {};
  for (const node of nodes) {
    const index = levelCounts[node.level] ?? 0;
    levelCounts[node.level] = index + 1;
    positions[node.id] = { x: index * 280, y: node.level * 120 };
  }
  return positions;
}

export function HierarchyGraph({ org, onHierarchyChange, editable = false }: HierarchyGraphProps) {
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);
  const [selectedNode, setSelectedNode] = useState<HierarchyOrgNode | null>(null);
  const [showNodeModal, setShowNodeModal] = useState(false);

  useEffect(() => {
    const { nodes: flatOrgs, links } = graphOf(org);
    const positions = layoutNodes(flatOrgs);

    const newNodes: Node<OrgNodeData>[] = flatOrgs.map((orgNode) => ({
      id: orgNode.id,
      data: {
        label: orgNode.name,
        status: orgNode.ownStatus,
        org: orgNode,
      },
      position: positions[orgNode.id],
      type: 'default',
      style: {
        width: 'auto',
        height: 'auto',
        background: 'none',
        border: 'none',
        padding: 0,
      },
    }));

    // The main parent's line is solid and moving; a co-owner's is dashed and still.
    const newEdges: Edge[] = links.map((link) => ({
      id: `${link.parentId}-${link.childId}`,
      source: link.parentId,
      target: link.childId,
      animated: !link.coOwned,
      ...(link.coOwned ? { label: 'co-owner', style: { strokeDasharray: '6 4' } } : {}),
    }));

    setNodes(newNodes);
    setEdges(newEdges);
  }, [org, setNodes, setEdges]);

  const handleNodeClick = useCallback(
    (_: any, node: Node<OrgNodeData>) => {
      setSelectedNode(node.data.org);
      setShowNodeModal(true);
    },
    []
  );

  return (
    <div className="w-full h-full relative bg-gray-50 rounded-lg">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeClick={handleNodeClick}
        fitView
      >
        <Background />
        <Controls />
        <MiniMap />
      </ReactFlow>

      {showNodeModal && selectedNode && (
        <OrganizationNodeModal
          org={selectedNode}
          isOpen={showNodeModal}
          onClose={() => setShowNodeModal(false)}
        />
      )}
    </div>
  );
}
