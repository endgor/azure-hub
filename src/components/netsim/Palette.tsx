import { useMemo, useState } from 'react';
import { CATALOG, CATEGORIES, PLANNED, RESOURCE_KINDS, type CategoryId } from '@/lib/netsim/catalog';
import type { ResourceKind } from '@/lib/netsim/types';
import { ChevronIcon, cx, KindIcon, SearchIcon, SoonBadge } from './ui';

export const DRAG_MIME = 'application/x-azurehub-netsim';

interface Props {
  onAdd: (kind: ResourceKind) => void;
}

type Filter = 'all' | CategoryId;

export function Palette({ onAdd }: Props) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [collapsed, setCollapsed] = useState<Set<CategoryId>>(new Set());

  const q = query.trim().toLowerCase();
  const matches = (label: string, keywords: string[]) =>
    !q || label.toLowerCase().includes(q) || keywords.some((keyword) => keyword.includes(q));

  const groups = useMemo(
    () =>
      CATEGORIES.filter((category) => filter === 'all' || filter === category.id)
        .map((category) => ({
          ...category,
          items: RESOURCE_KINDS.filter((kind) => CATALOG[kind].category === category.id).filter((kind) =>
            matches(CATALOG[kind].label, CATALOG[kind].keywords)
          ),
          planned: PLANNED.filter((item) => item.category === category.id && matches(item.label, item.keywords)),
        }))
        .filter((group) => group.items.length > 0 || group.planned.length > 0),
    [q, filter]
  );

  const toggle = (id: CategoryId) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="flex h-full flex-col">
      <div className="space-y-3 px-4 pb-3 pt-4">
        <div className="relative">
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400">
            <SearchIcon />
          </span>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search resources"
            aria-label="Search resources"
            className="w-full rounded-xl border border-slate-200 bg-slate-50/80 py-2 pl-9 pr-3 text-[13px] text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-sky-300 focus:bg-white focus:ring-4 focus:ring-sky-100"
          />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {[{ id: 'all' as Filter, label: 'All' }, ...CATEGORIES.map((c) => ({ id: c.id as Filter, label: c.label.replace(' connectivity', '') }))].map(
            (chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() => setFilter(chip.id)}
                className={cx(
                  'rounded-full px-2.5 py-1 text-[11.5px] font-semibold transition',
                  filter === chip.id ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-500 hover:bg-slate-200 hover:text-slate-700'
                )}
              >
                {chip.label}
              </button>
            )
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-2 pb-4">
        {groups.length === 0 && <p className="px-3 py-6 text-center text-[13px] text-slate-400">Nothing matches “{query}”.</p>}
        {groups.map((group) => {
          const isCollapsed = collapsed.has(group.id) && !q;
          return (
            <section key={group.id} className="mb-1">
              <button
                type="button"
                onClick={() => toggle(group.id)}
                className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-[11px] font-bold uppercase tracking-[0.08em] text-slate-400 hover:text-slate-600"
              >
                {group.label}
                <ChevronIcon open={!isCollapsed} />
              </button>
              {!isCollapsed && (
                <div className="space-y-0.5">
                  {group.items.map((kind) => {
                    const entry = CATALOG[kind];
                    return (
                      <button
                        key={kind}
                        type="button"
                        draggable
                        onDragStart={(event) => {
                          event.dataTransfer.setData(DRAG_MIME, kind);
                          event.dataTransfer.effectAllowed = 'move';
                        }}
                        onClick={() => onAdd(kind)}
                        title={`${entry.description}\n\nDrag onto the canvas, or click to add.`}
                        className="group flex w-full cursor-grab items-center gap-3 rounded-xl px-2.5 py-2 text-left transition hover:bg-slate-100/80 active:cursor-grabbing"
                      >
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.05)] transition group-hover:border-slate-300 group-hover:shadow-sm">
                          <KindIcon kind={kind} className="h-5 w-5" />
                        </span>
                        <span className="min-w-0">
                          <span className="block text-[13px] font-semibold text-slate-700">{entry.label}</span>
                          <span className="block truncate text-[11.5px] text-slate-400">{entry.description}</span>
                        </span>
                      </button>
                    );
                  })}
                  {group.planned.map((item) => (
                    <div
                      key={item.label}
                      title="Planned: not simulated yet"
                      className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 opacity-55"
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-dashed border-slate-200 bg-white">
                        <img src={item.icon} alt="" className="h-5 w-5 grayscale" />
                      </span>
                      <span className="flex min-w-0 flex-1 items-center justify-between gap-2">
                        <span className="text-[13px] font-semibold text-slate-500">{item.label}</span>
                        <SoonBadge />
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          );
        })}
      </div>

      <div className="border-t border-slate-100 px-4 py-3 text-[11.5px] leading-relaxed text-slate-400">
        Select a resource and drag its link icon to connect it. Drop an NSG, route table or NAT gateway on a subnet to attach it. Hover a line or right-click to remove.
      </div>
    </div>
  );
}
