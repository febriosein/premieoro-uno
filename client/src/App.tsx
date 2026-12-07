import { X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CompareSlider } from './components/CompareSlider';
import { DestinationWizard } from './components/DestinationWizard';
import { DropZone } from './components/DropZone';
import { ExportPanel } from './components/ExportPanel';
import { JobProgressAndResult } from './components/JobProgressAndResult';
import { SubtitleAiPanel } from './components/SubtitleAiPanel';
import { EffectControlsPanel } from './components/premiere/EffectControlsPanel';
import { EffectsBrowserPanel } from './components/premiere/EffectsBrowserPanel';
import { PasteAttributesModal } from './components/premiere/PasteAttributesModal';
import { PremiereStatusBar } from './components/premiere/PremiereStatusBar';
import { PremiereTimeline } from './components/premiere/PremiereTimeline';
import {
  PremiereTopBar,
  type WorkspaceMode,
} from './components/premiere/PremiereTopBar';
import { ProgramMonitor } from './components/premiere/ProgramMonitor';
import { ProjectBinPanel } from './components/premiere/ProjectBinPanel';
import { usePanelLayout } from './hooks/usePanelLayout';
import { useSequencePlayback } from './hooks/useSequencePlayback';
import {
  analyzeVideoJob,
  buildSequenceExportPayload,
  cancelConversionJob,
  cancelWhisperTranscription,
  deleteSubtitleFile,
  deleteVideoJob,
  downloadWhisperModelApi,
  fetchCapabilities,
  fetchSessionJobs,
  redetectJobSilences,
  requestSequenceComparisonSample,
  saveSubtitleCuesApi,
  startBatchConversion,
  startSequenceConversion,
  startWhisperTranscription,
  subscribeToJobEvents,
  subscribeToTranscribeEvents,
  triggerSnapshotDownload,
  uploadSubtitleFile,
  uploadVideoBatch,
  uploadVideoFile,
} from './lib/api';
import {
  computeSequenceBitratePreview,
  sequenceToCompatEdl,
} from './lib/bitratePreview';
import {
  deleteCustomPreset,
  loadCustomPresets,
  saveCustomPreset,
} from './lib/customPresets';
import {
  deleteEffectPreset,
  loadEffectPresets,
  saveEffectPreset,
} from './lib/effectPresets';
import {
  notifyConversionDone,
  requestDesktopNotificationPermission,
  updateTabProgressTitle,
} from './lib/notifications';
import {
  applyPlatformPresetToSequence,
  buildClipsForMedia,
  createEmptySequenceState,
  createSequenceForFirstMedia,
  getClipDuration,
  getClipEnd,
  getClipFixedVideo,
  opAddAppliedEffect,
  opAddTitleClip,
  opApplyTransition,
  opDeleteClips,
  opPasteClipAttributes,
  opRazorSplit,
  opSetClipParamSmart,
  opUpdateFixedVideo,
  useSequenceStore,
} from './state/sequenceStore';
import type {
  PremiereToolId,
  SavedEffectPreset,
  TimelineClip,
} from './types/sequence';
import type {
  BatchItem,
  HardwareEncoderInfo,
  PlatformPreset,
  SamplePreviewResult,
  SavedCustomPreset,
  SessionJobSummary,
  SizeUnit,
  SubtitleCue,
  TranscribeProgressEvent,
  VideoAnalysis,
  VideoMetadata,
  WhisperStatus,
} from './types/video';

type LeftDockTab = 'project' | 'effects' | 'fx_browser';
type RightDockTab = 'presets' | 'captions' | 'export';
type FocusedPanel = 'left' | 'monitor' | 'right' | 'timeline';

function bytesToInputState(bytes: number | undefined): { value: string; unit: SizeUnit } {
  const safe = bytes && bytes > 0 ? bytes : 10 * 1024 * 1024;
  if (safe < 1024 * 1024) {
    return { value: String(Math.round(safe / 1024)), unit: 'KB' };
  }
  const mb = safe / (1024 * 1024);
  return { value: Number(mb.toFixed(2)).toString(), unit: 'MB' };
}

export function App() {
  // Premiere Workspace & Panel Layout
  const [workspace, setWorkspace] = useState<WorkspaceMode>('editing');
  const [leftTab, setLeftTab] = useState<LeftDockTab>('project');
  const [rightTab, setRightTab] = useState<RightDockTab>('export');
  const [focusedPanel, setFocusedPanel] = useState<FocusedPanel>('monitor');
  const [activeTool, setActiveTool] = useState<PremiereToolId>('select');
  const [selectedClipIds, setSelectedClipIds] = useState<string[]>([]);
  const [showSilenceDrawer, setShowSilenceDrawer] = useState(false);
  const [showShortcutsModal, setShowShortcutsModal] = useState(false);
  const [showResultModal, setShowResultModal] = useState(false);
  const [motionOverlayActive, setMotionOverlayActive] = useState(false);
  const [maskOverlayActive, setMaskOverlayActive] = useState(false);
  const [globalFxMuted, setGlobalFxMuted] = useState(false);
  const [copiedAttributesClip, setCopiedAttributesClip] = useState<TimelineClip | null>(null);
  const [showPasteAttributesModal, setShowPasteAttributesModal] = useState(false);
  const [savedEffectPresets, setSavedEffectPresets] = useState<SavedEffectPreset[]>(() =>
    loadEffectPresets()
  );
  const [zoomFitSignal, setZoomFitSignal] = useState(0);
  const [zoomDeltaSignal, setZoomDeltaSignal] = useState({ seq: 0, factor: 1 });

  const { layout, activeDivider, beginResize, resetLayout } = usePanelLayout();

  // Hidden file inputs for menu & panel import triggers
  const mediaInputRef = useRef<HTMLInputElement | null>(null);
  const subtitleInputRef = useRef<HTMLInputElement | null>(null);

  // Centralized Multi-Track Premiere Sequence NLE Store (60-step Undo/Redo + Clipboard)
  const {
    sequence,
    resetSequence,
    commit: commitSequence,
    replaceSilent: replaceSequenceSilent,
    undo,
    redo,
    canUndo,
    canRedo,
    hasClipboard,
    copyClips,
    pasteClipsAt,
    addMarker,
  } = useSequenceStore();

  // Real-Time Multi-Track Playback Engine (V1 + V2 PiP + V3 Titles + A1/A2 Web Audio + Stereo VU Meter)
  const {
    v1VideoRef,
    v2VideoRef,
    currentTime,
    sequenceDuration,
    isPlaying,
    loopPlayback,
    setLoopPlayback,
    audioLevels,
    activeLayers,
    seek,
    pause,
    togglePlayPause,
    playInToOut,
    shuttleForward,
    shuttleReverse,
  } = useSequencePlayback(sequence, globalFxMuted);

  // System capabilities & history
  const [platformPresets, setPlatformPresets] = useState<PlatformPreset[]>([]);
  const [hardwareInfo, setHardwareInfo] = useState<HardwareEncoderInfo | null>(null);
  const [whisperStatus, setWhisperStatus] = useState<WhisperStatus | null>(null);
  const [customPresets, setCustomPresets] = useState<SavedCustomPreset[]>(() =>
    loadCustomPresets()
  );
  const [sessionHistory, setSessionHistory] = useState<SessionJobSummary[]>([]);

  // Project Bin media items & per-job metadata/analysis/captions
  const [batchItems, setBatchItems] = useState<BatchItem[]>([]);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [analysesByJob, setAnalysesByJob] = useState<Record<string, VideoAnalysis>>({});
  const [analyzingJobIds, setAnalyzingJobIds] = useState<Record<string, boolean>>({});
  const [cuesByJob, setCuesByJob] = useState<Record<string, SubtitleCue[]>>({});
  const [transcribeEventsByJob, setTranscribeEventsByJob] = useState<
    Record<string, TranscribeProgressEvent>
  >({});
  const [isSavingCues, setIsSavingCues] = useState(false);

  // Upload & error state
  const [isUploading, setIsUploading] = useState(false);
  const [uploadPercent, setUploadPercent] = useState(0);
  const [globalError, setGlobalError] = useState<string | null>(null);

  const [targetSizeInput, setTargetSizeInput] = useState('10');
  const [sizeUnit, setSizeUnit] = useState<SizeUnit>('MB');

  // 3-second before/after sample preview
  const [isGeneratingSample, setIsGeneratingSample] = useState(false);
  const [sampleResult, setSampleResult] = useState<SamplePreviewResult | null>(null);

  const sseUnsubsRef = useRef<Map<string, () => void>>(new Map());
  const transcribeUnsubsRef = useRef<Map<string, () => void>>(new Map());
  const saveCuesTimerRef = useRef<number | null>(null);

  const mediaMap = useMemo(() => {
    const map: Record<string, VideoMetadata> = {};
    for (const item of batchItems) {
      map[item.metadata.jobId] = item.metadata;
    }
    return map;
  }, [batchItems]);

  const activeItem = useMemo(
    () => batchItems.find((b) => b.metadata.jobId === activeJobId) ?? batchItems[0] ?? null,
    [batchItems, activeJobId]
  );
  const primaryMeta = activeItem?.metadata ?? null;
  const activeJobEvent = activeItem?.event ?? null;
  const activeAnalysis = primaryMeta ? analysesByJob[primaryMeta.jobId] ?? null : null;
  const isAnalyzingActive = primaryMeta ? Boolean(analyzingJobIds[primaryMeta.jobId]) : false;
  const activeCues = primaryMeta ? cuesByJob[primaryMeta.jobId] ?? [] : [];
  const activeTranscribeEvent = primaryMeta
    ? transcribeEventsByJob[primaryMeta.jobId] ?? null
    : null;

  const isConvertingActive =
    activeJobEvent?.status === 'converting' || activeJobEvent?.status === 'queued';
  const anyJobBusy = batchItems.some(
    (b) => b.event?.status === 'converting' || b.event?.status === 'queued'
  );

  // Selected Clip for Effect Controls
  const selectedClip = useMemo(() => {
    const firstId = selectedClipIds[0];
    if (!firstId) return null;
    return sequence.clips.find((c) => c.id === firstId) ?? null;
  }, [selectedClipIds, sequence.clips]);

  // Initial load of capabilities & session history
  useEffect(() => {
    void fetchCapabilities()
      .then((cap) => {
        setPlatformPresets(cap.presets);
        setHardwareInfo(cap.hardware);
        setWhisperStatus(cap.whisper);
      })
      .catch(() => undefined);

    void fetchSessionJobs().then(setSessionHistory).catch(() => undefined);

    return () => {
      for (const unsub of sseUnsubsRef.current.values()) unsub();
      sseUnsubsRef.current.clear();
      for (const unsub of transcribeUnsubsRef.current.values()) unsub();
      transcribeUnsubsRef.current.clear();
      if (saveCuesTimerRef.current) window.clearTimeout(saveCuesTimerRef.current);
      updateTabProgressTitle(null);
    };
  }, []);

  // Tab title live progress
  useEffect(() => {
    const running = batchItems.find((b) => b.event?.status === 'converting');
    if (running?.event) {
      updateTabProgressTitle(running.event.percent, running.metadata.originalName.slice(0, 18));
    } else {
      updateTabProgressTitle(null);
    }
  }, [batchItems]);

  const triggerAnalysisForJob = useCallback(async (meta: VideoMetadata) => {
    setAnalyzingJobIds((prev) => ({ ...prev, [meta.jobId]: true }));
    try {
      const result = await analyzeVideoJob(meta.jobId);
      setAnalysesByJob((prev) => ({ ...prev, [meta.jobId]: result }));
    } catch {
      // Progressive enhancement
    } finally {
      setAnalyzingJobIds((prev) => ({ ...prev, [meta.jobId]: false }));
    }
  }, []);

  // Drop or insert media from Project Bin onto Timeline
  const handleDropBinMedia = useCallback(
    (jobId: string, requestedTrackId: string, dropTime: number) => {
      const meta = mediaMap[jobId];
      if (!meta) return;
      const requestedTrack = sequence.tracks.find((t) => t.id === requestedTrackId);

      let targetV = 'V1';
      let targetA = 'A1';
      if (meta.mediaType === 'audio') {
        targetA = requestedTrack?.kind === 'audio' ? requestedTrack.id : 'A2';
      } else {
        targetV = requestedTrack?.kind === 'video' ? requestedTrack.id : 'V1';
        targetA = targetV === 'V2' || targetV === 'V3' ? 'A2' : 'A1';
      }

      const newClips = buildClipsForMedia(meta, dropTime, targetV, targetA);
      commitSequence((prev) => ({ ...prev, clips: [...prev.clips, ...newClips] }));
      if (newClips[0]) setSelectedClipIds([newClips[0].id]);
    },
    [commitSequence, mediaMap, sequence.tracks]
  );

  const handleInsertBinMediaAtPlayhead = useCallback(
    (jobId: string) => {
      const meta = mediaMap[jobId];
      if (!meta) return;
      const isAudio = meta.mediaType === 'audio';
      const hasA1Clips = sequence.clips.some((c) => c.trackId === 'A1');
      const targetTrack = isAudio ? (hasA1Clips ? 'A2' : 'A1') : 'V1';
      const startPos = isAudio
        ? currentTime
        : Math.max(
            currentTime,
            ...sequence.clips.filter((c) => c.trackId === 'V1').map((c) => getClipEnd(c))
          );
      handleDropBinMedia(jobId, targetTrack, Number.isFinite(startPos) ? startPos : currentTime);
    },
    [currentTime, handleDropBinMedia, mediaMap, sequence.clips]
  );

  const handleFilesSelected = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      setGlobalError(null);
      setIsUploading(true);
      setUploadPercent(0);

      try {
        let uploadedMetas: VideoMetadata[] = [];
        if (files.length === 1) {
          const single = await uploadVideoFile(files[0], setUploadPercent);
          uploadedMetas = [single];
        } else {
          const res = await uploadVideoBatch(files, setUploadPercent);
          uploadedMetas = res.items;
          if (res.errors.length > 0) {
            setGlobalError(
              `Some files failed to import: ${res.errors
                .map((e) => `${e.fileName} (${e.error})`)
                .join(', ')}`
            );
          }
        }

        if (uploadedMetas.length === 0) return;

        setBatchItems((prev) => [
          ...prev,
          ...uploadedMetas.map((m) => ({ metadata: m, event: null })),
        ]);

        // Run background analysis for each newly imported media
        for (const m of uploadedMetas) {
          void triggerAnalysisForJob(m);
        }

        if (!activeJobId || sequence.clips.length === 0) {
          const first = uploadedMetas[0];
          const initSeq = createSequenceForFirstMedia(first);
          setActiveJobId(first.jobId);
          resetSequence(initSeq);
          setSelectedClipIds(initSeq.clips[0] ? [initSeq.clips[0].id] : []);
          seek(0);
          const sz = bytesToInputState(initSeq.settings.output.targetSizeBytes);
          setTargetSizeInput(sz.value);
          setSizeUnit(sz.unit);
          if (workspace === 'import') setWorkspace('editing');
        } else {
          if (workspace === 'import') setWorkspace('editing');
        }
      } catch (err) {
        setGlobalError(err instanceof Error ? err.message : 'Failed to import media.');
      } finally {
        setIsUploading(false);
      }
    },
    [activeJobId, resetSequence, seek, sequence.clips.length, triggerAnalysisForJob, workspace]
  );

  const attachJobSse = useCallback((jobId: string, fileName: string) => {
    sseUnsubsRef.current.get(jobId)?.();
    const unsub = subscribeToJobEvents(
      jobId,
      (evt) => {
        setBatchItems((prev) =>
          prev.map((item) =>
            item.metadata.jobId === jobId ? { ...item, event: evt } : item
          )
        );
        if (evt.status === 'completed') {
          setShowResultModal(true);
          notifyConversionDone(
            'MP4 Studio Pro — Sequence Export Complete',
            `${evt.outputFileName ?? fileName} is ready to download.`
          );
          void fetchSessionJobs().then(setSessionHistory).catch(() => undefined);
        }
      },
      (errMsg) => setGlobalError(errMsg)
    );
    sseUnsubsRef.current.set(jobId, unsub);
  }, []);

  // Unified Sequence Bitrate Plan & Compat EDL
  const plan = useMemo(() => {
    if (!primaryMeta || sequence.clips.length === 0) return null;
    return computeSequenceBitratePreview(sequence, primaryMeta);
  }, [primaryMeta, sequence]);

  const compatEdl = useMemo(() => {
    if (!primaryMeta) return null;
    return sequenceToCompatEdl(sequence, primaryMeta);
  }, [primaryMeta, sequence]);

  const handleStartConvertSequence = useCallback(async () => {
    if (!primaryMeta || !plan || !plan.feasible || isConvertingActive) return;
    requestDesktopNotificationPermission();
    setGlobalError(null);
    setShowResultModal(false);

    try {
      setBatchItems((prev) =>
        prev.map((item) =>
          item.metadata.jobId === primaryMeta.jobId
            ? {
                ...item,
                event: {
                  jobId: primaryMeta.jobId,
                  status: 'converting',
                  pass: 1,
                  totalPasses: plan.twoPass ? 2 : 1,
                  percent: 0,
                  speed: null,
                  etaSeconds: null,
                  message: 'Initializing multi-track sequence render...',
                  format: sequence.settings.output.format,
                },
              }
            : item
        )
      );

      const payload = buildSequenceExportPayload(primaryMeta.jobId, sequence, activeCues);
      await startSequenceConversion(payload);
      attachJobSse(primaryMeta.jobId, primaryMeta.originalName);
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Failed to start sequence export.');
      setBatchItems((prev) =>
        prev.map((item) =>
          item.metadata.jobId === primaryMeta.jobId ? { ...item, event: null } : item
        )
      );
    }
  }, [activeCues, attachJobSse, isConvertingActive, plan, primaryMeta, sequence]);

  const markWorkAreaIn = useCallback(() => {
    commitSequence((prev) => ({
      ...prev,
      workAreaIn: Number(currentTime.toFixed(2)),
      workAreaOut:
        prev.workAreaOut !== null && prev.workAreaOut > currentTime + 0.1
          ? prev.workAreaOut
          : Math.max(Number((currentTime + 0.2).toFixed(2)), sequenceDuration),
    }));
  }, [commitSequence, currentTime, sequenceDuration]);

  const markWorkAreaOut = useCallback(() => {
    commitSequence((prev) => ({
      ...prev,
      workAreaIn:
        prev.workAreaIn !== null && prev.workAreaIn < currentTime - 0.1 ? prev.workAreaIn : 0,
      workAreaOut: Number(Math.max(0.2, currentTime).toFixed(2)),
    }));
  }, [commitSequence, currentTime]);

  const clearWorkArea = useCallback(() => {
    commitSequence((prev) => ({ ...prev, workAreaIn: null, workAreaOut: null }));
  }, [commitSequence]);

  const addEditAtPlayhead = useCallback(() => {
    if (isConvertingActive) return;
    commitSequence((prev) => opRazorSplit(prev, currentTime, { allTracks: true }));
  }, [commitSequence, currentTime, isConvertingActive]);

  const handleAddTitleAtPlayhead = useCallback(() => {
    const createdId = `title-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    commitSequence((prev) =>
      opAddTitleClip(prev, currentTime, 'Title Graphic', 4, createdId).state
    );
    setSelectedClipIds([createdId]);
    setLeftTab('effects');
    seek(Number((currentTime + 0.3).toFixed(2)));
  }, [commitSequence, currentTime, seek]);

  // Complete Adobe Premiere Pro Keyboard Shortcuts
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.files ?? []).filter(
        (f) => f.type.startsWith('video/') || f.type.startsWith('audio/')
      );
      if (files.length > 0 && !isUploading) {
        e.preventDefault();
        void handleFilesSelected(files);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      const key = e.key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;

      // Global Cmd/Ctrl shortcuts
      if (mod && key === 'z') {
        if (inInput) return;
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if (mod && key === 'y') {
        if (inInput) return;
        e.preventDefault();
        redo();
        return;
      }
      if (mod && key === 'i') {
        e.preventDefault();
        mediaInputRef.current?.click();
        return;
      }
      if (mod && key === 'm') {
        e.preventDefault();
        setRightTab('export');
        void handleStartConvertSequence();
        return;
      }

      if (inInput) return;

      if (mod && key === 'k' && !isConvertingActive) {
        e.preventDefault();
        addEditAtPlayhead();
        return;
      }
      if (mod && key === 'c' && selectedClipIds.length > 0) {
        e.preventDefault();
        copyClips(selectedClipIds);
        const firstClip = sequence.clips.find((c) => c.id === selectedClipIds[0]);
        if (firstClip) setCopiedAttributesClip(firstClip);
        return;
      }
      if (mod && e.altKey && key === 'v' && copiedAttributesClip && selectedClipIds.length > 0 && !isConvertingActive) {
        e.preventDefault();
        setShowPasteAttributesModal(true);
        return;
      }
      if (mod && key === 'x' && selectedClipIds.length > 0 && !isConvertingActive) {
        e.preventDefault();
        copyClips(selectedClipIds);
        commitSequence((prev) => opDeleteClips(prev, selectedClipIds, false));
        setSelectedClipIds([]);
        return;
      }
      if (mod && key === 'v' && hasClipboard && !isConvertingActive) {
        e.preventDefault();
        const pastedIds = pasteClipsAt(currentTime);
        if (pastedIds.length > 0) setSelectedClipIds(pastedIds);
        return;
      }
      if (mod && key === 'd' && selectedClipIds.length > 0 && !isConvertingActive) {
        e.preventDefault();
        const transType = e.shiftKey ? 'constant_power' : 'cross_dissolve';
        commitSequence((prev) =>
          opApplyTransition(prev, selectedClipIds, 'both', transType, 0.5)
        );
        return;
      }

      // Alt+X: Clear In/Out Work Area
      if (e.altKey && key === 'x') {
        e.preventDefault();
        clearWorkArea();
        return;
      }

      // 12 Adobe Premiere Pro Tools
      if (!mod && !e.altKey) {
        if (key === 'v') {
          setActiveTool('select');
          return;
        }
        if (key === 'a') {
          setActiveTool(e.shiftKey ? 'track_backward' : 'track_forward');
          return;
        }
        if (key === 'b') {
          setActiveTool('ripple');
          return;
        }
        if (key === 'n') {
          setActiveTool('rolling');
          return;
        }
        if (key === 'r') {
          setActiveTool('rate_stretch');
          return;
        }
        if (key === 'c') {
          setActiveTool('razor');
          return;
        }
        if (key === 'y') {
          setActiveTool('slip');
          return;
        }
        if (key === 'u') {
          setActiveTool('slide');
          return;
        }
        if (key === 'p') {
          setActiveTool('pen');
          return;
        }
        if (key === 'h') {
          setActiveTool('hand');
          return;
        }
        if (key === 'z') {
          setActiveTool('zoom');
          return;
        }
        if (key === 't') {
          setActiveTool('type');
          return;
        }
        if (key === 's') {
          commitSequence((prev) => ({ ...prev, snapEnabled: !prev.snapEnabled }));
          return;
        }
        if (key === 'm') {
          addMarker(currentTime);
          return;
        }
        if (key === 'e' && e.shiftKey && selectedClipIds.length > 0 && !isConvertingActive) {
          const idSet = new Set(selectedClipIds);
          commitSequence((prev) => ({
            ...prev,
            clips: prev.clips.map((c) =>
              idSet.has(c.id) ? { ...c, disabled: !c.disabled } : c
            ),
          }));
          return;
        }
        if (e.key === '\\') {
          e.preventDefault();
          setZoomFitSignal((n) => n + 1);
          return;
        }
        if (e.key === '=' || e.key === '+') {
          e.preventDefault();
          setZoomDeltaSignal((prev) => ({ seq: prev.seq + 1, factor: 1.3 }));
          return;
        }
        if (e.key === '-') {
          e.preventDefault();
          setZoomDeltaSignal((prev) => ({ seq: prev.seq + 1, factor: 0.77 }));
          return;
        }
      }

      if (sequence.clips.length === 0) return;

      // Playback, Mark I/O, Frame Step, Delete/Ripple Delete
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlayPause();
      } else if (key === 'i') {
        e.preventDefault();
        markWorkAreaIn();
      } else if (key === 'o') {
        e.preventDefault();
        markWorkAreaOut();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedClipIds.length > 0 && !isConvertingActive) {
          e.preventDefault();
          commitSequence((prev) => opDeleteClips(prev, selectedClipIds, e.shiftKey));
          setSelectedClipIds([]);
        }
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        const step = e.shiftKey ? 1 : 1 / Math.max(10, primaryMeta?.fps || 30);
        seek(currentTime - step);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        const step = e.shiftKey ? 1 : 1 / Math.max(10, primaryMeta?.fps || 30);
        seek(currentTime + step);
      } else if (key === 'k') {
        e.preventDefault();
        pause();
      } else if (key === 'l') {
        e.preventDefault();
        shuttleForward();
      } else if (key === 'j') {
        e.preventDefault();
        shuttleReverse();
      }
    };

    window.addEventListener('paste', onPaste);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [
    addEditAtPlayhead,
    addMarker,
    clearWorkArea,
    commitSequence,
    copiedAttributesClip,
    copyClips,
    currentTime,
    handleFilesSelected,
    handleStartConvertSequence,
    hasClipboard,
    isConvertingActive,
    isUploading,
    markWorkAreaIn,
    markWorkAreaOut,
    pasteClipsAt,
    pause,
    primaryMeta?.fps,
    redo,
    seek,
    selectedClipIds,
    sequence.clips,
    shuttleForward,
    shuttleReverse,
    togglePlayPause,
    undo,
  ]);

  const handleWorkspaceChange = (ws: WorkspaceMode) => {
    setWorkspace(ws);
    if (ws === 'captions') {
      setRightTab('captions');
      setFocusedPanel('right');
    } else if (ws === 'export') {
      setRightTab('export');
      setFocusedPanel('right');
    } else if (ws === 'editing') {
      setFocusedPanel('monitor');
    }
  };

  const handleConvertAllBatch = async () => {
    if (!compatEdl || batchItems.length === 0) return;
    requestDesktopNotificationPermission();
    setGlobalError(null);
    const eligible = batchItems.filter(
      (b) =>
        b.metadata.mediaType !== 'audio' &&
        b.event?.status !== 'converting' &&
        b.event?.status !== 'queued'
    );
    if (eligible.length === 0) return;

    try {
      const res = await startBatchConversion(
        eligible.map((e) => e.metadata.jobId),
        compatEdl
      );
      for (const q of res.queued) {
        const match = eligible.find((e) => e.metadata.jobId === q.jobId);
        attachJobSse(q.jobId, match?.metadata.originalName ?? 'video');
      }
      if (res.failed.length > 0) {
        setGlobalError(`Batch errors: ${res.failed.map((f) => f.error).join('; ')}`);
      }
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Batch export failed.');
    }
  };

  const handleRemoveJob = async (jobId: string) => {
    sseUnsubsRef.current.get(jobId)?.();
    sseUnsubsRef.current.delete(jobId);
    const remaining = batchItems.filter((b) => b.metadata.jobId !== jobId);
    setBatchItems(remaining);
    commitSequence((prev) => ({
      ...prev,
      clips: prev.clips.filter((c) => c.mediaJobId !== jobId),
    }));
    if (activeJobId === jobId) {
      setActiveJobId(remaining[0]?.metadata.jobId ?? null);
    }
    await deleteVideoJob(jobId).catch(() => undefined);
    void fetchSessionJobs().then(setSessionHistory).catch(() => undefined);
  };

  const handleClearAll = async () => {
    pause();
    const ids = batchItems.map((b) => b.metadata.jobId);
    for (const id of ids) {
      sseUnsubsRef.current.get(id)?.();
      sseUnsubsRef.current.delete(id);
    }
    setBatchItems([]);
    setActiveJobId(null);
    resetSequence(createEmptySequenceState());
    setSelectedClipIds([]);
    seek(0);
    setGlobalError(null);
    setSampleResult(null);
    setShowResultModal(false);
    setLeftTab('project');
    await Promise.all(ids.map((id) => deleteVideoJob(id).catch(() => undefined)));
    void fetchSessionJobs().then(setSessionHistory).catch(() => undefined);
  };

  const handleOpenSessionHistoryJob = (jobId: string) => {
    const found = sessionHistory.find((h) => h.jobId === jobId);
    if (!found) return;
    setBatchItems((prev) =>
      prev.some((p) => p.metadata.jobId === jobId)
        ? prev
        : [...prev, { metadata: found.metadata, event: found.latestEvent }]
    );
    const seq = createSequenceForFirstMedia(found.metadata);
    setActiveJobId(found.metadata.jobId);
    resetSequence(seq);
    setSelectedClipIds(seq.clips[0] ? [seq.clips[0].id] : []);
    void triggerAnalysisForJob(found.metadata);
    setWorkspace('editing');
  };

  const handleGenerateSamplePreview = async () => {
    if (!primaryMeta || sequence.clips.length === 0) return;
    setIsGeneratingSample(true);
    setGlobalError(null);
    try {
      const payload = buildSequenceExportPayload(primaryMeta.jobId, sequence, activeCues);
      const sample = await requestSequenceComparisonSample(payload);
      setSampleResult(sample);
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Failed to render 3s sequence sample.');
    } finally {
      setIsGeneratingSample(false);
    }
  };

  const handleSnapshot = async (mode: 'frame' | 'best_thumbnail' | 'contact_sheet') => {
    const v1Clip = activeLayers.v1Layer?.clip;
    const jobId = v1Clip?.mediaJobId ?? primaryMeta?.jobId;
    const ts = activeLayers.v1Layer?.sourceTime ?? currentTime;
    if (!jobId) return;
    try {
      await triggerSnapshotDownload(jobId, mode, ts);
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Snapshot failed.');
    }
  };

  const handleTargetSizeInputChange = (val: string, unit: SizeUnit) => {
    setTargetSizeInput(val);
    setSizeUnit(unit);
    const num = Number(val);
    const bytes =
      Number.isFinite(num) && num > 0
        ? Math.round(num * (unit === 'MB' ? 1024 * 1024 : 1024))
        : 0;
    commitSequence((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        output: { ...prev.settings.output, sizeMode: 'target_size', targetSizeBytes: bytes },
      },
    }));
  };

  const handleUploadSubtitleFile = async (file: File) => {
    if (!primaryMeta) return;
    try {
      const attached = await uploadSubtitleFile(primaryMeta.jobId, file);
      setCuesByJob((prev) => ({ ...prev, [primaryMeta.jobId]: attached.cues }));
      commitSequence((prev) => ({
        ...prev,
        settings: {
          ...prev.settings,
          subtitleEnabled: true,
          subtitleFileName: attached.fileName,
        },
      }));
      setRightTab('captions');
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Failed to import subtitle.');
    }
  };

  const handleUpdateSubtitleCues = (nextCues: SubtitleCue[]) => {
    if (!primaryMeta) return;
    const jobId = primaryMeta.jobId;
    setCuesByJob((prev) => ({ ...prev, [jobId]: nextCues }));

    if (saveCuesTimerRef.current) window.clearTimeout(saveCuesTimerRef.current);
    setIsSavingCues(true);
    saveCuesTimerRef.current = window.setTimeout(() => {
      void saveSubtitleCuesApi(jobId, nextCues, sequence.settings.subtitleStyle)
        .then((saved) => {
          commitSequence((prev) => ({
            ...prev,
            settings: { ...prev.settings, subtitleFileName: saved.fileName },
          }));
        })
        .catch(() => undefined)
        .finally(() => setIsSavingCues(false));
    }, 450);
  };

  const handleStartWhisperTranscribe = async (opts: {
    modelId: 'tiny' | 'base' | 'small';
    language: string;
    translateToEnglish: boolean;
    maxCharsPerLine: number;
  }) => {
    if (!primaryMeta) return;
    const jobId = primaryMeta.jobId;
    transcribeUnsubsRef.current.get(jobId)?.();

    setTranscribeEventsByJob((prev) => ({
      ...prev,
      [jobId]: {
        jobId,
        status: 'transcribing',
        percent: 2,
        message: 'Starting offline whisper.cpp transcription...',
      },
    }));

    try {
      await startWhisperTranscription(jobId, opts);
      const unsub = subscribeToTranscribeEvents(
        jobId,
        (evt) => {
          setTranscribeEventsByJob((prev) => ({ ...prev, [jobId]: evt }));
          if (evt.status === 'completed' && evt.cues) {
            setCuesByJob((prev) => ({ ...prev, [jobId]: evt.cues! }));
            commitSequence((prev) => ({
              ...prev,
              settings: {
                ...prev.settings,
                subtitleEnabled: evt.cues!.length > 0,
                subtitleFileName: evt.fileName ?? prev.settings.subtitleFileName,
              },
            }));
            notifyConversionDone(
              'MP4 Studio Pro — AI Captions Ready',
              `${evt.cues.length} caption cues added to Track C1.`
            );
          }
        },
        (errMsg) => {
          setTranscribeEventsByJob((prev) => ({
            ...prev,
            [jobId]: { jobId, status: 'failed', percent: 0, message: errMsg, error: errMsg },
          }));
        }
      );
      transcribeUnsubsRef.current.set(jobId, unsub);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Transcription failed.';
      setTranscribeEventsByJob((prev) => ({
        ...prev,
        [jobId]: { jobId, status: 'failed', percent: 0, message: msg, error: msg },
      }));
    }
  };

  const hasWorkArea =
    sequence.workAreaIn !== null &&
    sequence.workAreaOut !== null &&
    sequence.workAreaOut > sequence.workAreaIn + 0.1;

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#141414] text-[#dcdcdc]">
      {/* Hidden global file pickers (Video + Audio + Subtitles) */}
      <input
        ref={mediaInputRef}
        type="file"
        multiple
        accept="video/*,audio/*,.mkv,.avi,.flv,.wmv,.mov,.mp4,.webm,.m4v,.ts,.3gp,.mp3,.wav,.m4a,.aac,.ogg,.flac,.opus"
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) void handleFilesSelected(Array.from(e.target.files));
          e.target.value = '';
        }}
      />
      <input
        ref={subtitleInputRef}
        type="file"
        accept=".srt,.ass,.ssa,.vtt"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleUploadSubtitleFile(f);
          e.target.value = '';
        }}
      />

      {/* 1. Adobe Premiere Pro Top Menu & Workspace Bar */}
      <PremiereTopBar
        workspace={workspace}
        hasMedia={Boolean(primaryMeta)}
        hasSelection={selectedClipIds.length > 0}
        hasClipboard={hasClipboard}
        hasSubtitles={activeCues.length > 0}
        hasBatch={batchItems.length > 1}
        isBusy={anyJobBusy}
        canUndo={canUndo}
        canRedo={canRedo}
        hardware={hardwareInfo}
        onChangeWorkspace={handleWorkspaceChange}
        onImportMedia={() => mediaInputRef.current?.click()}
        onImportSubtitle={() => subtitleInputRef.current?.click()}
        onSnapshot={(mode) => void handleSnapshot(mode)}
        onClearAll={() => void handleClearAll()}
        onUndo={undo}
        onRedo={redo}
        onCopySelected={() => copyClips(selectedClipIds)}
        onPasteAtPlayhead={() => {
          const ids = pasteClipsAt(currentTime);
          if (ids.length > 0) setSelectedClipIds(ids);
        }}
        onAddMarker={() => addMarker(currentTime)}
        onSplitAtPlayhead={addEditAtPlayhead}
        onOpenSilenceRemover={() => setShowSilenceDrawer(true)}
        onAutoCropBlackBars={() => {
          if (activeAnalysis?.detectedCrop) {
            const d = activeAnalysis.detectedCrop;
            commitSequence((prev) => ({
              ...prev,
              settings: {
                ...prev.settings,
                crop: { ...prev.settings.crop, enabled: true, x: d.x, y: d.y, w: d.w, h: d.h },
              },
            }));
          } else {
            setGlobalError('No letterbox/pillarbox black bars detected in primary clip.');
          }
        }}
        onResetFullDuration={() => {
          if (!primaryMeta) return;
          const fresh = createSequenceForFirstMedia(primaryMeta);
          commitSequence(() => fresh);
          setSelectedClipIds(fresh.clips[0] ? [fresh.clips[0].id] : []);
          seek(0);
        }}
        onOpenComparePreview={() => void handleGenerateSamplePreview()}
        onResetLayout={resetLayout}
        onExportNow={() => {
          setRightTab('export');
          void handleStartConvertSequence();
        }}
        onBatchExportAll={() => void handleConvertAllBatch()}
        onDownloadSrt={() => {
          if (!primaryMeta) return;
          window.location.href = `/api/jobs/${encodeURIComponent(primaryMeta.jobId)}/subtitle/download`;
        }}
        onToggleShortcutsModal={() => setShowShortcutsModal((v) => !v)}
      />

      {/* Optional Global Error Banner */}
      {globalError && (
        <div className="flex shrink-0 items-center justify-between border-b border-rose-500/40 bg-rose-950/60 px-3 py-1 text-[11px] text-rose-200">
          <span>{globalError}</span>
          <button
            type="button"
            onClick={() => setGlobalError(null)}
            className="rounded p-0.5 hover:bg-rose-900"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* 2. Main Workspace Body */}
      {workspace === 'import' ? (
        <div className="flex-1 overflow-y-auto bg-[#161616]">
          <DropZone
            isUploading={isUploading}
            uploadPercent={uploadPercent}
            error={globalError}
            sessionHistory={sessionHistory}
            onFilesSelected={(files) => void handleFilesSelected(files)}
            onSelectSessionJob={handleOpenSessionHistoryJob}
          />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-1 lg:overflow-hidden">
          {/* TOP ROW: Left Dock + Program Monitor + Right Dock */}
          <div className="flex min-h-0 flex-1 flex-col gap-1 lg:flex-row lg:gap-0">
            {/* LEFT DOCK: Project Bin & Effect Controls */}
            <aside
              onMouseDown={() => setFocusedPanel('left')}
              className={`pr-panel flex min-h-[260px] shrink-0 flex-col overflow-hidden lg:min-h-0 ${
                focusedPanel === 'left' ? 'pr-panel-focused' : ''
              }`}
            >
              <div
                className="flex h-full flex-col lg:w-[var(--left-w)]"
                style={{ '--left-w': `${layout.leftWidth}px` } as React.CSSProperties}
              >
                <div className="flex h-[28px] shrink-0 select-none items-center border-b border-[#2b2b2b] bg-[#252525] px-1 text-[11px]">
                  <DockTab
                    active={leftTab === 'project'}
                    focused={focusedPanel === 'left'}
                    label={`Project${batchItems.length > 0 ? ` (${batchItems.length})` : ''}`}
                    onClick={() => setLeftTab('project')}
                  />
                  <DockTab
                    active={leftTab === 'effects'}
                    focused={focusedPanel === 'left'}
                    label="Effect Controls"
                    onClick={() => setLeftTab('effects')}
                  />
                  <DockTab
                    active={leftTab === 'fx_browser'}
                    focused={focusedPanel === 'left'}
                    label="Effects"
                    onClick={() => setLeftTab('fx_browser')}
                  />
                </div>

                {leftTab === 'project' ? (
                  <ProjectBinPanel
                    items={batchItems}
                    activeJobId={activeJobId}
                    sessionHistory={sessionHistory}
                    isBusy={anyJobBusy}
                    onTriggerImport={() => mediaInputRef.current?.click()}
                    onFilesDropped={(files) => void handleFilesSelected(files)}
                    onSelectJob={(id) => {
                      setActiveJobId(id);
                      const firstClip = sequence.clips.find((c) => c.mediaJobId === id);
                      if (firstClip) setSelectedClipIds([firstClip.id]);
                    }}
                    onInsertIntoTimeline={handleInsertBinMediaAtPlayhead}
                    onRemoveJob={(id) => void handleRemoveJob(id)}
                    onConvertAllBatch={() => void handleConvertAllBatch()}
                    onOpenSessionJob={handleOpenSessionHistoryJob}
                  />
                ) : leftTab === 'fx_browser' ? (
                  <EffectsBrowserPanel
                    hasSelectedClip={Boolean(selectedClip)}
                    selectedClipKind={selectedClip?.kind ?? null}
                    savedPresets={savedEffectPresets}
                    disabled={isConvertingActive}
                    onApplyEffect={(fxType) => {
                      if (!selectedClip) return;
                      commitSequence((prev) => opAddAppliedEffect(prev, selectedClip.id, fxType));
                      setLeftTab('effects');
                    }}
                    onApplyTransition={(trType) => {
                      if (!selectedClip) return;
                      commitSequence((prev) =>
                        opApplyTransition(prev, selectedClipIds, 'both', trType, 0.5)
                      );
                    }}
                    onApplyPreset={(preset) => {
                      if (!selectedClip) return;
                      commitSequence((prev) => {
                        let next = prev;
                        for (const fx of preset.appliedEffects) {
                          next = opAddAppliedEffect(next, selectedClip.id, fx);
                        }
                        if (preset.fixedVideo && selectedClip.kind !== 'audio') {
                          next = opUpdateFixedVideo(next, selectedClip.id, preset.fixedVideo);
                        }
                        return next;
                      });
                      setLeftTab('effects');
                    }}
                    onDeletePreset={(id) => setSavedEffectPresets(deleteEffectPreset(id))}
                  />
                ) : (
                  <EffectControlsPanel
                    primaryMeta={primaryMeta}
                    settings={sequence.settings}
                    selectedClip={selectedClip}
                    currentTime={currentTime}
                    resolvedWidth={plan?.outputWidth ?? primaryMeta?.displayWidth ?? 0}
                    resolvedHeight={plan?.outputHeight ?? primaryMeta?.displayHeight ?? 0}
                    detectedCrop={activeAnalysis?.detectedCrop ?? null}
                    motionOverlayActive={motionOverlayActive}
                    maskOverlayActive={maskOverlayActive}
                    hasCopiedAttributes={Boolean(copiedAttributesClip)}
                    disabled={isConvertingActive}
                    onSeek={seek}
                    onToggleMotionOverlay={setMotionOverlayActive}
                    onToggleMaskOverlay={setMaskOverlayActive}
                    onCopyClipAttributes={(c) => setCopiedAttributesClip(c)}
                    onOpenPasteAttributes={() => setShowPasteAttributesModal(true)}
                    onSaveEffectPreset={(c, name) => {
                      const updated = saveEffectPreset({
                        name,
                        category: c.kind === 'audio' ? 'audio' : 'video',
                        fixedVideo: c.fixedVideo,
                        transform: c.transform,
                        fixedAudio: c.fixedAudio,
                        appliedEffects: c.appliedEffects ?? [],
                      });
                      setSavedEffectPresets(updated);
                    }}
                    onCommitSequence={commitSequence}
                    onReplaceSilent={replaceSequenceSilent}
                    onUpdateSelectedClip={(patch) => {
                      if (!selectedClip) return;
                      commitSequence((prev) => ({
                        ...prev,
                        clips: prev.clips.map((c) =>
                          c.id === selectedClip.id ? { ...c, ...patch } : c
                        ),
                      }));
                    }}
                    onUpdateSelectedTitleStyle={(patch) => {
                      if (!selectedClip?.titleStyle) return;
                      commitSequence((prev) => ({
                        ...prev,
                        clips: prev.clips.map((c) =>
                          c.id === selectedClip.id && c.titleStyle
                            ? {
                                ...c,
                                name: patch.text ? patch.text.slice(0, 24) : c.name,
                                titleStyle: { ...c.titleStyle, ...patch },
                              }
                            : c
                        ),
                      }));
                    }}
                    onChangeResolution={(patch) =>
                      commitSequence((prev) => ({
                        ...prev,
                        settings: {
                          ...prev.settings,
                          resolutionPreset:
                            patch.resolutionPreset ?? prev.settings.resolutionPreset,
                          customWidth: patch.customWidth ?? prev.settings.customWidth,
                          customHeight: patch.customHeight ?? prev.settings.customHeight,
                          preventUpscale: patch.preventUpscale ?? prev.settings.preventUpscale,
                        },
                      }))
                    }
                    onChangeCrop={(patch) =>
                      commitSequence((prev) => ({
                        ...prev,
                        settings: {
                          ...prev.settings,
                          crop: { ...prev.settings.crop, ...patch },
                        },
                      }))
                    }
                    onChangeEffects={(patch) =>
                      commitSequence((prev) => ({
                        ...prev,
                        settings: {
                          ...prev.settings,
                          effects: { ...prev.settings.effects, ...patch },
                        },
                      }))
                    }
                    onChangeAudio={(patch) =>
                      commitSequence((prev) => ({
                        ...prev,
                        settings: {
                          ...prev.settings,
                          audio: { ...prev.settings.audio, ...patch },
                        },
                      }))
                    }
                  />
                )}
              </div>
            </aside>

            {/* Left Horizontal Resizer */}
            <div
              data-active={activeDivider === 'left'}
              onPointerDown={(e) => beginResize('left', e)}
              className="pr-splitter-h hidden shrink-0 lg:block"
            />

            {/* CENTER: Multi-Layer Program Monitor */}
            <ProgramMonitor
              v1VideoRef={v1VideoRef}
              v2VideoRef={v2VideoRef}
              primaryMeta={primaryMeta}
              sequence={sequence}
              selectedClip={selectedClip}
              v1Layer={activeLayers.v1Layer}
              v2Layer={activeLayers.v2Layer}
              activeTitles={activeLayers.activeTitles}
              subtitleCues={activeCues}
              currentTime={currentTime}
              sequenceDuration={sequenceDuration}
              isPlaying={isPlaying}
              loopPlayback={loopPlayback}
              activeTool={activeTool}
              globalFxMuted={globalFxMuted}
              motionOverlayActive={motionOverlayActive}
              maskOverlayActive={maskOverlayActive}
              isUploading={isUploading}
              uploadPercent={uploadPercent}
              isGeneratingSample={isGeneratingSample}
              isFocused={focusedPanel === 'monitor'}
              disabled={isConvertingActive}
              onFocus={() => setFocusedPanel('monitor')}
              onFilesDropped={(files) => void handleFilesSelected(files)}
              onTriggerImportClick={() => mediaInputRef.current?.click()}
              onTogglePlayPause={togglePlayPause}
              onPlayInToOut={playInToOut}
              onToggleLoop={() => setLoopPlayback((v) => !v)}
              onToggleGlobalFxMute={() => setGlobalFxMuted((v) => !v)}
              onStepFrame={(dir) => {
                seek(currentTime + dir / Math.max(10, primaryMeta?.fps || 30));
              }}
              onMarkIn={markWorkAreaIn}
              onMarkOut={markWorkAreaOut}
              onChangeCrop={(patch, commit = true) => {
                const fn = commit ? commitSequence : replaceSequenceSilent;
                fn((prev) => ({
                  ...prev,
                  settings: {
                    ...prev.settings,
                    crop: { ...prev.settings.crop, ...patch },
                  },
                }));
              }}
              onUpdateSelectedMotion={(patch, commit) => {
                if (!selectedClip) return;
                const localT = Math.max(
                  0,
                  Math.min(getClipDuration(selectedClip), currentTime - selectedClip.timelineStart)
                );
                const fn = commit ? commitSequence : replaceSequenceSilent;
                fn((prev) => {
                  let next = prev;
                  if (patch.posX !== undefined) {
                    next = opSetClipParamSmart(next, selectedClip.id, 'motion.posX', localT, patch.posX);
                  }
                  if (patch.posY !== undefined) {
                    next = opSetClipParamSmart(next, selectedClip.id, 'motion.posY', localT, patch.posY);
                  }
                  if (patch.scale !== undefined) {
                    next = opSetClipParamSmart(next, selectedClip.id, 'motion.scale', localT, patch.scale);
                  }
                  if (patch.scaleWidth !== undefined) {
                    next = opUpdateFixedVideo(next, selectedClip.id, { uniformScale: false });
                    next = opSetClipParamSmart(
                      next,
                      selectedClip.id,
                      'motion.scaleWidth',
                      localT,
                      patch.scaleWidth
                    );
                  }
                  if (patch.rotation !== undefined) {
                    next = opSetClipParamSmart(
                      next,
                      selectedClip.id,
                      'motion.rotation',
                      localT,
                      patch.rotation
                    );
                  }
                  if (patch.anchorX !== undefined) {
                    next = opSetClipParamSmart(next, selectedClip.id, 'motion.anchorX', localT, patch.anchorX);
                  }
                  if (patch.anchorY !== undefined) {
                    next = opSetClipParamSmart(next, selectedClip.id, 'motion.anchorY', localT, patch.anchorY);
                  }
                  return next;
                });
              }}
              onUpdateSelectedMask={(patch, commit) => {
                if (!selectedClip) return;
                const fn = commit ? commitSequence : replaceSequenceSilent;
                fn((prev) => {
                  const cur = prev.clips.find((c) => c.id === selectedClip.id);
                  if (!cur) return prev;
                  const fv = getClipFixedVideo(cur);
                  return opUpdateFixedVideo(prev, selectedClip.id, {
                    mask: { ...fv.mask, ...patch },
                  });
                });
              }}
              onAddTitleAtPlayhead={handleAddTitleAtPlayhead}
              onSnapshot={(mode) => void handleSnapshot(mode)}
              onGenerateSamplePreview={() => void handleGenerateSamplePreview()}
            />

            {/* Right Horizontal Resizer */}
            <div
              data-active={activeDivider === 'right'}
              onPointerDown={(e) => beginResize('right', e)}
              className="pr-splitter-h hidden shrink-0 lg:block"
            />

            {/* RIGHT DOCK: Presets, Captions AI, Export Media */}
            <aside
              onMouseDown={() => setFocusedPanel('right')}
              className={`pr-panel flex min-h-[300px] shrink-0 flex-col overflow-hidden lg:min-h-0 ${
                focusedPanel === 'right' ? 'pr-panel-focused' : ''
              }`}
            >
              <div
                className="flex h-full flex-col lg:w-[var(--right-w)]"
                style={{ '--right-w': `${layout.rightWidth}px` } as React.CSSProperties}
              >
                <div className="flex h-[28px] shrink-0 select-none items-center border-b border-[#2b2b2b] bg-[#252525] px-1 text-[11px]">
                  <DockTab
                    active={rightTab === 'presets'}
                    focused={focusedPanel === 'right'}
                    label="Presets"
                    onClick={() => setRightTab('presets')}
                  />
                  <DockTab
                    active={rightTab === 'captions'}
                    focused={focusedPanel === 'right'}
                    label={`Captions${activeCues.length > 0 ? ` (${activeCues.length})` : ''}`}
                    onClick={() => setRightTab('captions')}
                  />
                  <DockTab
                    active={rightTab === 'export'}
                    focused={focusedPanel === 'right'}
                    label="Export"
                    onClick={() => setRightTab('export')}
                  />
                </div>

                <div className="flex-1 overflow-y-auto">
                  {!primaryMeta || !compatEdl || !plan ? (
                    <div className="flex h-full items-center justify-center p-5 text-center text-[11px] text-[#787878]">
                      Import video or audio media to configure Delivery Presets, AI Captions, and Export settings.
                    </div>
                  ) : rightTab === 'presets' ? (
                    <DestinationWizard
                      presets={platformPresets}
                      activePresetId={sequence.settings.platformPresetId}
                      edl={compatEdl}
                      outputDuration={plan.outputDuration}
                      customPresets={customPresets}
                      disabled={isConvertingActive}
                      onSelectPlatformPreset={(preset) => {
                        const next = applyPlatformPresetToSequence(
                          sequence,
                          preset,
                          sequence.clips.some((c) => c.kind === 'audio')
                        );
                        commitSequence(() => next);
                        if (next.settings.output.targetSizeBytes) {
                          const sz = bytesToInputState(next.settings.output.targetSizeBytes);
                          setTargetSizeInput(sz.value);
                          setSizeUnit(sz.unit);
                        }
                      }}
                      onTrimToDuration={(maxSec) => {
                        commitSequence((prev) => ({
                          ...prev,
                          workAreaIn: 0,
                          workAreaOut: Number(Math.min(sequenceDuration, maxSec).toFixed(2)),
                          settings: {
                            ...prev.settings,
                            output: { ...prev.settings.output, exportRange: 'in_out' },
                          },
                        }));
                      }}
                      onSpeedUpToFit={(maxSec) => {
                        const needed = Math.min(
                          4,
                          Math.max(1, Number((sequenceDuration / maxSec + 0.02).toFixed(2)))
                        );
                        commitSequence((prev) => ({
                          ...prev,
                          clips: prev.clips.map((c) => ({ ...c, speed: needed })),
                        }));
                      }}
                      onEnableAutoSplitDuration={(maxSec) => {
                        commitSequence((prev) => ({
                          ...prev,
                          settings: {
                            ...prev.settings,
                            output: {
                              ...prev.settings.output,
                              split: {
                                ...prev.settings.output.split,
                                enabled: true,
                                mode: 'duration',
                                maxDurationSec: maxSec,
                              },
                            },
                          },
                        }));
                        setRightTab('export');
                      }}
                      onSaveCustomPreset={(name) =>
                        setCustomPresets(saveCustomPreset(name, compatEdl))
                      }
                      onApplyCustomPreset={(cp) => {
                        commitSequence((prev) => ({
                          ...prev,
                          settings: {
                            ...prev.settings,
                            resolutionPreset: cp.edlTemplate.resolutionPreset,
                            customWidth: cp.edlTemplate.customWidth,
                            customHeight: cp.edlTemplate.customHeight,
                            preventUpscale: cp.edlTemplate.preventUpscale,
                            crop: cp.edlTemplate.crop,
                            effects: cp.edlTemplate.effects,
                            audio: cp.edlTemplate.audio,
                            output: {
                              ...prev.settings.output,
                              ...cp.edlTemplate.output,
                            },
                          },
                        }));
                        if (cp.edlTemplate.output.targetSizeBytes) {
                          const sz = bytesToInputState(cp.edlTemplate.output.targetSizeBytes);
                          setTargetSizeInput(sz.value);
                          setSizeUnit(sz.unit);
                        }
                      }}
                      onDeleteCustomPreset={(id) =>
                        setCustomPresets(deleteCustomPreset(id))
                      }
                    />
                  ) : rightTab === 'captions' ? (
                    <SubtitleAiPanel
                      jobId={primaryMeta.jobId}
                      hasAudio={primaryMeta.hasAudio}
                      duration={primaryMeta.duration}
                      subtitle={{
                        enabled: sequence.settings.subtitleEnabled,
                        fileName: sequence.settings.subtitleFileName,
                        style: sequence.settings.subtitleStyle,
                      }}
                      cues={activeCues}
                      whisperStatus={whisperStatus}
                      transcribeEvent={activeTranscribeEvent}
                      isSavingCues={isSavingCues}
                      disabled={isConvertingActive}
                      onDownloadModel={async (modelId) => {
                        const updated = await downloadWhisperModelApi(modelId);
                        setWhisperStatus(updated);
                      }}
                      onStartTranscribe={handleStartWhisperTranscribe}
                      onCancelTranscribe={() => void cancelWhisperTranscription(primaryMeta.jobId)}
                      onChangeSubtitleConfig={(patch) =>
                        commitSequence((prev) => ({
                          ...prev,
                          settings: {
                            ...prev.settings,
                            subtitleEnabled: patch.enabled ?? prev.settings.subtitleEnabled,
                            subtitleFileName:
                              patch.fileName !== undefined
                                ? patch.fileName
                                : prev.settings.subtitleFileName,
                          },
                        }))
                      }
                      onChangeSubtitleStyle={(stylePatch) =>
                        commitSequence((prev) => ({
                          ...prev,
                          settings: {
                            ...prev.settings,
                            subtitleStyle: {
                              ...prev.settings.subtitleStyle,
                              ...stylePatch,
                            },
                          },
                        }))
                      }
                      onChangeCues={handleUpdateSubtitleCues}
                      onUploadSubtitle={handleUploadSubtitleFile}
                      onRemoveSubtitle={async () => {
                        await deleteSubtitleFile(primaryMeta.jobId);
                        setCuesByJob((prev) => ({ ...prev, [primaryMeta.jobId]: [] }));
                        commitSequence((prev) => ({
                          ...prev,
                          settings: {
                            ...prev.settings,
                            subtitleEnabled: false,
                            subtitleFileName: null,
                          },
                        }));
                      }}
                      onSeekToTime={seek}
                    />
                  ) : (
                    <ExportPanel
                      edl={compatEdl}
                      plan={plan}
                      targetSizeInput={targetSizeInput}
                      sizeUnit={sizeUnit}
                      hasAudio={sequence.clips.some((c) => c.kind === 'audio' && !c.disabled)}
                      hardware={hardwareInfo}
                      isConverting={isConvertingActive}
                      isGeneratingSample={isGeneratingSample}
                      disabled={isConvertingActive}
                      exportRange={sequence.settings.output.exportRange}
                      hasWorkArea={hasWorkArea}
                      onChangeExportRange={(range) =>
                        commitSequence((prev) => ({
                          ...prev,
                          settings: {
                            ...prev.settings,
                            output: { ...prev.settings.output, exportRange: range },
                          },
                        }))
                      }
                      onChangeTargetSizeInput={handleTargetSizeInputChange}
                      onChangeOutput={(patch) =>
                        commitSequence((prev) => ({
                          ...prev,
                          settings: {
                            ...prev.settings,
                            output: { ...prev.settings.output, ...patch },
                          },
                        }))
                      }
                      onChangeSplit={(patch) =>
                        commitSequence((prev) => ({
                          ...prev,
                          settings: {
                            ...prev.settings,
                            output: {
                              ...prev.settings.output,
                              split: { ...prev.settings.output.split, ...patch },
                            },
                          },
                        }))
                      }
                      onChangeAudioMode={(mode) =>
                        commitSequence((prev) => ({
                          ...prev,
                          settings: {
                            ...prev.settings,
                            audio: { ...prev.settings.audio, mode },
                          },
                        }))
                      }
                      onApplyRecommendation={(recommendedPreset) =>
                        commitSequence((prev) => ({
                          ...prev,
                          settings: { ...prev.settings, resolutionPreset: recommendedPreset },
                        }))
                      }
                      onGenerateSamplePreview={() => void handleGenerateSamplePreview()}
                      onStartConvert={() => void handleStartConvertSequence()}
                    />
                  )}
                </div>
              </div>
            </aside>
          </div>

          {/* Vertical Resizer between Top Monitors and Bottom Multi-Track Timeline */}
          <div
            data-active={activeDivider === 'timeline'}
            onPointerDown={(e) => beginResize('timeline', e)}
            className="pr-splitter-v hidden shrink-0 lg:block"
          />

          {/* BOTTOM ROW: Full-Width Premiere Pro 12-Tool Multi-Track Timeline */}
          <div
            className="mt-1 flex min-h-[240px] shrink-0 flex-col lg:mt-0 lg:h-[var(--tl-h)] lg:min-h-0"
            style={{ '--tl-h': `${layout.timelineHeight}px` } as React.CSSProperties}
          >
            <PremiereTimeline
              sequence={sequence}
              mediaMap={mediaMap}
              analysesByJob={analysesByJob}
              activePrimaryJobId={primaryMeta?.jobId ?? null}
              isAnalyzing={isAnalyzingActive}
              subtitleCues={activeCues}
              currentTime={currentTime}
              selectedClipIds={selectedClipIds}
              activeTool={activeTool}
              showSilenceDrawer={showSilenceDrawer}
              audioLevels={audioLevels}
              hasClipboard={hasClipboard}
              hasCopiedAttributes={Boolean(copiedAttributesClip)}
              isFocused={focusedPanel === 'timeline'}
              disabled={isConvertingActive}
              zoomFitSignal={zoomFitSignal}
              zoomDeltaSignal={zoomDeltaSignal}
              onFocus={() => setFocusedPanel('timeline')}
              onSeek={seek}
              onSelectClips={(ids) => {
                setSelectedClipIds(ids);
                if (ids.length === 0) {
                  setMotionOverlayActive(false);
                  setMaskOverlayActive(false);
                } else {
                  const first = sequence.clips.find((c) => c.id === ids[0]);
                  if (first?.kind === 'text' || ids[0].startsWith('title-')) {
                    setLeftTab('effects');
                  }
                }
              }}
              onSelectTool={setActiveTool}
              onCommitSequence={commitSequence}
              onReplaceSilent={replaceSequenceSilent}
              onCopyClips={(ids) => {
                copyClips(ids);
                const first = sequence.clips.find((c) => c.id === ids[0]);
                if (first) setCopiedAttributesClip(first);
              }}
              onPasteAtPlayhead={() => {
                const pasted = pasteClipsAt(currentTime);
                if (pasted.length > 0) setSelectedClipIds(pasted);
              }}
              onOpenPasteAttributes={() => setShowPasteAttributesModal(true)}
              onAddMarkerAtPlayhead={() => addMarker(currentTime)}
              onDropBinMedia={handleDropBinMedia}
              onToggleSilenceDrawer={() => setShowSilenceDrawer((v) => !v)}
              onRedetectSilences={async (db, minSec) => {
                if (!primaryMeta) return;
                const silences = await redetectJobSilences(primaryMeta.jobId, db, minSec);
                setAnalysesByJob((prev) => {
                  const existing = prev[primaryMeta.jobId];
                  if (!existing) return prev;
                  return { ...prev, [primaryMeta.jobId]: { ...existing, silences } };
                });
              }}
              onSelectCaptionCue={(cue) => {
                seek(cue.start);
                setRightTab('captions');
              }}
              onFilesDropped={(files) => void handleFilesSelected(files)}
            />
          </div>
        </div>
      )}

      {/* 3. Premiere Bottom Status & Live Render Progress Bar */}
      <PremiereStatusBar
        metadata={primaryMeta}
        plan={plan}
        jobEvent={activeJobEvent}
        transcribeEvent={activeTranscribeEvent}
        onCancelRender={() => {
          if (primaryMeta) void cancelConversionJob(primaryMeta.jobId);
        }}
        onOpenResultModal={() => setShowResultModal(true)}
      />

      {/* Export Result / Preview Modal */}
      {showResultModal && primaryMeta && activeJobEvent && (
        <JobProgressAndResult
          asModal
          jobEvent={activeJobEvent}
          originalSizeBytes={primaryMeta.fileSizeBytes}
          targetSizeBytes={
            sequence.settings.output.sizeMode === 'target_size' &&
            sequence.settings.output.targetSizeBytes
              ? sequence.settings.output.targetSizeBytes
              : null
          }
          onCancel={() => void cancelConversionJob(primaryMeta.jobId)}
          onResetResult={() => setShowResultModal(false)}
        />
      )}

      {/* Paste Attributes Modal (Ctrl+Alt+V) */}
      <PasteAttributesModal
        open={showPasteAttributesModal}
        sourceClip={copiedAttributesClip}
        targetCount={selectedClipIds.length}
        onClose={() => setShowPasteAttributesModal(false)}
        onApply={(mask) => {
          if (!copiedAttributesClip || selectedClipIds.length === 0) return;
          commitSequence((prev) =>
            opPasteClipAttributes(prev, selectedClipIds, copiedAttributesClip, mask)
          );
        }}
      />

      {/* 3-Second Before/After Comparison Modal */}
      {sampleResult && (
        <CompareSlider sample={sampleResult} onClose={() => setSampleResult(null)} />
      )}

      {/* Complete Adobe Premiere Pro Keyboard Shortcuts Reference Modal */}
      {showShortcutsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-2xl overflow-hidden rounded-[4px] border border-[#3d3d3d] bg-[#1e1e1e] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#2f2f2f] bg-[#252525] px-3.5 py-2.5">
              <h3 className="text-xs font-semibold text-white">
                Adobe Premiere Pro Keyboard Shortcuts
              </h3>
              <button
                type="button"
                onClick={() => setShowShortcutsModal(false)}
                className="rounded p-1 text-[#9e9e9e] hover:bg-[#333] hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="grid max-h-[75vh] grid-cols-1 gap-x-6 gap-y-1.5 overflow-y-auto p-4 text-[11px] sm:grid-cols-2">
              {[
                ['V', 'Selection Tool'],
                ['A / Shift+A', 'Track Select Forward / Backward'],
                ['B', 'Ripple Edit Tool'],
                ['N', 'Rolling Edit Tool'],
                ['R', 'Rate Stretch Tool'],
                ['C (Shift+C)', 'Razor Tool (All Tracks)'],
                ['Y', 'Slip Tool'],
                ['U', 'Slide Tool'],
                ['P', 'Pen Tool (Volume/Opacity Keyframes)'],
                ['H', 'Hand Tool (Pan Timeline)'],
                ['Z (Alt+Click)', 'Zoom Tool (Zoom Out)'],
                ['T', 'Type Tool (Title on V3)'],
                ['S', 'Toggle Magnetic Snap'],
                ['M', 'Add Sequence Marker'],
                ['I / O / Alt+X', 'Mark In / Out / Clear Work Area'],
                ['Del / Shift+Del', 'Lift Delete / Ripple Delete'],
                ['Ctrl + K', 'Add Edit (Cut at Playhead)'],
                ['Ctrl + D', 'Apply Cross Dissolve'],
                ['Ctrl + Shift + D', 'Apply Audio Constant Power Fade'],
                ['Shift + E', 'Enable / Disable Selected Clip'],
                ['Ctrl + C / X / V', 'Copy / Cut / Paste Clip'],
                ['Ctrl + Alt + V', 'Paste Attributes (FX & Keyframes)'],
                ['\\  /  +  /  -', 'Zoom to Fit / Zoom In / Zoom Out'],
                ['Space / J K L', 'Play-Pause / Shuttle Reverse-Stop-Fast'],
                ['← / → / Ctrl+Z', 'Step 1 Frame / Undo & Redo'],
              ].map(([k, desc]) => (
                <div
                  key={k}
                  className="flex items-center justify-between gap-2 border-b border-[#2a2a2a] pb-1"
                >
                  <kbd className="shrink-0 rounded-[2px] border border-[#3d3d3d] bg-[#141414] px-1.5 py-0.5 font-mono text-[10px] text-[#4EA1FF]">
                    {k}
                  </kbd>
                  <span className="truncate text-right text-[#bdbdbd]">{desc}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function DockTab({
  active,
  focused,
  label,
  onClick,
}: {
  active: boolean;
  focused: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`relative mr-0.5 rounded-t-[2px] px-2.5 py-1 text-[11px] font-medium transition ${
        active
          ? focused
            ? 'bg-[#1d1d1d] text-[#4EA1FF]'
            : 'bg-[#1d1d1d] text-[#e0e0e0]'
          : 'text-[#8c8c8c] hover:text-[#d0d0d0]'
      }`}
    >
      {label}
      {active && (
        <span
          className={`absolute right-0 bottom-0 left-0 h-[2px] ${
            focused ? 'bg-[#2680EB]' : 'bg-[#555555]'
          }`}
        />
      )}
    </button>
  );
}

export default App;
