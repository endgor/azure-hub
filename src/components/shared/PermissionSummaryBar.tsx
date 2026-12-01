import { useMemo } from 'react';
import {
  PERMISSION_GROUP_META,
  summarizePermissions,
  type PermissionSystem,
} from '@/lib/utils/permissionGrouping';

interface PermissionSummaryBarProps {
  permissions: string[];
  system: PermissionSystem;
  label?: string;
}

/** Verb counts for a permission set, so blast radius reads at a glance. */
export default function PermissionSummaryBar({ permissions, system, label }: PermissionSummaryBarProps) {
  const summary = useMemo(() => summarizePermissions(permissions, system), [permissions, system]);

  if (summary.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {label && (
        <span className="mr-1 text-xs text-slate-500 dark:text-slate-400">{label}</span>
      )}
      {summary.map(({ group, count }) => (
        <span
          key={group}
          className="inline-flex items-center gap-1.5 rounded-full bg-slate-900/[0.04] px-2.5 py-0.5 text-xs text-slate-600 dark:bg-white/[0.06] dark:text-slate-300"
        >
          <span className={`h-1.5 w-1.5 rounded-full ${PERMISSION_GROUP_META[group].dot}`} aria-hidden="true" />
          {PERMISSION_GROUP_META[group].label}
          <span className="font-semibold tabular-nums text-slate-900 dark:text-slate-100">{count}</span>
        </span>
      ))}
    </div>
  );
}
