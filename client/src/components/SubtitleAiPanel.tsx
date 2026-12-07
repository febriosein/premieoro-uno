import {
  Bot,
  Captions,
  Check,
  Download,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  XOctagon,
} from 'lucide-react';
import { useRef, useState } from 'react';
import { formatTimecode, parseTimecodeInput } from '../lib/formatters';
import type {
  SubtitleConfig,
  SubtitleCue,
  SubtitleStyleConfig,
  TranscribeProgressEvent,
  WhisperModelId,
  WhisperStatus,
} from '../types/video';

interface SubtitleAiPanelProps {
  jobId: string;
  hasAudio: boolean;
  duration: number;
  subtitle: SubtitleConfig;
  cues: SubtitleCue[];
  whisperStatus: WhisperStatus | null;
  transcribeEvent: TranscribeProgressEvent | null;
  isSavingCues: boolean;
  disabled?: boolean;
  onDownloadModel: (modelId: WhisperModelId) => Promise<void>;
  onStartTranscribe: (opts: {
    modelId: WhisperModelId;
    language: string;
    translateToEnglish: boolean;
    maxCharsPerLine: number;
  }) => Promise<void>;
  onCancelTranscribe: () => void;
  onChangeSubtitleConfig: (patch: Partial<SubtitleConfig>) => void;
  onChangeSubtitleStyle: (patch: Partial<SubtitleStyleConfig>) => void;
  onChangeCues: (cues: SubtitleCue[]) => void;
  onUploadSubtitle: (file: File) => Promise<void>;
  onRemoveSubtitle: () => Promise<void>;
  onSeekToTime: (seconds: number) => void;
}

const LANGUAGES = [
  { code: 'id', label: 'Indonesian (ID)' },
  { code: 'auto', label: 'Auto Detect' },
  { code: 'en', label: 'English (EN)' },
  { code: 'ms', label: 'Malay (MS)' },
  { code: 'ja', label: 'Japanese (JA)' },
  { code: 'ko', label: 'Korean (KO)' },
  { code: 'zh', label: 'Chinese (ZH)' },
  { code: 'ar', label: 'Arabic (AR)' },
];

const COLOR_CHIPS = ['#ffffff', '#fde047', '#67e8f9', '#86efac'];

export function SubtitleAiPanel({
  jobId,
  hasAudio,
  duration,
  subtitle,
  cues,
  whisperStatus,
  transcribeEvent,
  isSavingCues,
  disabled = false,
  onDownloadModel,
  onStartTranscribe,
  onCancelTranscribe,
  onChangeSubtitleConfig,
  onChangeSubtitleStyle,
  onChangeCues,
  onUploadSubtitle,
  onRemoveSubtitle,
  onSeekToTime,
}: SubtitleAiPanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedModel, setSelectedModel] = useState<WhisperModelId>('base');
  const [language, setLanguage] = useState('id');
  const [translateToEnglish, setTranslateToEnglish] = useState(false);
  const [maxCharsPerLine, setMaxCharsPerLine] = useState(42);
  const [downloadingModel, setDownloadingModel] = useState<WhisperModelId | null>(null);
  const [modelError, setModelError] = useState<string | null>(null);

  const isTranscribing = transcribeEvent?.status === 'transcribing';
  const selectedModelInfo = whisperStatus?.models.find((m) => m.id === selectedModel);
  const style: SubtitleStyleConfig = subtitle.style ?? {
    fontSize: 34,
    primaryColor: '#ffffff',
    outlineColor: '#000000',
    position: 'bottom',
    boxBg: true,
  };

  const handleModelDownload = async (id: WhisperModelId) => {
    setModelError(null);
    setDownloadingModel(id);
    try {
      await onDownloadModel(id);
    } catch (err) {
      setModelError(err instanceof Error ? err.message : 'Model download failed.');
    } finally {
      setDownloadingModel(null);
    }
  };

  const handleAddCue = () => {
    const lastEnd = cues.length > 0 ? cues[cues.length - 1].end : 0;
    const start = Number(Math.min(Math.max(0, lastEnd + 0.1), Math.max(0, duration - 1)).toFixed(2));
    const end = Number(Math.min(duration, start + 2.5).toFixed(2));
    if (end <= start) return;
    onChangeCues([
      ...cues,
      { id: `cue-${Date.now()}`, start, end, text: 'New caption text' },
    ]);
    if (!subtitle.enabled) {
      onChangeSubtitleConfig({ enabled: true });
    }
  };

  const handleUpdateCueText = (id: string, text: string) => {
    onChangeCues(cues.map((c) => (c.id === id ? { ...c, text } : c)));
  };

  const handleUpdateCueTime = (id: string, field: 'start' | 'end', raw: string) => {
    const parsed = parseTimecodeInput(raw);
    if (parsed === null) return;
    onChangeCues(
      cues.map((c) => {
        if (c.id !== id) return c;
        if (field === 'start') {
          return { ...c, start: Math.max(0, Math.min(parsed, c.end - 0.1)) };
        }
        return { ...c, end: Math.min(duration, Math.max(parsed, c.start + 0.1)) };
      })
    );
  };

  const handleDeleteCue = (id: string) => {
    onChangeCues(cues.filter((c) => c.id !== id));
  };

  return (
    <div className="space-y-3 p-2.5 text-[11px]">
      {/* Offline AI Transcribe Block */}
      <div className="space-y-2.5 rounded-[3px] border border-[#2f2f2f] bg-[#161616] p-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-semibold text-[#e0e0e0]">
            <Bot className="h-3.5 w-3.5 text-emerald-400" />
            <span>Transcribe Sequence (Offline AI)</span>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept=".srt,.ass,.ssa,.vtt"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void onUploadSubtitle(file);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            disabled={disabled || isTranscribing}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1 rounded-[2px] border border-[#3a3a3a] bg-[#252525] px-2 py-0.5 text-[10px] text-[#d4d4d4] hover:border-[#2680EB]"
          >
            <Upload className="h-3 w-3" /> Import .SRT
          </button>
        </div>

        {/* Local Model Grid */}
        <div className="grid grid-cols-3 gap-1">
          {(whisperStatus?.models ?? []).map((m) => {
            const active = selectedModel === m.id;
            const isDl =
              downloadingModel === m.id || whisperStatus?.activeDownload?.modelId === m.id;
            return (
              <div
                key={m.id}
                onClick={() => setSelectedModel(m.id)}
                className={`cursor-pointer rounded-[2px] border p-1.5 transition ${
                  active
                    ? 'border-[#2680EB] bg-[#2680EB]/20 text-white'
                    : 'border-[#2f2f2f] bg-[#1e1e1e] text-[#bcbcbc] hover:border-[#454545]'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="font-semibold capitalize">{m.id}</span>
                  {m.installed ? (
                    <span className="inline-flex items-center gap-0.5 rounded-[2px] bg-emerald-500/20 px-1 py-0.5 text-[9px] text-emerald-300">
                      <Check className="h-2.5 w-2.5" /> Ready
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={Boolean(downloadingModel)}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleModelDownload(m.id);
                      }}
                      className="rounded-[2px] bg-[#2680EB] px-1.5 py-0.5 text-[9px] font-semibold text-white hover:bg-[#318bf5] disabled:opacity-40"
                    >
                      {isDl ? '...' : 'Get'}
                    </button>
                  )}
                </div>
                <div className="mt-0.5 font-mono text-[9px] text-[#808080]">{m.sizeLabel}</div>
              </div>
            );
          })}
        </div>

        {downloadingModel && (
          <div className="flex items-center gap-1.5 text-[10px] text-[#4EA1FF]">
            <Loader2 className="h-3 w-3 animate-spin" />
            Downloading {downloadingModel} model...
          </div>
        )}
        {modelError && <div className="text-[10px] text-rose-400">{modelError}</div>}

        <div className="grid grid-cols-2 gap-1.5">
          <div>
            <label className="mb-0.5 block text-[10px] text-[#8c8c8c]">Language</label>
            <select
              disabled={disabled || isTranscribing}
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="w-full rounded-[2px] border border-[#3a3a3a] bg-[#222] px-1.5 py-1 text-[11px] text-[#e0e0e0]"
            >
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-0.5 block text-[10px] text-[#8c8c8c]">Max Chars/Line</label>
            <select
              disabled={disabled || isTranscribing}
              value={maxCharsPerLine}
              onChange={(e) => setMaxCharsPerLine(Number(e.target.value))}
              className="w-full rounded-[2px] border border-[#3a3a3a] bg-[#222] px-1.5 py-1 text-[11px] text-[#e0e0e0]"
            >
              <option value={28}>28 (Shorts/Reels)</option>
              <option value={42}>42 (Standard)</option>
              <option value={60}>60 (Wide)</option>
            </select>
          </div>
        </div>

        <label className="flex cursor-pointer items-center gap-1.5 text-[10px] text-[#bdbdbd]">
          <input
            type="checkbox"
            disabled={disabled || isTranscribing}
            checked={translateToEnglish}
            onChange={(e) => setTranslateToEnglish(e.target.checked)}
          />
          Translate directly to English
        </label>

        {isTranscribing ? (
          <div className="space-y-1.5 rounded-[2px] border border-[#2680EB]/40 bg-[#162436] p-2">
            <div className="flex items-center justify-between gap-1 text-[10px]">
              <span className="flex items-center gap-1 truncate text-[#8fc4ff]">
                <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
                {transcribeEvent.message}
              </span>
              <button
                type="button"
                onClick={onCancelTranscribe}
                className="inline-flex items-center gap-0.5 rounded-[2px] border border-rose-500/40 px-1.5 py-0.5 text-[9px] text-rose-300"
              >
                <XOctagon className="h-2.5 w-2.5" /> Stop
              </button>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-sm bg-[#101824]">
              <div
                className="h-full bg-[#2680EB] transition-all duration-150"
                style={{ width: `${transcribeEvent.percent}%` }}
              />
            </div>
          </div>
        ) : (
          <button
            type="button"
            disabled={
              disabled ||
              !hasAudio ||
              !whisperStatus?.binaryInstalled ||
              !selectedModelInfo?.installed
            }
            onClick={() =>
              void onStartTranscribe({
                modelId: selectedModel,
                language,
                translateToEnglish,
                maxCharsPerLine,
              })
            }
            className="flex w-full items-center justify-center gap-1.5 rounded-[2px] bg-[#2680EB] py-1.5 text-[11px] font-semibold text-white transition hover:bg-[#318bf5] disabled:opacity-40"
          >
            <Sparkles className="h-3.5 w-3.5" />
            {!hasAudio
              ? 'No Audio Track'
              : !selectedModelInfo?.installed
              ? `Download "${selectedModel}" First`
              : `Transcribe (${selectedModel.toUpperCase()})`}
          </button>
        )}

        {transcribeEvent?.status === 'failed' && (
          <div className="rounded-[2px] border border-rose-500/40 bg-rose-950/35 px-2 py-1 text-[10px] text-rose-300">
            {transcribeEvent.message}
          </div>
        )}
      </div>

      {/* Caption Track Styling & Cue Editor */}
      <div className="space-y-2 border-t border-[#2b2b2b] pt-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 font-semibold text-[#dcdcdc]">
            <Captions className="h-3.5 w-3.5 text-[#c48f2d]" />
            <span>Captions ({cues.length})</span>
            {isSavingCues && <span className="text-[9px] font-normal text-[#4EA1FF]">Saving...</span>}
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={disabled}
              onClick={handleAddCue}
              className="inline-flex items-center gap-0.5 rounded-[2px] border border-[#3a3a3a] bg-[#252525] px-1.5 py-0.5 text-[10px] text-[#dcdcdc] hover:border-[#2680EB]"
            >
              <Plus className="h-3 w-3" /> Add
            </button>
            {cues.length > 0 && (
              <>
                <a
                  href={`/api/jobs/${encodeURIComponent(jobId)}/subtitle/download`}
                  download={subtitle.fileName || 'subtitle.srt'}
                  className="inline-flex items-center gap-0.5 rounded-[2px] bg-[#2680EB]/25 px-2 py-0.5 text-[10px] font-semibold text-[#7ab8ff] hover:bg-[#2680EB]/40"
                >
                  <Download className="h-3 w-3" /> .SRT
                </a>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => void onRemoveSubtitle()}
                  title="Clear All Captions"
                  className="rounded-[2px] p-1 text-[#808080] hover:text-rose-400"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </>
            )}
          </div>
        </div>

        <div className="space-y-2 rounded-[2px] border border-[#2f2f2f] bg-[#161616] p-2">
          <label className="flex cursor-pointer items-center justify-between font-medium text-[#dcdcdc]">
            <span>Burn Captions into Video (Track C1)</span>
            <input
              type="checkbox"
              disabled={disabled || cues.length === 0}
              checked={subtitle.enabled && cues.length > 0}
              onChange={(e) => onChangeSubtitleConfig({ enabled: e.target.checked })}
            />
          </label>

          {cues.length > 0 && (
            <div className="space-y-1.5 border-t border-[#282828] pt-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex gap-1">
                  {(['top', 'middle', 'bottom'] as const).map((pos) => (
                    <button
                      key={pos}
                      type="button"
                      onClick={() => onChangeSubtitleStyle({ position: pos })}
                      className={`rounded-[2px] border px-2 py-0.5 text-[10px] capitalize ${
                        style.position === pos
                          ? 'border-[#2680EB] bg-[#2680EB]/25 text-white'
                          : 'border-[#333] bg-[#222] text-[#999]'
                      }`}
                    >
                      {pos}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-1">
                  {COLOR_CHIPS.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => onChangeSubtitleStyle({ primaryColor: hex })}
                      className={`h-4 w-4 rounded-full border ${
                        style.primaryColor.toLowerCase() === hex
                          ? 'border-white ring-1 ring-[#2680EB]'
                          : 'border-[#555]'
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between text-[10px] text-[#a8a8a8]">
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={style.boxBg}
                    onChange={(e) => onChangeSubtitleStyle({ boxBg: e.target.checked })}
                  />
                  Background Box
                </label>
                <div className="flex items-center gap-1.5">
                  <span>{style.fontSize}px</span>
                  <input
                    type="range"
                    min={20}
                    max={56}
                    step={2}
                    value={style.fontSize}
                    onChange={(e) => onChangeSubtitleStyle({ fontSize: Number(e.target.value) })}
                    className="pr-slider w-16"
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Cue Cards */}
        {cues.length === 0 ? (
          <div className="rounded-[2px] border border-dashed border-[#333] py-5 text-center text-[10px] text-[#6e6e6e]">
            No caption cues yet. Click <strong>Transcribe</strong> or <strong>Import .SRT</strong>.
          </div>
        ) : (
          <div className="space-y-1.5">
            {cues.map((cue, idx) => (
              <div
                key={cue.id}
                className="space-y-1 rounded-[2px] border border-[#2f2f2f] bg-[#161616] p-2"
              >
                <div className="flex items-center justify-between gap-1">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onSeekToTime(cue.start)}
                      className="rounded-[2px] bg-[#7d5918]/80 px-1.5 py-0.5 font-mono text-[9px] font-bold text-[#f7d27a] hover:bg-[#a67622]"
                    >
                      #{idx + 1}
                    </button>
                    <input
                      type="text"
                      defaultValue={formatTimecode(cue.start)}
                      key={`${cue.id}-s-${cue.start}`}
                      onBlur={(e) => handleUpdateCueTime(cue.id, 'start', e.target.value)}
                      className="w-14 rounded-[2px] border border-[#363636] bg-[#222] px-1 py-0.5 font-mono text-[10px] text-[#4EA1FF]"
                    />
                    <span className="text-[#666]">→</span>
                    <input
                      type="text"
                      defaultValue={formatTimecode(cue.end)}
                      key={`${cue.id}-e-${cue.end}`}
                      onBlur={(e) => handleUpdateCueTime(cue.id, 'end', e.target.value)}
                      className="w-14 rounded-[2px] border border-[#363636] bg-[#222] px-1 py-0.5 font-mono text-[10px] text-[#4EA1FF]"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => handleDeleteCue(cue.id)}
                    className="rounded p-0.5 text-[#707070] hover:text-rose-400"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
                <textarea
                  rows={2}
                  disabled={disabled}
                  value={cue.text}
                  onChange={(e) => handleUpdateCueText(cue.id, e.target.value)}
                  className="w-full resize-none rounded-[2px] border border-[#2e2e2e] bg-[#202020] px-2 py-1 text-[11px] text-[#e6e6e6] focus:border-[#2680EB] focus:outline-none"
                />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
