'use client';

import { useState, useMemo, useCallback, useEffect } from 'react';
import { AdminLayout } from '@/components/admin/shared';
import {
  ServiceStatusDashboard,
  MetricsChart,
  PerformanceMonitor,
  AlertsList,
} from '@/components/admin/monitoring';
import {
  useSystemHealth,
  useSystemMetrics,
  usePerformanceMetrics,
  useAlerts,
} from '@/hooks/useMonitoring';

type TabType = 'health' | 'alerts';

export default function MonitoringPage() {
  const [activeTab, setActiveTab] = useState<TabType>('health');
  const handleTabChange = useCallback((tabId: TabType) => {
    setActiveTab(tabId);
  }, []);
  useEffect(() => {
    const tab = new URLSearchParams(window.location.search).get('tab');
    if (tab === 'alerts') {
      setActiveTab(tab);
    }
  }, []);
  const [metricsTimeRange, setMetricsTimeRange] = useState<'1h' | '24h' | '7d' | '30d'>('24h');
  const isHealthTab = activeTab === 'health';
  const isAlertsTab = activeTab === 'alerts';
  const alertFilters = useMemo(() => ({ status: 'NEW' as const }), []);

  // Hooks
  const { data: services, loading: healthLoading } = useSystemHealth(true, 30000, isHealthTab);
  const { data: metrics, note: metricsNote, loading: metricsLoading } = useSystemMetrics(metricsTimeRange, isHealthTab);
  const { data: performance, loading: perfLoading } = usePerformanceMetrics(true, 60000, isHealthTab);
  const { data: alerts, loading: alertsLoading } = useAlerts(alertFilters, true, 30000, isAlertsTab);

  const tabs = useMemo<{ id: TabType; label: string; count?: number }[]>(() => [
    { id: 'health', label: 'Health & Performance' },
    { id: 'alerts', label: 'Active Alerts', count: alerts?.filter(a => a.status !== 'RESOLVED').length || 0 },
  ], [alerts]);

  return (
    <AdminLayout
      title="System Monitoring"
      subtitle="Monitor system health, performance, and alerts"
    >
      {/* Tabs */}
      <div className="mb-6 border-b border-gray-200">
        <nav className="-mb-px flex gap-4 overflow-x-auto sm:gap-6">
          {tabs.map((tab) => (
            <button type="button"
              key={tab.id}
              onClick={() => handleTabChange(tab.id)}
              className={`whitespace-nowrap py-3 px-1 border-b-2 font-medium text-sm transition-colors ${
                activeTab === tab.id
                  ? 'border-blue-600 text-blue-600'
                  : 'border-transparent text-gray-600 hover:text-gray-900 hover:border-gray-300'
              }`}
            >
              {tab.label}
              {tab.count !== undefined && tab.count > 0 && (
                <span
                  className={`ml-2 px-2 py-0.5 rounded-full text-xs font-medium ${
                    activeTab === tab.id
                      ? 'bg-blue-100 text-blue-700'
                      : 'bg-gray-100 text-gray-600'
                  }`}
                >
                  {tab.count}
                </span>
              )}
            </button>
          ))}
        </nav>
      </div>

      {/* Health & Performance Tab */}
      {activeTab === 'health' && (
        <div className="space-y-6">
          {/* Service Status */}
          <ServiceStatusDashboard services={services} loading={healthLoading} />

          {/* System Metrics Chart */}
          <MetricsChart
            metrics={metrics}
            note={metricsNote}
            loading={metricsLoading}
            timeRange={metricsTimeRange}
            onTimeRangeChange={setMetricsTimeRange}
          />

          {/* Performance Monitor */}
          <PerformanceMonitor metrics={performance} loading={perfLoading} />
        </div>
      )}

      {/* Active Alerts Tab */}
      {activeTab === 'alerts' && (
        <AlertsList alerts={alerts} loading={alertsLoading} />
      )}
    </AdminLayout>
  );
}

