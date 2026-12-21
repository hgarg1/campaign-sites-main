/**
 * System Admin Hierarchy Management Page
 * /admin/portal/rbac/admin-hierarchy
 *
 * Visualize and manage the admin delegation hierarchy using React Flow
 */

'use client';

import { announceChange, liveJson, useLiveRefresh } from '@/lib/live';
import { usePageError } from '@/lib/live/form';
import { ChangedElsewhere } from '@/components/ui/ChangedElsewhere';
import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { AdminLayout } from '@/components/admin/shared/AdminLayout';
import { ReactFlowProvider } from 'reactflow';
import { AdminHierarchyGraph } from '@/components/admin/rbac/AdminHierarchyGraph';
import type { Node, Edge } from 'reactflow';
import { topics } from '@/lib/live-topics';

interface HierarchyData {
  nodes: Node[];
  edges: Edge[];
  admins: Array<{
    id: string;
    name: string;
    email: string;
    isActive: boolean;
    roles: string[];
  }>;
}

/** The same people and links, whatever order the database returned them in. */
function sameHierarchy(a: HierarchyData | null, b: HierarchyData | null): boolean {
  const key = (d: HierarchyData | null) =>
    d
      ? JSON.stringify(
          Object.fromEntries(
            Object.entries(d).map(([k, v]) => [
              k,
              Array.isArray(v) ? v.map((x) => JSON.stringify(x)).sort() : v,
            ]),
          ),
        )
      : '';
  return key(a) === key(b);
}

export default function AdminHierarchyPage() {
  const [hierarchyData, setHierarchyData] = useState<HierarchyData | null>(null);
  const [loading, setLoading] = useState(true);
  // LIVE-18: a good refresh clears a failed load's error, never a refused save's.
  const { error, setLoadError, setActionError, clearLoadError } = usePageError();
  // LIVE-13: a change made elsewhere is held here and offered (✏️), never swapped in under an
  // edit. LIVE-19: without edits the graph takes it in place (pan and zoom stay); only choosing
  // "Discard my edits and load the latest" remounts it, which drops the edits.
  const [newer, setNewer] = useState<HierarchyData | null>(null);
  const [graphKey, setGraphKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [graphDirty, setGraphDirty] = useState(false);
  // Read when an answer lands, not when its request started: an edge drawn while a refresh was
  // under way must make that answer an offer, not a swap the graph then silently skips.
  const graphDirtyRef = useRef(false);
  graphDirtyRef.current = graphDirty;
  const shownRef = useRef<HierarchyData | null>(null);
  shownRef.current = hierarchyData;
  // Every load (first, 🔄, after a save, live) takes a number; only the newest one's answer is
  // applied, so a slow older answer never lands over a save's.
  const seq = useRef(0);

  useEffect(() => {
    fetchHierarchy('load');
  }, []);

  useLiveRefresh(
    async (signal) => {
      const mine = ++seq.current;
      const next = await liveJson<HierarchyData>(await fetch('/api/admin/rbac/admin-hierarchy', { cache: 'no-store', signal }));
      if (mine !== seq.current) return;
      clearLoadError();
      if (sameHierarchy(next, shownRef.current)) {
        setNewer(null);
      } else if (!graphDirtyRef.current) {
        // Nothing edited here: show it at once, in place.
        setHierarchyData(next);
        setNewer(null);
      } else setNewer(next);
    },
    // Paused while a save or 🔄 is under way: their answer is the newest, and a background one must not drop it.
    { enabled: !loading && hierarchyData !== null, paused: saving || refreshing, topics: [topics.admin.rbac] },
  );
  // Edits discarded (or saved) with a newer version waiting: show it now, there is nothing to keep.
  useEffect(() => {
    if (graphDirty || !newer) return;
    // In place: the graph is clean, so it takes the new hierarchy itself.
    setHierarchyData(newer);
    setNewer(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graphDirty]);
  /** "Discard my edits and load the latest": a fresh graph, without the edits. */
  const takeNewer = () => {
    if (!newer) return;
    setHierarchyData(newer);
    setNewer(null);
    setGraphKey((k) => k + 1);
  };

  /**
   * `load`: with the loading state. `quiet` (🔄 with the graph shown): no loading state, so the
   * graph stays mounted, and a change under edits is offered. `saved` (after this person's own
   * save): shown as it is, never offered as someone else's change; the graph takes it in place
   * once its edits are cleared.
   */
  const fetchHierarchy = async (mode: 'load' | 'quiet' | 'saved' = 'load') => {
    const quiet = mode !== 'load';
    const mine = ++seq.current;
    if (!quiet) setLoading(true);
    if (mode === 'quiet') setRefreshing(true);
    try {
      const response = await fetch('/api/admin/rbac/admin-hierarchy');
      if (!response.ok) {
        throw new Error('Failed to fetch admin hierarchy');
      }
      const data = (await response.json()) as HierarchyData;
      if (mine !== seq.current) return;
      if (mode === 'quiet' && graphDirtyRef.current && !sameHierarchy(data, shownRef.current)) {
        // Edits on the graph (a save just under way counts until it lands): offered, not swapped in.
        setNewer(data);
      } else {
        setHierarchyData(data);
        setNewer(null);
      }
      setLoadError(null);
    } catch (err) {
      // An older request failing after a newer one answered says nothing about now.
      if (mine !== seq.current) return;
      setLoadError(err instanceof Error ? err.message : 'Unknown error');
      // A quiet reload that fails keeps the graph shown.
      if (!quiet) setHierarchyData(null);
    } finally {
      // Only the newest request ends the loading or 🔄 state: an older one ending says nothing.
      if (mine === seq.current) {
        if (!quiet) setLoading(false);
        setRefreshing(false);
      }
    }
  };

  const handleSaveHierarchy = async (edges: any[], justification: string) => {
    setSaving(true);
    try {
      const response = await fetch('/api/admin/rbac/admin-hierarchy/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          edges,
          justification,
        }),
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || 'Failed to save hierarchy');
      }

      // Refetch hierarchy after successful save
      announceChange(topics.admin.rbac);
      await fetchHierarchy('saved');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unknown error');
      throw err;
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminLayout title="Admin Hierarchy" subtitle="Manage global admin delegation structure">
      <div className="space-y-6">
        {/* Header Card */}
        <motion.div
          className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2 }}
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <h3 className="text-lg font-semibold text-gray-900 mb-2">
                Admin Delegation Hierarchy
              </h3>
              <p className="text-sm text-gray-600">
                Visualize and manage the global admin delegation hierarchy. Admins can delegate authority to
                subordinates, who inherit permissions cascading down the hierarchy.
              </p>
            </div>
            <button type="button"
              onClick={() => fetchHierarchy(hierarchyData !== null ? 'quiet' : 'load')}
              disabled={refreshing}
              aria-busy={refreshing}
              className="min-h-11 self-start sm:min-h-0 sm:shrink-0 px-4 py-2 bg-gray-100 hover:bg-gray-200 disabled:opacity-60 text-gray-700 text-sm font-medium rounded-lg transition-colors"
            >
              {refreshing ? '🔄 Refreshing…' : '🔄 Refresh'}
            </button>
          </div>

          {/* Info Box */}
          <div className="mt-4 p-4 bg-blue-50 border border-blue-200 rounded-lg">
            <p className="text-sm text-blue-900">
              <strong>How it works:</strong> Drag a connection from one admin (source) to another
              (target) to indicate that the target admin delegates to the source. This creates a
              hierarchy where the target inherits permissions from the source.
            </p>
          </div>
        </motion.div>

        {/* Error State */}
        {error && (
          <motion.div
            className="bg-red-50 border border-red-200 rounded-xl p-4"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
          >
            <p className="text-sm text-red-900">
              <strong>Error:</strong> {error}
            </p>
            <button type="button"
              onClick={() => fetchHierarchy(hierarchyData !== null ? 'quiet' : 'load')}
              className="mt-2 px-4 py-2 bg-red-100 hover:bg-red-200 text-red-700 text-sm font-medium rounded transition-colors"
            >
              Try Again
            </button>
          </motion.div>
        )}

        {/* Loading State */}
        {loading && (
          <motion.div
            className="bg-gray-50 border border-gray-200 rounded-xl p-8 text-center"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
          >
            <p className="text-gray-600">Loading admin hierarchy...</p>
          </motion.div>
        )}

        {/* Graph */}
        {!loading && hierarchyData && (
          <motion.div
            className="bg-white rounded-xl border border-gray-200 overflow-hidden"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2, delay: 0.1 }}
          >
            {/* Always mounted: its live region and its "Loaded the latest" note need it. */}
            <div className={newer !== null ? 'px-4 pt-4' : 'px-4'}>
              <ChangedElsewhere show={newer !== null} onLoad={takeNewer} what="the admin hierarchy" />
            </div>
            <ReactFlowProvider key={graphKey}>
              <AdminHierarchyGraph
                initialNodes={hierarchyData.nodes}
                initialEdges={hierarchyData.edges}
                onSave={handleSaveHierarchy}
                onDirtyChange={setGraphDirty}
              />
            </ReactFlowProvider>
          </motion.div>
        )}

        {/* Admin List for Reference */}
        {!loading && hierarchyData && (
          <motion.div
            className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2, delay: 0.2 }}
          >
            <h3 className="text-lg font-semibold text-gray-900 mb-4">System Admins</h3>
            <div className="space-y-3">
              {hierarchyData.admins.map((admin) => (
                <motion.div
                  key={admin.id}
                  className={`p-4 rounded-lg border ${
                    admin.isActive
                      ? 'bg-blue-50 border-blue-200'
                      : 'bg-gray-50 border-gray-200 opacity-60'
                  }`}
                  initial={{ opacity: 0, x: -8 }}
                  animate={{ opacity: 1, x: 0 }}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-medium text-gray-900 break-words">{admin.name}</p>
                      <p className="text-sm text-gray-600 break-all">{admin.email}</p>
                      {admin.roles.length > 0 && (
                        <div className="flex gap-2 mt-2 flex-wrap">
                          {admin.roles.map((role) => (
                            <span
                              key={role}
                              className="px-2 py-1 bg-purple-100 text-purple-700 text-xs font-medium rounded"
                            >
                              {role}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    {!admin.isActive && (
                      <span className="shrink-0 px-3 py-1 bg-gray-200 text-gray-700 text-xs font-medium rounded">
                        Inactive
                      </span>
                    )}
                  </div>
                </motion.div>
              ))}
            </div>
          </motion.div>
        )}
      </div>
    </AdminLayout>
  );
}
