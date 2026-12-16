import React from 'react';

interface StatusTextProps {
  status: string | null | undefined;
  className?: string;
}

const STATUS_META: Record<string, { label: string; colorClass: string }> = {
  // Agents
  ready: { label: 'Ready', colorClass: 'text-emerald-700 dark:text-emerald-400' },
  standby: { label: 'Standby', colorClass: 'text-slate-600 dark:text-slate-400' },
  paused: { label: 'Paused', colorClass: 'text-amber-700 dark:text-amber-400' },

  // Tasks & Workflows & Executions
  pending: { label: 'Pending', colorClass: 'text-slate-600 dark:text-slate-400' },
  draft: { label: 'Draft', colorClass: 'text-slate-600 dark:text-slate-400' },
  planned: { label: 'Planned', colorClass: 'text-blue-700 dark:text-blue-400' },
  in_progress: { label: 'In Progress', colorClass: 'text-blue-700 dark:text-blue-400' },
  running: { label: 'Running', colorClass: 'text-blue-700 dark:text-blue-400' },
  waiting_approval: { label: 'Menunggu Persetujuan', colorClass: 'text-amber-700 dark:text-amber-400' },
  completed: { label: 'Completed', colorClass: 'text-emerald-700 dark:text-emerald-400' },
  simulated: { label: 'Simulated', colorClass: 'text-amber-700 dark:text-amber-400' },
  failed: { label: 'Failed', colorClass: 'text-red-700 dark:text-red-400' },
  cancelled: { label: 'Cancelled', colorClass: 'text-slate-500 dark:text-slate-400' },
  skipped: { label: 'Skipped', colorClass: 'text-slate-500 dark:text-slate-400' },

  // Priorities
  high: { label: 'Tinggi', colorClass: 'text-red-700 dark:text-red-400' },
  medium: { label: 'Sedang', colorClass: 'text-amber-700 dark:text-amber-400' },
  low: { label: 'Rendah', colorClass: 'text-slate-600 dark:text-slate-400' },
};

/**
 * Renders status as clean, unboxed semantic typography (Zero-Pill discipline).
 * Never conveys state by color alone; always includes an explicit text label.
 */
export const StatusText: React.FC<StatusTextProps> = ({ status, className = '' }) => {
  const key = (status || '').toLowerCase();
  const meta = STATUS_META[key] || {
    label: status || '—',
    colorClass: 'text-slate-600 dark:text-slate-400',
  };

  return (
    <span className={`font-medium whitespace-nowrap shrink-0 ${meta.colorClass} ${className}`}>
      {meta.label}
    </span>
  );
};
