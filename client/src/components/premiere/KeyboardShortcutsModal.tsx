import { Keyboard, Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { SHORTCUT_GROUPS } from '../../lib/premiereShortcuts';

interface KeyboardShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

/** Premiere-style "Keyboard Shortcuts" reference: every shortcut the editor understands, searchable. */
export function KeyboardShortcutsModal({ open, onClose }: KeyboardShortcutsModalProps) {
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    const id = requestAnimationFrame(() => searchRef.current?.focus());
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      cancelAnimationFrame(id);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open, onClose]);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return SHORTCUT_GROUPS;
    return SHORTCUT_GROUPS.map((g) => ({
      ...g,
      items: g.items.filter((it) =>
        `${it.label} ${it.keys} ${it.hint ?? ''} ${g.title}`.toLowerCase().includes(q)
      ),
    })).filter((g) => g.items.length > 0);
  }, [query]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-label="Keyboard Shortcuts"
        className="flex max-h-[86vh] w-full max-w-[860px] flex-col rounded-[4px] border border-[#3a3a3a] bg-[#232323] text-[12px] text-[#dddddd] shadow-2xl"
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[#333333] bg-[#1e1e1e] px-3 py-2">
          <span className="flex items-center gap-2 font-semibold text-[#e6e6e6]">
            <Keyboard className="h-4 w-4 text-[#4EA1FF]" />
            Keyboard Shortcuts
          </span>
          <div className="flex min-w-0 flex-1 items-center justify-end gap-2">
            <label className="flex w-full max-w-[280px] items-center gap-1.5 rounded-[2px] border border-[#3c3c3c] bg-[#161616] px-2 py-1 focus-within:border-[#2680EB]">
              <Search className="h-3.5 w-3.5 shrink-0 text-[#7c7c7c]" />
              <input
                ref={searchRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search a command or key…"
                className="w-full bg-transparent text-[11px] text-[#e0e0e0] outline-none placeholder:text-[#666666]"
              />
            </label>
            <button
              type="button"
              onClick={onClose}
              className="text-[#8c8c8c] hover:text-white"
              aria-label="Close"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {groups.length === 0 ? (
            <p className="py-10 text-center text-[11px] text-[#7c7c7c]">
              No shortcut matches “{query}”.
            </p>
          ) : (
            <div className="columns-1 gap-4 md:columns-2">
              {groups.map((g) => (
                <section key={g.title} className="mb-4 break-inside-avoid">
                  <h3 className="mb-1.5 border-b border-[#333333] pb-1 text-[10px] font-semibold tracking-wider text-[#4EA1FF] uppercase">
                    {g.title}
                  </h3>
                  <ul className="space-y-0.5">
                    {g.items.map((it) => (
                      <li
                        key={`${g.title}-${it.keys}-${it.label}`}
                        className="flex items-start justify-between gap-3 rounded-[2px] px-1 py-1 hover:bg-[#2a2a2a]"
                      >
                        <span className="min-w-0">
                          <span className="block text-[11px] text-[#dedede]">{it.label}</span>
                          {it.hint && (
                            <span className="block text-[10px] text-[#7f7f7f]">{it.hint}</span>
                          )}
                        </span>
                        <KeyCombo keys={it.keys} />
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </div>

        <div className="shrink-0 border-t border-[#333333] px-3 py-1.5 text-[10px] text-[#7c7c7c]">
          Shortcuts work while no text field is focused. Press <KeyCombo keys="?" /> anytime to open this list.
        </div>
      </div>
    </div>
  );
}

function KeyCombo({ keys }: { keys: string }) {
  // "Ctrl+Shift+K / Ctrl+K" → alternatives separated by " / ", keys inside joined by "+"
  const alternatives = keys.split(' / ');
  return (
    <span className="inline-flex shrink-0 flex-wrap items-center justify-end gap-1 align-middle">
      {alternatives.map((alt, i) => (
        <span key={`${alt}-${i}`} className="inline-flex items-center gap-0.5">
          {i > 0 && <span className="px-0.5 text-[10px] text-[#666666]">/</span>}
          {(alt === '+' ? ['+'] : alt.split('+')).map((k, j) => (
            <kbd
              key={`${k}-${j}`}
              className="min-w-[18px] rounded-[3px] border border-[#474747] border-b-[#2f2f2f] bg-[#2f2f2f] px-1 py-[1px] text-center font-mono text-[10px] text-[#e6e6e6]"
            >
              {k}
            </kbd>
          ))}
        </span>
      ))}
    </span>
  );
}
