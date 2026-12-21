'use client';

import React, { useCallback, useState, useEffect, useMemo, useRef } from 'react';
import ReactFlow, {
  Node,
  Edge,
  Controls,
  Background,
  MiniMap,
  useNodesState,
  useEdgesState,
  addEdge,
  Connection,
  useReactFlow,
} from 'reactflow';
import 'reactflow/dist/style.css';
import { motion } from 'framer-motion';
import { ConfirmationModal } from '@/components/shared/ConfirmationModal';
import { useSystemAdminPermissions } from '@/hooks/use-system-admin-permissions';

interface AdminHierarchyGraphProps {
  initialNodes: Node[];
  initialEdges: Edge[];
  onSave?: (edges: Edge[], justification: string) => Promise<void>;
  /** Whether the graph has unsaved changes (the page holds changes made elsewhere meanwhile). */
  onDirtyChange?: (dirty: boolean) => void;
}

export function AdminHierarchyGraph({
  initialNodes,
  initialEdges,
  onSave,
  onDirtyChange,
}: AdminHierarchyGraphProps) {
  const [nodes, setNodes, onNodesChange] = useNodesState(initialNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges);
  const [hasChanges, setHasChanges] = useState(false);
  useEffect(() => {
    onDirtyChange?.(hasChanges);
  }, [hasChanges, onDirtyChange]);
  const [justification, setJustification] = useState('');
  const [showSaveModal, setShowSaveModal] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const { fitView } = useReactFlow();
  const { hasPermission } = useSystemAdminPermissions();

  const canSaveHierarchy = hasPermission('system_admin_portal:rbac:hierarchy');

  // Track if graph has been modified
  const onConnect = useCallback(
    (connection: Connection) => {
      setEdges((eds) => addEdge(connection, eds));
      setHasChanges(true);
    },
    [setEdges]
  );

  const onEdgesDelete = useCallback(
    (deletedEdges: Edge[]) => {
      setHasChanges(true);
    },
    []
  );

  // Auto-fit on initial load
  useEffect(() => {
    fitView();
  }, [fitView]);

  // LIVE-19: a change made elsewhere (the page passes the new hierarchy) is taken in place while
  // nothing is edited here: no remount, so pan, zoom, focus and where nodes were dragged stay. A
  // new admin appears where the server placed it. Under edits it waits (the page offers it).
  const seed = useMemo(
    () =>
      JSON.stringify({
        n: initialNodes.map((n) => [n.id, n.type ?? null, n.data ?? null]),
        e: initialEdges.map((e) => [e.id, e.source, e.target]),
      }),
    [initialNodes, initialEdges],
  );
  const applied = useRef(seed);
  useEffect(() => {
    if (hasChanges || applied.current === seed) return;
    applied.current = seed;
    setNodes((current) => {
      const placed = new Map(current.map((n) => [n.id, n.position]));
      return initialNodes.map((n) => {
        const at = placed.get(n.id);
        return at ? { ...n, position: at } : n;
      });
    });
    setEdges(initialEdges);
  }, [seed, hasChanges, initialNodes, initialEdges, setNodes, setEdges]);

  const handleSave = async (justif?: string) => {
    if (!justif || !onSave) return;

    setIsSaving(true);
    try {
      const edgesToSave = edges.map((edge) => ({
        id: edge.id,
        source: edge.source,
        target: edge.target,
      }));

      await onSave?.(edgesToSave as any, justif);

      setHasChanges(false);
      setShowSaveModal(false);
      setJustification('');
    } catch (error) {
      console.error('Failed to save hierarchy:', error);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <motion.div
      className="w-full h-[420px] sm:h-[600px] border border-gray-200 rounded-xl overflow-hidden bg-gray-50"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.2 }}
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onEdgesDelete={onEdgesDelete}
        fitView
      >
        <Background />
        <Controls />
        <MiniMap />
      </ReactFlow>

      {/* Save Button (sticky) */}
      {hasChanges && (
        <motion.div
          className="absolute bottom-4 left-4 flex gap-2"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 8 }}
        >
          <button type="button"
            onClick={() => {
              setNodes(initialNodes);
              setEdges(initialEdges);
              setHasChanges(false);
            }}
            className="px-4 py-2 bg-gray-200 hover:bg-gray-300 text-gray-900 font-medium rounded-lg transition-colors"
          >
            Discard Changes
          </button>
          <button type="button"
            disabled={!canSaveHierarchy}
            onClick={() => setShowSaveModal(true)}
            title={!canSaveHierarchy ? 'No permission to modify admin hierarchy' : ''}
            className="px-4 py-2 bg-blue-500 hover:bg-blue-600 disabled:bg-gray-300 disabled:cursor-not-allowed text-white font-medium rounded-lg transition-colors"
          >
            Save Changes
          </button>
        </motion.div>
      )}

      {/* Info Box */}
      <div className="absolute top-4 right-4 bg-white/90 backdrop-blur px-3 py-2 rounded-lg border border-gray-200 text-xs text-gray-600 max-w-xs">
        <p className="font-medium mb-1">💡 Tip:</p>
        <p>Drag from one admin to another to create delegation. Click edge to delete it.</p>
        {hasChanges && (
          <p className="mt-2 text-blue-600 font-medium">
            ⚠️ You have unsaved changes
          </p>
        )}
      </div>

      {/* Save Modal */}
      <ConfirmationModal
        isOpen={showSaveModal}
        title="Save Admin Hierarchy Changes"
        message="This will update the admin delegation relationships. The system will validate for cycles before applying changes."
        confirmText="Save Hierarchy"
        cancelText="Cancel"
        icon="info"
        showJustification={true}
        isLoading={isSaving}
        onConfirm={handleSave}
        onCancel={() => {
          setShowSaveModal(false);
          setJustification('');
        }}
      />
    </motion.div>
  );
}
