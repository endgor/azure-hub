import { useMemo, useState } from 'react';
import { copyToClipboard } from '@/lib/clipboard';
import {
  PERMISSION_GROUP_META,
  PERMISSION_GROUP_ORDER,
  groupPermissions,
  type PermissionGroup,
  type PermissionSystem,
} from '@/lib/utils/permissionGrouping';

export type PermissionTone = 'grant' | 'deny';

interface PermissionListProps {
  permissions: string[];
  /** Buckets by operation verb for the given system; 'none' renders one flat list. */
  grouping?: PermissionSystem | 'none';
  /** Granted patterns that satisfy a requested action - highlighted and sorted first. */
  matched?: Set<string> | null;
  /** Hide everything except the matched patterns. */
  onlyMatching?: boolean;
  /** Rows shown per group before a "Show N more" button; 0 disables collapsing. */
  collapseAfter?: number;
  /** Comparison mode: the other role's permissions, for the shared/unique dot. */
  otherSet?: Set<string> | null;
  uniqueColor?: 'sky' | 'violet';
  showEmptyGroups?: boolean;
  tone?: PermissionTone;
  emptyLabel?: string;
  maxHeightClass?: string;
}

interface ParsedPermission {
  raw: string;
  namespace: string;
  segments: string[];
}

function parsePermission(permission: string, group: PermissionGroup | null): ParsedPermission {
  const parts = permission.split('/');
  const namespace = parts.length > 1 && parts[0].includes('.') ? parts[0] : '';
  let segments = namespace ? parts.slice(1) : parts;

  const last = segments[segments.length - 1]?.toLowerCase();
  if (group && segments.length > 1 && last === group) {
    segments = segments.slice(0, -1);
  }

  return { raw: permission, namespace, segments: segments.length > 0 ? segments : [permission] };
}

export default function PermissionList({
  permissions,
  grouping = 'azure',
  matched = null,
  onlyMatching = false,
  collapseAfter = 10,
  otherSet = null,
  uniqueColor = 'sky',
  showEmptyGroups = false,
  tone = 'grant',
  emptyLabel = 'None',
  maxHeightClass,
}: PermissionListProps) {
  const visible = useMemo(
    () => (onlyMatching && matched ? permissions.filter(p => matched.has(p)) : permissions),
    [permissions, onlyMatching, matched]
  );

  const grouped = useMemo(
    () => (grouping === 'none'
      ? null
      : { order: PERMISSION_GROUP_ORDER[grouping], groups: groupPermissions(visible, grouping) }),
    [grouping, visible]
  );

  const sharedNamespace = useMemo(() => {
    const namespaces = new Set(visible.map((p) => parsePermission(p, null).namespace));
    return namespaces.size === 1 ? [...namespaces][0] : null;
  }, [visible]);

  if (visible.length === 0 && !showEmptyGroups) {
    return <span className="text-sm italic text-slate-500 dark:text-slate-400">{emptyLabel}</span>;
  }

  const containerClass = `space-y-4 ${maxHeightClass ? `${maxHeightClass} overflow-y-auto pr-2` : ''}`;

  return (
    <div className={containerClass}>
      {sharedNamespace && (
        <p className="text-xs text-slate-600 dark:text-slate-300">
          All under <code className="rounded-md bg-slate-900/[0.05] px-1.5 py-0.5 font-mono text-[11px] text-slate-800 dark:bg-white/[0.07] dark:text-slate-200">{sharedNamespace}</code>
        </p>
      )}

      {!grouped ? (
        <PermissionRows
          permissions={visible}
          group={null}
          matched={matched}
          collapseAfter={collapseAfter}
          otherSet={otherSet}
          uniqueColor={uniqueColor}
          tone={tone}
          showNamespace={!sharedNamespace}
        />
      ) : (
        grouped.order.map((group) => {
          const items = grouped.groups[group];
          if (items.length === 0 && !showEmptyGroups) return null;
          return (
            <PermissionGroupSection
              key={group}
              group={group}
              items={items}
              matched={matched}
              collapseAfter={collapseAfter}
              otherSet={otherSet}
              uniqueColor={uniqueColor}
              tone={tone}
              showNamespace={!sharedNamespace}
            />
          );
        })
      )}
    </div>
  );
}

function PermissionGroupSection({
  group,
  items,
  matched,
  collapseAfter,
  otherSet,
  uniqueColor,
  tone,
  showNamespace,
}: {
  group: PermissionGroup;
  items: string[];
  matched: Set<string> | null;
  collapseAfter: number;
  otherSet: Set<string> | null;
  uniqueColor: 'sky' | 'violet';
  tone: PermissionTone;
  showNamespace: boolean;
}) {
  const { label, dot } = PERMISSION_GROUP_META[group];

  return (
    <section>
      <h5 className="mb-2 inline-flex items-center gap-1.5 rounded-full bg-slate-900/[0.05] px-2.5 py-0.5 text-xs font-semibold text-slate-800 dark:bg-white/[0.07] dark:text-slate-100">
        <span className={`h-1.5 w-1.5 rounded-full ${dot}`} aria-hidden="true" />
        {label}
        <span className="tabular-nums text-slate-600 dark:text-slate-300">{items.length === 0 ? '—' : items.length}</span>
      </h5>
      {items.length > 0 && (
        <PermissionRows
          permissions={items}
          group={group}
          matched={matched}
          collapseAfter={collapseAfter}
          otherSet={otherSet}
          uniqueColor={uniqueColor}
          tone={tone}
          showNamespace={showNamespace}
        />
      )}
    </section>
  );
}

/** Matched permissions are sorted to the front so they stay visible above the "Show N more" fold. */
function PermissionRows({
  permissions,
  group,
  matched,
  collapseAfter,
  otherSet,
  uniqueColor,
  tone,
  showNamespace,
}: {
  permissions: string[];
  group: PermissionGroup | null;
  matched: Set<string> | null;
  collapseAfter: number;
  otherSet: Set<string> | null;
  uniqueColor: 'sky' | 'violet';
  tone: PermissionTone;
  showNamespace: boolean;
}) {
  const [showAll, setShowAll] = useState(false);

  const ordered = useMemo(() => {
    if (!matched || matched.size === 0) return permissions;
    const matchedItems = permissions.filter(p => matched.has(p));
    if (matchedItems.length === 0) return permissions;
    return [...matchedItems, ...permissions.filter(p => !matched.has(p))];
  }, [permissions, matched]);

  const isCollapsible = collapseAfter > 0 && ordered.length > collapseAfter;
  const shown = isCollapsible && !showAll ? ordered.slice(0, collapseAfter) : ordered;
  const hidden = ordered.length - shown.length;

  return (
    <>
      <ul className="flex flex-col items-start gap-0.5">
        {shown.map((permission, idx) => (
          <PermissionRow
            key={`${permission}-${idx}`}
            parsed={parsePermission(permission, group)}
            isShared={otherSet ? otherSet.has(permission) : null}
            isMatched={matched ? matched.has(permission) : false}
            uniqueColor={uniqueColor}
            tone={tone}
            showNamespace={showNamespace}
          />
        ))}
      </ul>
      {isCollapsible && (
        <button
          type="button"
          onClick={() => setShowAll(!showAll)}
          className="press mt-2 rounded-full bg-[#0071e3]/[0.08] px-3 py-1 text-xs font-semibold text-[#0060c8] hover:bg-[#0071e3]/[0.14] dark:bg-[#0A84FF]/[0.14] dark:text-[#64b0ff]"
        >
          {showAll ? 'Show less' : `Show ${hidden} more`}
        </button>
      )}
    </>
  );
}

/**
 * A single permission row. The dot carries comparison state when an `otherSet`
 * is supplied (green = shared, colored = unique to this role).
 */
function PermissionRow({
  parsed,
  isShared,
  isMatched,
  uniqueColor,
  tone,
  showNamespace,
}: {
  parsed: ParsedPermission;
  isShared: boolean | null;
  isMatched: boolean;
  uniqueColor: 'sky' | 'violet';
  tone: PermissionTone;
  showNamespace: boolean;
}) {
  const [copied, setCopied] = useState(false);

  const dotColor = isShared === null
    ? tone === 'deny'
      ? 'bg-rose-500'
      : isMatched
        ? 'bg-emerald-500'
        : 'bg-slate-400 dark:bg-slate-500'
    : isShared
      ? 'bg-emerald-500'
      : uniqueColor === 'sky'
        ? 'bg-sky-500'
        : 'bg-violet-500';

  const textColor = tone === 'deny'
    ? 'text-rose-700 dark:text-rose-300'
    : 'text-slate-800 dark:text-slate-100';

  const copy = async () => {
    try {
      await copyToClipboard(parsed.raw);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    } catch {
      // Both the Clipboard API and the execCommand fallback failed
    }
  };

  return (
    <li
      className={`group/perm flex min-w-0 max-w-full items-center gap-2.5 rounded-xl px-2 py-1 transition-colors ${
        isMatched
          ? 'bg-emerald-500/[0.09] dark:bg-emerald-400/[0.12]'
          : 'hover:bg-slate-900/[0.035] dark:hover:bg-white/[0.04]'
      }`}
      title={parsed.raw}
    >
      <span className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${dotColor}`} aria-hidden="true" />
      <span className={`min-w-0 text-sm [overflow-wrap:anywhere] ${textColor}`}>
        {showNamespace && parsed.namespace && (
          <span className="mr-1 text-slate-600 dark:text-slate-300">{parsed.namespace} ›</span>
        )}
        {parsed.segments.map((segment, i) => (
          <span key={i}>
            {i > 0 && <span className="mx-1 text-slate-500 dark:text-slate-400">›</span>}
            <span className={i === parsed.segments.length - 1 ? 'font-semibold' : ''}>{segment}</span>
          </span>
        ))}
      </span>
      {isMatched && (
        <span className="flex-shrink-0 rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white dark:bg-emerald-500">
          Match
        </span>
      )}
      <button
        type="button"
        onClick={copy}
        aria-label={copied ? 'Copied' : `Copy ${parsed.raw}`}
        className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full text-slate-500 opacity-0 transition hover:bg-slate-900/[0.06] hover:text-slate-900 focus-visible:opacity-100 group-hover/perm:opacity-100 dark:text-slate-400 dark:hover:bg-white/[0.08] dark:hover:text-slate-100"
      >
        {copied ? (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true">
            <path d="M5 13l4 4L19 7" />
          </svg>
        ) : (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5" aria-hidden="true">
            <rect x="9" y="9" width="11" height="11" rx="2.5" />
            <path d="M5 15V6a2 2 0 0 1 2-2h9" />
          </svg>
        )}
      </button>
    </li>
  );
}
