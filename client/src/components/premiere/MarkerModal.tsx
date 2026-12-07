import { Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatTimecode } from '../../lib/formatters';
import type { SequenceMarker } from '../../types/sequence';

interface MarkerModalProps {
  marker: SequenceMarker | null;
  onClose: () => void;
  onSave: (updated: SequenceMarker) => void;
  onDelete: (id: string) => void;
}

const MARKER_COLORS: Array<{ id: SequenceMarker['color']; label: string; hex: string }> = [
  { id: 'green', label: 'Green', hex: '#22c55e' },
  { id: 'amber', label: 'Amber', hex: '#f59e0b' },
  { id: 'red', label: 'Red', hex: '#ef4444' },
  { id: 'blue', label: 'Blue', hex: '#3b82f6' },
];

export function MarkerModal({ marker, onClose, onSave, onDelete }: MarkerModalProps) {
  const [name, setName] = useState('');
  const [comment, setComment] = useState('');
  const [color, setColor] = useState<SequenceMarker['color']>('green');

  useEffect(() => {
    if (marker) {
      setName(marker.name);
      setComment(marker.comment);
      setColor(marker.color);
    }
  }, [marker]);

  if (!marker) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-[340px] rounded-[4px] border border-[#3a3a3a] bg-[#232323] text-[12px] text-[#dddddd] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#333333] bg-[#1e1e1e] px-3 py-2">
          <span className="font-semibold text-[#e6e6e6]">
            Marker — <span className="font-mono text-[#4EA1FF]">{formatTimecode(marker.time)}</span>
          </span>
          <button
            type="button"
            onClick={onClose}
            className="text-[#8c8c8c] hover:text-white"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-2.5 p-3.5">
          <div>
            <label className="mb-1 block text-[10px] text-[#9b9b9b]">Name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Intro Beat Drop"
              className="w-full rounded-[2px] border border-[#3c3c3c] bg-[#161616] px-2 py-1 text-[11px] text-white outline-none focus:border-[#2680EB]"
            />
          </div>

          <div>
            <label className="mb-1 block text-[10px] text-[#9b9b9b]">Comment</label>
            <textarea
              rows={2}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="Notes for this timestamp..."
              className="w-full resize-none rounded-[2px] border border-[#3c3c3c] bg-[#161616] px-2 py-1 text-[11px] text-white outline-none focus:border-[#2680EB]"
            />
          </div>

          <div>
            <label className="mb-1 block text-[10px] text-[#9b9b9b]">Marker Color</label>
            <div className="flex items-center gap-2">
              {MARKER_COLORS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setColor(c.id)}
                  title={c.label}
                  className={`h-5 w-8 rounded-[2px] border transition ${
                    color === c.id ? 'scale-105 border-white' : 'border-black/40 opacity-75 hover:opacity-100'
                  }`}
                  style={{ backgroundColor: c.hex }}
                />
              ))}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-[#333333] bg-[#1e1e1e] px-3 py-2">
          <button
            type="button"
            onClick={() => {
              onDelete(marker.id);
              onClose();
            }}
            className="inline-flex items-center gap-1 rounded-[2px] px-2 py-1 text-[11px] text-rose-400 hover:bg-rose-500/15"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete
          </button>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-[2px] border border-[#3c3c3c] bg-[#2a2a2a] px-3 py-1 text-[11px] text-[#cccccc] hover:bg-[#353535]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                onSave({ ...marker, name: name.trim() || 'Marker', comment: comment.trim(), color });
                onClose();
              }}
              className="rounded-[2px] bg-[#2680EB] px-3 py-1 text-[11px] font-medium text-white hover:bg-[#1f6fd1]"
            >
              OK
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
