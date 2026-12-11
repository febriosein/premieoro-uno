import { Search } from 'lucide-react';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { EFFECTS_CATALOG } from '../../lib/effectsCatalog';
import type { AppliedEffectType } from '../../types/sequence';

/**
 * Searchable "Add FX" popover for Effect Controls: type to filter, ↑/↓ + Enter to add, Esc to close.
 * Render it inside a `relative` element; it opens below its right edge.
 */
export function AddEffectMenu({
  category,
  onPick,
  onClose,
}: {
  category: 'video' | 'audio';
  onPick: (type: AppliedEffectType) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const items = useMemo(() => {
    const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return EFFECTS_CATALOG.filter((e) => e.category === category)
      .filter((e) => {
        const hay = `${e.name} ${e.folder} ${e.description}`.toLowerCase();
        return tokens.every((t) => hay.includes(t));
      })
      .sort((a, b) => a.folder.localeCompare(b.folder) || a.name.localeCompare(b.name));
  }, [category, query]);

  const activeIdx = Math.min(active, Math.max(0, items.length - 1));

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-idx="${activeIdx}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [activeIdx]);

  const pick = (type: AppliedEffectType) => {
    onPick(type);
    onClose();
  };

  return (
    <>
      {/* click-away backdrop */}
      <div className="fixed inset-0 z-30" onMouseDown={onClose} />
      <div
        role="dialog"
        aria-label={`Add ${category} effect`}
        className="absolute top-full right-0 z-40 mt-1 w-60 rounded-[3px] border border-[#3d3d3d] bg-[#252525] font-normal tracking-normal normal-case shadow-2xl"
      >
        <div className="relative border-b border-[#333333] p-1.5">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3 w-3 -translate-y-1/2 text-[#7a7a7a]" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                e.stopPropagation();
                const step = e.key === 'ArrowDown' ? 1 : -1;
                setActive(Math.max(0, Math.min(items.length - 1, activeIdx + step)));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                e.stopPropagation();
                if (items[activeIdx]) pick(items[activeIdx].type);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                onClose();
              }
            }}
            placeholder={`Search ${category} effects…`}
            aria-label={`Search ${category} effects`}
            className="w-full rounded-[2px] border border-[#3a3a3a] bg-[#141414] py-1 pr-2 pl-6 text-[10px] text-[#e0e0e0] outline-none placeholder:text-[#666666] focus:border-[#2680EB]"
          />
        </div>
        <div ref={listRef} role="listbox" className="max-h-64 overflow-y-auto py-1">
          {items.length === 0 && (
            <div className="px-2.5 py-2 text-[10px] text-[#7a7a7a]">No {category} effect matches “{query.trim()}”</div>
          )}
          {items.map((item, idx) => {
            const showFolder = idx === 0 || items[idx - 1].folder !== item.folder;
            const isActive = idx === activeIdx;
            return (
              <Fragment key={item.type}>
                {showFolder && (
                  <div className="px-2.5 pt-1.5 pb-0.5 text-[8.5px] font-semibold tracking-wider text-[#6f6f6f] uppercase">
                    {item.folder}
                  </div>
                )}
                <button
                  type="button"
                  data-idx={idx}
                  role="option"
                  aria-selected={isActive}
                  onMouseEnter={() => setActive(idx)}
                  onClick={() => pick(item.type)}
                  title={item.description}
                  className={`block w-full px-2.5 py-1 text-left ${isActive ? 'bg-[#2680EB] text-white' : 'text-[#dddddd]'}`}
                >
                  <div className="text-[10px] font-medium">{item.name}</div>
                  {isActive && <div className="truncate text-[9px] opacity-80">{item.description}</div>}
                </button>
              </Fragment>
            );
          })}
        </div>
        <div className="border-t border-[#333333] px-2.5 py-1 text-[8.5px] text-[#6f6f6f]">↑↓ choose · Enter add · Esc close</div>
      </div>
    </>
  );
}
