'use client';

import { announceChange, liveJson, useLiveRefresh } from '@/lib/live';
import { motion } from 'framer-motion';
import { useState, useEffect, useCallback } from 'react';
import { useToast } from '../shared/ToastContext';
import { useSystemAdminPermissions } from '@/hooks/use-system-admin-permissions';
import { useDialogs } from '@/components/ui/Dialogs';
import { topics } from '@/lib/live-topics';

/** As /api/admin/email/templates returns it (archived templates are not listed). */
interface Template {
  key: string;
  name: string;
  description: string | null;
  category: string;
  requiredVars: string[];
  optionalVars: string[];
  isActive: boolean;
}

interface TemplateListProps {
  onSelectTemplate?: (key: string) => void;
  selectedKey?: string;
}

const categoryColors: Record<string, { bg: string; text: string; icon: string }> = {
  'Password Reset': { bg: 'bg-red-100', text: 'text-red-800', icon: '🔐' },
  Welcome: { bg: 'bg-green-100', text: 'text-green-800', icon: '👋' },
  Verification: { bg: 'bg-blue-100', text: 'text-blue-800', icon: '✓' },
  Notification: { bg: 'bg-purple-100', text: 'text-purple-800', icon: '🔔' },
  Confirmation: { bg: 'bg-amber-100', text: 'text-amber-800', icon: '✅' },
  Alert: { bg: 'bg-orange-100', text: 'text-orange-800', icon: '⚠️' },
  Information: { bg: 'bg-indigo-100', text: 'text-indigo-800', icon: 'ℹ️' },
};

/**
 * Template browser component with search, filter, and quick actions
 */
export function TemplateList({ onSelectTemplate, selectedKey }: TemplateListProps) {
  const dialogs = useDialogs();
  const { showToast } = useToast();
  const { hasPermission } = useSystemAdminPermissions();
  const canWrite = hasPermission('system_admin_portal:templates:write');
  const [templates, setTemplates] = useState<Template[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [updating, setUpdating] = useState<string | null>(null);

  const categories = Array.from(new Set(templates.map((t) => t.category)));

  useEffect(() => {
    const fetchTemplates = async () => {
      try {
        setLoading(true);
        setError(null);

        const response = await fetch('/api/admin/email/templates');
        if (!response.ok) {
          throw new Error(`Failed to fetch templates: ${response.status}`);
        }

        const data = await response.json();
        setTemplates(Array.isArray(data) ? data : data.templates || []);
      } catch (err) {
        console.error('Fetch templates error:', err);
        setError(err instanceof Error ? err.message : 'Failed to load templates');
      } finally {
        setLoading(false);
      }
    };

    fetchTemplates();
  }, []);
  // LIVE-13: a template turned on or off by another admin shows here.
  useLiveRefresh(
    async (signal) => {
      const data = await liveJson<Template[] | { templates?: Template[] }>(await fetch('/api/admin/email/templates', { cache: 'no-store', signal }));
      setTemplates(Array.isArray(data) ? data : data.templates || []);
      setError(null);
    },
    { enabled: !loading, paused: updating !== null, cadence: 'slow', topics: [topics.admin.email] },
  );

  // POST /templates/{key}/active sets EmailTemplate.isActive. The email service
  // refuses to send an inactive template, so turning one off is confirmed first.
  const handleToggleActive = useCallback(
    async (template: Template) => {
      const next = !template.isActive;
      if (
        !next &&
        !(await dialogs.confirm({ title: `Deactivate “${template.name}”?`, body: 'Emails that use it stop sending until it is turned back on.', emoji: '✉️', tone: 'warning', confirmLabel: 'Deactivate' }))
      ) {
        return;
      }
      try {
        setUpdating(template.key);
        const response = await fetch(`/api/admin/email/templates/${encodeURIComponent(template.key)}/active`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ isActive: next }),
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw new Error(typeof result?.error === 'string' ? result.error : `HTTP ${response.status}`);
        }
        setTemplates((prev) =>
          prev.map((t) => (t.key === template.key ? { ...t, isActive: result.isActive === true } : t)),
        );
        showToast('success', 'Updated', `“${template.name}” ${result.isActive ? 'activated' : 'deactivated'}`);
        announceChange(topics.admin.email);
      } catch (err) {
        showToast('error', 'Not changed', err instanceof Error ? err.message : 'Could not update template status');
      } finally {
        setUpdating(null);
      }
    },
    [showToast, dialogs],
  );

  const filteredTemplates = templates.filter((template) => {
    if (selectedCategory && template.category !== selectedCategory) return false;
    if (searchQuery) {
      const query = searchQuery.toLowerCase();
      return (
        template.name.toLowerCase().includes(query) ||
        (template.description ?? '').toLowerCase().includes(query)
      );
    }
    return true;
  });

  if (loading) {
    return (
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        className="space-y-4"
      >
        {[1, 2, 3].map((i) => (
          <div key={i} className="skeleton h-24 rounded-lg" />
        ))}
      </motion.div>
    );
  }

  if (error) {
    return (
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        className="bg-red-50 border border-red-200 rounded-lg p-4 sm:p-6"
      >
        <h3 className="text-red-900 font-semibold mb-2">Error Loading Templates</h3>
        <p className="text-red-700 text-sm">{error}</p>
      </motion.div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className="space-y-6"
    >
      {/* Controls */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 space-y-4">
        {/* Search */}
        <div>
          <input
            type="text"
            placeholder="Search templates..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
          />
        </div>

        {/* Filters */}
        <div className="flex flex-wrap gap-3 items-center">
          <select
            value={selectedCategory || ''}
            onChange={(e) => setSelectedCategory(e.target.value || null)}
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:border-transparent"
          >
            <option value="">All Categories</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          <div className="text-sm text-gray-600 ml-auto">
            {filteredTemplates.length} template(s)
          </div>
        </div>
      </div>

      {/* Template Cards */}
      {filteredTemplates.length === 0 ? (
        <div className="bg-gray-50 border border-gray-200 rounded-lg p-8 text-center">
          <p className="text-gray-600">No templates found</p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredTemplates.map((template) => {
            const categoryStyle = categoryColors[template.category] || {
              bg: 'bg-gray-100',
              text: 'text-gray-800',
              icon: '📧',
            };
            const isSelected = template.key === selectedKey;
            const isUpdating = updating === template.key;

            return (
              <motion.div
                key={template.key}
                initial={{ opacity: 0, x: -8 }}
                animate={{ opacity: 1, x: 0 }}
                className={`rounded-lg border-2 p-4 cursor-pointer transition ${
                  isSelected
                    ? 'border-blue-500 bg-blue-50'
                    : 'border-gray-200 bg-white hover:border-gray-300'
                } ${template.isActive ? '' : 'opacity-70'}`}
                onClick={() => onSelectTemplate?.(template.key)}
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 mb-2 sm:flex-nowrap">
                      <h3 className="font-semibold text-gray-900 break-words sm:truncate" title={template.name}>{template.name}</h3>
                      {!template.isActive && (
                        <span className="px-2 py-1 bg-gray-100 text-gray-700 text-xs rounded">
                          Not sending
                        </span>
                      )}
                    </div>

                    {template.description && <p className="text-sm text-gray-600 line-clamp-2 mb-3">{template.description}</p>}

                    <div className="flex flex-wrap gap-2 items-center">
                      <span
                        className={`inline-block px-2 py-1 rounded text-xs font-medium ${categoryStyle.bg} ${categoryStyle.text}`}
                      >
                        {categoryStyle.icon} {template.category}
                      </span>

                      <span className="text-xs text-gray-600">
                        {template.requiredVars.length} required
                      </span>
                      {template.optionalVars.length > 0 && (
                        <span className="text-xs text-gray-600">
                          {template.optionalVars.length} optional
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex flex-col items-start gap-2 sm:items-stretch sm:ml-auto flex-shrink-0">
                    <button type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleToggleActive(template);
                      }}
                      disabled={isUpdating || !canWrite}
                      title={!canWrite ? 'No permission to change templates' : template.isActive ? 'Click to stop sending this template' : 'Click to send this template again'}
                      className={`min-h-11 sm:min-h-0 px-3 py-1 rounded text-xs font-medium transition-colors ${
                        template.isActive
                          ? 'bg-green-100 text-green-800 hover:bg-green-200'
                          : 'bg-gray-100 text-gray-800 hover:bg-gray-200'
                      } disabled:opacity-50`}
                    >
                      {isUpdating ? 'Saving…' : template.isActive ? '✓ Active' : '○ Inactive'}
                    </button>
                  </div>
                </div>
              </motion.div>
            );
          })}
        </div>
      )}
    </motion.div>
  );
}
