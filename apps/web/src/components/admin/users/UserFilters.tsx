'use client';

import { useEffect, useState } from 'react';
import { FilterBar } from '../shared/FilterBar';
import { DateRangePicker } from '../shared/DateRangePicker';
import { motion } from 'framer-motion';
import type { UserListFilters } from '@/hooks/useUsers';

interface UserFiltersProps {
  onSearch?: (query: string) => void;
  /** Called with the complete set of non-search filters each time one changes. */
  onFilterChange?: (filters: Omit<UserListFilters, 'search'>) => void;
}

type Range = { start: string; end: string };
const EMPTY: Range = { start: '', end: '' };

export function UserFilters({ onSearch, onFilterChange }: UserFiltersProps) {
  const [showAdvanced, setShowAdvanced] = useState(false);
  // The filter bar reports its own selections (role, status, activity) as a set;
  // the date ranges report separately. They are merged here so the page always
  // gets every active filter at once.
  const [bar, setBar] = useState<Record<string, string>>({});
  const [createdRange, setCreatedRange] = useState<Range>(EMPTY);
  const [lastLoginRange, setLastLoginRange] = useState<Range>(EMPTY);

  useEffect(() => {
    onFilterChange?.({
      role: bar.role || undefined,
      status: bar.status || undefined,
      activity: bar.activity || undefined,
      createdFrom: createdRange.start || undefined,
      createdTo: createdRange.end || undefined,
      lastLoginFrom: lastLoginRange.start || undefined,
      lastLoginTo: lastLoginRange.end || undefined,
    });
    // onFilterChange is the parent's setter; re-running on its identity is not wanted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bar, createdRange, lastLoginRange]);

  const roleOptions = [
    { id: 'user', label: 'User', value: 'USER' },
    { id: 'admin', label: 'Admin', value: 'ADMIN' },
    { id: 'global_admin', label: 'Global Admin', value: 'GLOBAL_ADMIN' },
  ];

  const statusOptions = [
    { id: 'active', label: 'Active', value: 'active' },
    { id: 'suspended', label: 'Suspended', value: 'suspended' },
    { id: 'deleted', label: 'Deleted', value: 'deleted' },
  ];

  const activityOptions = [
    { id: 'active_week', label: 'Signed in this week', value: 'active_week' },
    { id: 'active_month', label: 'Signed in in the last 30 days', value: 'active_month' },
    { id: 'dormant', label: 'Dormant (no sign-in in 90+ days, or never)', value: 'dormant' },
  ];

  return (
    <div className="space-y-4 mb-6">
      <FilterBar
        placeholder="Search by email or name..."
        onSearch={onSearch}
        onFilterChange={setBar}
        filters={[
          {
            key: 'role',
            label: 'Role',
            options: roleOptions,
          },
          {
            key: 'status',
            label: 'Status',
            options: statusOptions,
          },
          {
            key: 'activity',
            label: 'Activity',
            options: activityOptions,
          },
        ]}
      />

      {/* Advanced Filters Toggle */}
      <motion.button
        type="button"
        onClick={() => setShowAdvanced(!showAdvanced)}
        className="flex items-center gap-2 text-sm text-gray-600 hover:text-gray-900 transition-colors"
      >
        <span>{showAdvanced ? '▼' : '▶'}</span>
        <span>Date Filters</span>
      </motion.button>

      {/* Kept mounted while hidden, so a chosen range stays visible when reopened. */}
      <div
        className={
          showAdvanced ? 'grid grid-cols-1 md:grid-cols-2 gap-4 p-4 bg-blue-50 rounded-lg border border-blue-200' : 'hidden'
        }
      >
        <DateRangePicker label="Created Date" onRangeChange={(start, end) => setCreatedRange({ start, end })} />
        <DateRangePicker label="Last Sign-in" onRangeChange={(start, end) => setLastLoginRange({ start, end })} />
      </div>
    </div>
  );
}
