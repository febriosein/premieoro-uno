import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Eye,
  Film,
  Grid,
  Maximize,
  Pause,
  Play,
  Repeat,
  Sparkles,
  UploadCloud,
} from 'lucide-react';
import { useState, type CSSProperties, type DragEvent, type RefObject } from 'react';
import type {
  ActiveTitleLayer,
  ActiveVideoLayer,
  EvaluatedVisualFx,
} from '../../hooks/useSequencePlayback';
import { formatTimecode } from '../../lib/formatters';
import type {
  BlendMode,
  OpacityMaskConfig,
  PremiereToolId,
  SequenceState,
  ShapeKind,
  TimelineClip,
} from '../../types/sequence';
import type { CropConfig, SubtitleCue, VideoMetadata } from '../../types/video';
import { CropOverlay } from '../CropOverlay';
import { MotionTransformOverlay } from './MotionTransformOverlay';
import { ShapeDrawOverlay, ShapeGraphicLayer, useContainedFrame } from './ShapeGraphics';

interface ProgramMonitorProps {
  v1VideoRef: RefObject<HTMLVideoElement | null>;
  v2VideoRef: RefObject<HTMLVideoElement | null>;
  primaryMeta: VideoMetadata | null;
  sequence: SequenceState;
  selectedClip: TimelineClip | null;
  v1Layer: ActiveVideoLayer | null;
  v2Layer: ActiveVideoLayer | null;
  activeTitles: ActiveTitleLayer[];
  subtitleCues: SubtitleCue[];
  currentTime: number;
  sequenceDuration: number;
  isPlaying: boolean;
  loopPlayback: boolean;
  activeTool: PremiereToolId;
  globalFxMuted: boolean;
  motionOverlayActive: boolean;
  maskOverlayActive: boolean;
  isUploading: boolean;
  uploadPercent: number;
  isGeneratingSample: boolean;
  isFocused: boolean;
  disabled?: boolean;
  onFocus: () => void;
  onFilesDropped: (files: File[]) => void;
  onTriggerImportClick: () => void;
  onTogglePlayPause: () => void;
  onPlayInToOut: () => void;
  onToggleLoop: () => void;
  onToggleGlobalFxMute: () => void;
  onStepFrame: (dir: -1 | 1) => void;
  onMarkIn: () => void;
  onMarkOut: () => void;
  onChangeCrop: (patch: Partial<CropConfig>, commit?: boolean) => void;
  onUpdateSelectedMotion: (
    patch: {
      posX?: number;
      posY?: number;
      scale?: number;
      scaleWidth?: number;
      rotation?: number;
      anchorX?: number;
      anchorY?: number;
    },
    commit: boolean
  ) => void;
  onUpdateSelectedMask: (patch: Partial<OpacityMaskConfig>, commit: boolean) => void;
  onAddTitleAtPlayhead: () => void;
  /** Rectangle / Ellipse tool finished a drag (box normalized to the frame). */
  onDrawShape: (shape: ShapeKind, rect: { x: number; y: number; w: number; h: number }) => void;
  onSnapshot: (mode: 'frame' | 'best_thumbnail' | 'contact_sheet') => void;
  onGenerateSamplePreview: () => void;
}

function positionToClasses(pos: string): string {
  switch (pos) {
    case 'top-left':
      return 'top-3 left-3';
    case 'top-center':
      return 'top-3 left-1/2 -translate-x-1/2';
    case 'top-right':
      return 'top-3 right-3';
    case 'center':
      return 'top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2';
    case 'bottom-left':
      return 'bottom-3 left-3';
    case 'bottom-center':
      return 'bottom-3 left-1/2 -translate-x-1/2';
    default:
      return 'bottom-3 right-3';
  }
}

function blendModeToCss(mode: BlendMode): CSSProperties['mixBlendMode'] {
  switch (mode) {
    case 'hard_light':
      return 'hard-light';
    case 'soft_light':
      return 'soft-light';
    default:
      return mode as CSSProperties['mixBlendMode'];
  }
}

function buildFxTransform(fx: EvaluatedVisualFx): string {
  const parts: string[] = [];
  if (fx.posX !== 0 || fx.posY !== 0) {
    parts.push(`translate(${fx.posX}%, ${fx.posY}%)`);
  }
  if (fx.scale !== 100 || fx.scaleWidth !== 100) {
    parts.push(`scale(${(fx.scaleWidth / 100).toFixed(3)}, ${(fx.scale / 100).toFixed(3)})`);
  }
  if (fx.flipH) parts.push('scaleX(-1)');
  if (fx.flipV) parts.push('scaleY(-1)');
  if (Math.abs(fx.rotation) > 0.01) parts.push(`rotate(${fx.rotation.toFixed(1)}deg)`);
  return parts.join(' ');
}

export function ProgramMonitor({
  v1VideoRef,
  v2VideoRef,
  primaryMeta,
  sequence,
  selectedClip,
  v1Layer,
  v2Layer,
  activeTitles,
  subtitleCues,
  currentTime,
  sequenceDuration,
  isPlaying,
  loopPlayback,
  activeTool,
  globalFxMuted,
  motionOverlayActive,
  maskOverlayActive,
  isUploading,
  uploadPercent,
  isGeneratingSample,
  isFocused,
  disabled = false,
  onFocus,
  onFilesDropped,
  onTriggerImportClick,
  onTogglePlayPause,
  onPlayInToOut,
  onToggleLoop,
  onToggleGlobalFxMute,
  onStepFrame,
  onMarkIn,
  onMarkOut,
  onChangeCrop,
  onUpdateSelectedMotion,
  onUpdateSelectedMask,
  onAddTitleAtPlayhead,
  onDrawShape,
  onSnapshot,
  onGenerateSamplePreview,
}: ProgramMonitorProps) {
  const [showSafeMargins, setShowSafeMargins] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [stageEl, setStageEl] = useState<HTMLDivElement | null>(null);
  const frameAspect =
    primaryMeta && primaryMeta.displayWidth > 0 && primaryMeta.displayHeight > 0
      ? primaryMeta.displayWidth / primaryMeta.displayHeight
      : 16 / 9;
  const frameBox = useContainedFrame(stageEl, frameAspect);
  const shapeTool: ShapeKind | null =
    activeTool === 'rectangle' || activeTool === 'ellipse' ? activeTool : null;

  const hasAnyMedia = sequence.clips.length > 0 || Boolean(primaryMeta);
  const c1Track = sequence.tracks.find((t) => t.id === 'C1');
  const activeCaptionCue =
    sequence.settings.subtitleEnabled &&
    (c1Track?.visible ?? true) &&
    subtitleCues.length > 0
      ? subtitleCues.find((c) => currentTime >= c.start && currentTime <= c.end) ?? null
      : null;

  const useHours = sequenceDuration >= 3600;
  const crop = sequence.settings.crop;

  const vignetteAmt = v1Layer?.fx.vignetteAmount || v2Layer?.fx.vignetteAmount || 0;
  const grainAmt = Math.max(
    v1Layer?.fx.filmGrainAmount ?? 0,
    v2Layer?.fx.filmGrainAmount ?? 0
  );

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    if (
      e.dataTransfer.types.includes('application/x-mp4studio-job') ||
      e.dataTransfer.types.includes('application/x-mp4studio-effect')
    ) {
      return;
    }
    e.preventDefault();
    setIsDraggingFile(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length > 0) onFilesDropped(files);
  };

  return (
    <section
      onMouseDown={onFocus}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingFile(true);
      }}
      onDragLeave={() => setIsDraggingFile(false)}
      onDrop={handleDrop}
      className={`pr-panel flex min-h-0 flex-1 flex-col overflow-hidden ${
        isFocused ? 'pr-panel-focused' : ''
      }`}
    >
      {/* Premiere Panel Tab Header */}
      <div className="flex h-[28px] shrink-0 select-none items-center justify-between border-b border-[#2b2b2b] bg-[#252525] px-2.5 text-[11px]">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={`truncate font-medium ${
              isFocused ? 'text-[#4EA1FF]' : 'text-[#cccccc]'
            }`}
          >
            Program: {hasAnyMedia ? 'Sequence 01' : '(no sequence)'}
          </span>
          {primaryMeta && primaryMeta.displayWidth > 0 && (
            <span className="hidden rounded-[2px] bg-[#1a1a1a] px-1.5 py-0.5 font-mono text-[10px] text-[#9e9e9e] sm:inline">
              {primaryMeta.displayWidth}×{primaryMeta.displayHeight} · {primaryMeta.fps || 30}fps
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {crop.targetAspect !== 'original' && crop.targetAspect !== 'free' && (
            <span className="rounded-[2px] bg-[#2680EB]/25 px-1.5 py-0.5 text-[10px] font-medium text-[#7ab8ff]">
              {crop.targetAspect} ({crop.fill === 'blur' ? 'Blur' : crop.fill === 'solid' ? 'Solid' : 'Crop'})
            </span>
          )}
          {/* Premiere Pro Global FX Mute (fx) A/B Bypass */}
          <button
            type="button"
            disabled={!hasAnyMedia}
            onClick={onToggleGlobalFxMute}
            title={
              globalFxMuted
                ? 'Global FX Muted — Click to re-enable all effects'
                : 'Global FX Mute — Bypass all effects for instant A/B comparison'
            }
            className={`rounded-[2px] border px-1.5 py-0.5 font-serif text-[10px] font-bold italic transition ${
              globalFxMuted
                ? 'border-amber-500/70 bg-amber-500/20 text-amber-300 line-through'
                : 'border-transparent text-[#7ec2ff] hover:bg-[#333] hover:text-white'
            } disabled:opacity-30`}
          >
            fx
          </button>
          <button
            type="button"
            disabled={!hasAnyMedia}
            onClick={() => setShowSafeMargins((v) => !v)}
            title="Toggle Safe Margins"
            className={`rounded-[2px] px-1.5 py-0.5 text-[10px] transition ${
              showSafeMargins
                ? 'bg-[#2680EB] text-white'
                : 'text-[#9e9e9e] hover:bg-[#333] hover:text-white'
            } disabled:opacity-30`}
          >
            <Maximize className="h-3 w-3" />
          </button>
          <button
            type="button"
            disabled={!hasAnyMedia || disabled || isGeneratingSample}
            onClick={onGenerateSamplePreview}
            title="3-Second Before / After Quality Preview"
            className="inline-flex items-center gap-1 rounded-[2px] border border-[#3a3a3a] bg-[#2d2d2d] px-2 py-0.5 text-[10px] font-medium text-[#dcdcdc] transition hover:border-[#2680EB] hover:text-white disabled:opacity-35"
          >
            <Eye className="h-3 w-3 text-[#4EA1FF]" />
            <span>{isGeneratingSample ? 'Rendering 3s...' : '3s Compare'}</span>
          </button>
        </div>
      </div>

      {/* Black Video Stage (Multi-Layer Compositor + Live Effects + On-Canvas Motion Box) */}
      <div
        onClick={() => {
          if (hasAnyMedia && activeTool === 'type' && !disabled) {
            onAddTitleAtPlayhead();
          }
        }}
        className={`relative flex min-h-[180px] flex-1 items-center justify-center overflow-hidden bg-[#0b0b0b] ${
          isDraggingFile ? 'ring-2 ring-inset ring-[#2680EB]' : ''
        } ${hasAnyMedia && activeTool === 'type' ? 'cursor-text' : ''}`}
      >
        {!hasAnyMedia ? (
          <div
            onClick={() => !isUploading && onTriggerImportClick()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if ((e.key === 'Enter' || e.key === ' ') && !isUploading) {
                e.preventDefault();
                onTriggerImportClick();
              }
            }}
            className="flex cursor-pointer flex-col items-center justify-center px-6 py-8 text-center"
          >
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-[4px] border border-[#343434] bg-[#1a1a1a] text-[#4EA1FF]">
              {isUploading ? (
                <Film className="h-6 w-6 animate-pulse" />
              ) : (
                <UploadCloud className="h-6 w-6" />
              )}
            </div>
            {isUploading ? (
              <div className="w-60 space-y-2">
                <p className="text-xs font-medium text-[#dcdcdc]">
                  Importing media ({uploadPercent}%)...
                </p>
                <div className="h-1.5 w-full overflow-hidden rounded-sm bg-[#2b2b2b]">
                  <div
                    className="h-full bg-[#2680EB] transition-all duration-150"
                    style={{ width: `${uploadPercent}%` }}
                  />
                </div>
              </div>
            ) : (
              <>
                <p className="text-xs font-medium text-[#d4d4d4]">
                  Drop video or audio here, or click to import
                </p>
                <p className="mt-1 text-[11px] text-[#787878]">
                  MP4, MOV, MKV, WEBM, MP3, WAV, M4A · Multi-track NLE Timeline ready
                </p>
              </>
            )}
          </div>
        ) : (
          <div ref={setStageEl} className="relative flex h-full w-full items-center justify-center overflow-hidden">
            {/* Colour-matrix filters referenced by the layers' CSS filter (Tint effect) */}
            <svg aria-hidden width="0" height="0" className="pointer-events-none absolute">
              <defs>
                {[...(v1Layer?.fx.svgFilters ?? []), ...(v2Layer?.fx.svgFilters ?? []), ...activeTitles.flatMap((t) => t.fx.svgFilters)].map((flt) => (
                  <filter key={flt.id} id={flt.id} colorInterpolationFilters="sRGB">
                    <feColorMatrix type="matrix" values={flt.values} />
                  </filter>
                ))}
              </defs>
            </svg>

            {/* Layer 1: V1 Base Video */}
            <video
              ref={v1VideoRef}
              muted
              crossOrigin="anonymous"
              playsInline
              preload="auto"
              className="max-h-full max-w-full object-contain"
              style={{
                opacity: v1Layer ? v1Layer.opacity : 0,
                transform: v1Layer ? buildFxTransform(v1Layer.fx) : undefined,
                transformOrigin: v1Layer
                  ? `${50 + v1Layer.fx.anchorX / 2}% ${50 + v1Layer.fx.anchorY / 2}%`
                  : '50% 50%',
                filter: v1Layer?.fx.cssFilter || undefined,
                clipPath: v1Layer?.fx.clipPath,
                mixBlendMode: v1Layer ? blendModeToCss(v1Layer.fx.blendMode) : 'normal',
                pointerEvents: 'none',
              }}
            />

            {/* Dip to Black / White Transition Overlay for V1 */}
            {v1Layer?.dipColor && v1Layer.dipOpacity > 0.01 && (
              <div
                className="pointer-events-none absolute inset-0 z-[5]"
                style={{
                  backgroundColor: v1Layer.dipColor,
                  opacity: v1Layer.dipOpacity,
                }}
              />
            )}

            {/* Layer 2: V2 Picture-in-Picture Overlay Video */}
            <video
              ref={v2VideoRef}
              muted
              crossOrigin="anonymous"
              playsInline
              preload="auto"
              className="pointer-events-none absolute z-[8] max-h-full max-w-full object-contain shadow-2xl"
              style={{
                opacity: v2Layer ? v2Layer.opacity : 0,
                visibility: v2Layer ? 'visible' : 'hidden',
                transform: v2Layer ? buildFxTransform(v2Layer.fx) : undefined,
                transformOrigin: v2Layer
                  ? `${50 + v2Layer.fx.anchorX / 2}% ${50 + v2Layer.fx.anchorY / 2}%`
                  : '50% 50%',
                filter: v2Layer?.fx.cssFilter || undefined,
                clipPath: v2Layer?.fx.clipPath,
                mixBlendMode: v2Layer ? blendModeToCss(v2Layer.fx.blendMode) : 'normal',
              }}
            />

            {/* Live Lumetri Vignette Overlay */}
            {!globalFxMuted && Math.abs(vignetteAmt) > 1 && (
              <div
                className="pointer-events-none absolute inset-0 z-[9]"
                style={{
                  background:
                    vignetteAmt < 0
                      ? `radial-gradient(circle, transparent 42%, rgba(0,0,0,${Math.min(
                          0.85,
                          Math.abs(vignetteAmt) / 100
                        ).toFixed(2)}) 100%)`
                      : `radial-gradient(circle, transparent 45%, rgba(255,255,255,${Math.min(
                          0.65,
                          vignetteAmt / 120
                        ).toFixed(2)}) 100%)`,
                }}
              />
            )}

            {/* Live Film Grain Overlay */}
            {!globalFxMuted && grainAmt > 1 && (
              <div
                className="pointer-events-none absolute inset-0 z-[9] mix-blend-overlay"
                style={{
                  opacity: Math.min(0.45, grainAmt / 100),
                  backgroundImage:
                    'radial-gradient(rgba(255,255,255,0.6) 1px, transparent 0), radial-gradient(rgba(0,0,0,0.6) 1px, transparent 0)',
                  backgroundSize: '3px 3px',
                  backgroundPosition: '0 0, 1.5px 1.5px',
                }}
              />
            )}

            {/* Safe Margins Guide */}
            {showSafeMargins && (
              <div className="pointer-events-none absolute inset-0 z-10">
                <div className="absolute inset-[5%] border border-dashed border-white/25" />
                <div className="absolute inset-[10%] border border-white/20" />
                <div className="absolute top-1/2 left-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 border-t border-l border-white/35" />
              </div>
            )}

            {/* Interactive Sequence Crop Box */}
            {primaryMeta && primaryMeta.displayWidth > 0 && (
              <CropOverlay
                crop={crop}
                displayWidth={primaryMeta.displayWidth}
                displayHeight={primaryMeta.displayHeight}
                disabled={disabled}
                onChangeCrop={onChangeCrop}
              />
            )}

            {/* Layer 3: V3 Essential Graphics Title Clips (with Animated Motion + FX!) */}
            {/* Shape graphics (Rectangle / Ellipse tools): on V1 they sit under V2, otherwise under titles */}
            {frameBox &&
              activeTitles.map(({ clip, opacity, fx }) =>
                clip.shapeStyle ? (
                  <ShapeGraphicLayer
                    key={`shape-${clip.id}`}
                    frame={frameBox}
                    aspect={frameAspect}
                    shape={clip.shapeStyle}
                    zIndex={clip.trackId === 'V1' ? 6 : 15}
                    style={{
                      opacity: Math.max(0, Math.min(1, opacity)),
                      transform: buildFxTransform(fx) || undefined,
                      transformOrigin: `${50 + fx.anchorX / 2}% ${50 + fx.anchorY / 2}%`,
                      filter: fx.cssFilter || undefined,
                      clipPath: fx.clipPath,
                      mixBlendMode: blendModeToCss(fx.blendMode),
                    }}
                  />
                ) : null
              )}

            {activeTitles.map(({ clip, opacity, fx }) => {
              const st = clip.titleStyle;
              if (!st || !st.text.trim()) return null;
              const boxHex = (st.boxColor ?? '#000000').replace(/^#/, '');
              const br = parseInt(boxHex.slice(0, 2) || '00', 16);
              const bg = parseInt(boxHex.slice(2, 4) || '00', 16);
              const bb = parseInt(boxHex.slice(4, 6) || '00', 16);
              const boxAlpha = st.boxOpacity ?? 0.55;

              return (
                <div
                  key={clip.id}
                  className={`pointer-events-none absolute z-20 max-w-[88%] whitespace-pre-line rounded ${positionToClasses(
                    st.position
                  )}`}
                  style={{
                    color: st.color,
                    opacity: Math.max(0, Math.min(1, st.opacity * opacity)),
                    fontFamily: st.fontFamily ?? 'Segoe UI, sans-serif',
                    fontWeight: st.fontWeight ?? 700,
                    letterSpacing: st.letterSpacing ? `${st.letterSpacing}px` : undefined,
                    lineHeight: st.lineHeight ?? 1.25,
                    textAlign: st.align ?? 'center',
                    WebkitTextStroke: st.strokeEnabled
                      ? `${st.strokeWidth ?? 2}px ${st.strokeColor ?? '#000000'}`
                      : undefined,
                    textShadow: st.shadowEnabled
                      ? `${st.shadowOffsetX ?? 2}px ${st.shadowOffsetY ?? 3}px ${st.shadowBlur ?? 8}px ${st.shadowColor ?? '#000000'}`
                      : undefined,
                    backgroundColor: st.boxBg
                      ? `rgba(${br},${bg},${bb},${boxAlpha})`
                      : 'transparent',
                    padding: st.boxBg ? `${Math.max(4, Math.round((st.boxPadding ?? 10) * 0.5))}px ${Math.max(8, st.boxPadding ?? 10)}px` : '4px 8px',
                    fontSize: `${Math.max(12, Math.min(44, Math.round(st.fontSize * 0.48)))}px`,
                    transform: buildFxTransform(fx) || undefined,
                    transformOrigin: `${50 + fx.anchorX / 2}% ${50 + fx.anchorY / 2}%`,
                    filter: fx.cssFilter || undefined,
                    clipPath: fx.clipPath,
                    mixBlendMode: blendModeToCss(fx.blendMode),
                  }}
                >
                  {st.text}
                </div>
              );
            })}

            {/* Layer 4: C1 Live Captions Preview */}
            {activeCaptionCue && (
              <div
                className={`pointer-events-none absolute left-1/2 z-20 max-w-[88%] -translate-x-1/2 whitespace-pre-line rounded px-2.5 py-1 text-center font-bold leading-snug ${
                  sequence.settings.subtitleStyle.position === 'top'
                    ? 'top-4'
                    : sequence.settings.subtitleStyle.position === 'middle'
                    ? 'top-1/2 -translate-y-1/2'
                    : 'bottom-4'
                }`}
                style={{
                  color: sequence.settings.subtitleStyle.primaryColor ?? '#ffffff',
                  backgroundColor:
                    sequence.settings.subtitleStyle.boxBg !== false
                      ? 'rgba(0,0,0,0.72)'
                      : 'transparent',
                  textShadow:
                    sequence.settings.subtitleStyle.boxBg === false
                      ? '0 2px 6px rgba(0,0,0,0.95), 0 0 3px rgba(0,0,0,0.95)'
                      : 'none',
                  fontSize: `${Math.max(
                    12,
                    Math.min(24, Math.round((sequence.settings.subtitleStyle.fontSize ?? 34) * 0.45))
                  )}px`,
                }}
              >
                {activeCaptionCue.text}
              </div>
            )}

            {/* Direct On-Canvas Motion Transform Box & Opacity Mask Overlay */}
            {selectedClip && (
              <MotionTransformOverlay
                clip={selectedClip}
                currentTime={currentTime}
                motionActive={motionOverlayActive}
                maskActive={maskOverlayActive}
                disabled={disabled}
                onUpdateMotion={onUpdateSelectedMotion}
                onUpdateMask={onUpdateSelectedMask}
              />
            )}

            {/* Rectangle / Ellipse tool drawing surface */}
            {shapeTool && frameBox && !disabled && (
              <ShapeDrawOverlay
                frame={frameBox}
                aspect={frameAspect}
                shape={shapeTool}
                onDraw={(rect) => onDrawShape(shapeTool, rect)}
              />
            )}
            {shapeTool && (
              <div className="pointer-events-none absolute top-2 left-2 z-50 rounded-[2px] bg-[#2680EB]/85 px-2 py-0.5 text-[10px] font-medium text-white">
                {shapeTool === 'ellipse' ? 'Ellipse' : 'Rectangle'} Tool: drag to draw · Shift = {shapeTool === 'ellipse' ? 'circle' : 'square'}
              </div>
            )}

            {/* Type Tool Helper Hint */}
            {activeTool === 'type' && (
              <div className="pointer-events-none absolute top-2 left-2 z-20 rounded-[2px] bg-[#2680EB]/85 px-2 py-0.5 text-[10px] font-medium text-white">
                Type Tool (T): Click monitor to insert Title on V3
              </div>
            )}
          </div>
        )}
      </div>

      {/* Premiere Transport & Snapshot Bar */}
      <div className="flex h-[36px] shrink-0 select-none items-center justify-between gap-2 border-t border-[#2b2b2b] bg-[#202020] px-3">
        <div className="pr-timecode text-[12px] font-semibold">
          {formatTimecode(currentTime, useHours)}
        </div>

        <div className="flex items-center gap-0.5">
          <button
            type="button"
            disabled={!hasAnyMedia || disabled}
            onClick={onMarkIn}
            title="Mark Work Area In (I)"
            className="rounded-[2px] px-1.5 py-1 font-mono text-[11px] font-bold text-[#bdbdbd] hover:bg-[#323232] hover:text-white disabled:opacity-30"
          >
            {'{'}
          </button>
          <button
            type="button"
            disabled={!hasAnyMedia || disabled}
            onClick={onMarkOut}
            title="Mark Work Area Out (O)"
            className="rounded-[2px] px-1.5 py-1 font-mono text-[11px] font-bold text-[#bdbdbd] hover:bg-[#323232] hover:text-white disabled:opacity-30"
          >
            {'}'}
          </button>

          <span className="mx-1 h-3.5 w-px bg-[#333333]" />

          <button
            type="button"
            disabled={!hasAnyMedia}
            onClick={() => onStepFrame(-1)}
            title="Step Back 1 Frame (Left Arrow)"
            className="rounded-[2px] p-1 text-[#bdbdbd] hover:bg-[#323232] hover:text-white disabled:opacity-30"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            disabled={!hasAnyMedia}
            onClick={onTogglePlayPause}
            title="Play / Pause (Space)"
            className={`rounded-[2px] p-1.5 transition ${
              isPlaying
                ? 'bg-[#2680EB] text-white'
                : 'text-[#e0e0e0] hover:bg-[#323232] hover:text-white'
            } disabled:opacity-30`}
          >
            {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            disabled={!hasAnyMedia}
            onClick={() => onStepFrame(1)}
            title="Step Forward 1 Frame (Right Arrow)"
            className="rounded-[2px] p-1 text-[#bdbdbd] hover:bg-[#323232] hover:text-white disabled:opacity-30"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>

          <span className="mx-1 h-3.5 w-px bg-[#333333]" />

          <button
            type="button"
            disabled={!hasAnyMedia}
            onClick={onPlayInToOut}
            title="Play Sequence In to Out"
            className="rounded-[2px] px-1.5 py-1 text-[10px] font-medium text-[#4EA1FF] hover:bg-[#2680EB]/20 disabled:opacity-30"
          >
            Play I–O
          </button>

          <button
            type="button"
            disabled={!hasAnyMedia}
            onClick={onToggleLoop}
            title="Loop Playback"
            className={`rounded-[2px] p-1 transition ${
              loopPlayback
                ? 'bg-[#2680EB]/25 text-[#4EA1FF]'
                : 'text-[#8c8c8c] hover:bg-[#323232] hover:text-white'
            } disabled:opacity-30`}
          >
            <Repeat className="h-3 w-3" />
          </button>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={!primaryMeta || primaryMeta.mediaType === 'audio'}
            onClick={() => onSnapshot('frame')}
            title="Export Frame (PNG)"
            className="rounded-[2px] p-1 text-[#bdbdbd] hover:bg-[#323232] hover:text-white disabled:opacity-30"
          >
            <Camera className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={!primaryMeta || primaryMeta.mediaType === 'audio'}
            onClick={() => onSnapshot('best_thumbnail')}
            title="Auto Best Thumbnail (JPG)"
            className="hidden rounded-[2px] p-1 text-[#bdbdbd] hover:bg-[#323232] hover:text-amber-300 disabled:opacity-30 sm:inline-flex"
          >
            <Sparkles className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={!primaryMeta || primaryMeta.mediaType === 'audio'}
            onClick={() => onSnapshot('contact_sheet')}
            title="Contact Sheet 3×3 (JPG)"
            className="hidden rounded-[2px] p-1 text-[#bdbdbd] hover:bg-[#323232] hover:text-white disabled:opacity-30 sm:inline-flex"
          >
            <Grid className="h-3.5 w-3.5" />
          </button>
          <span className="ml-1 font-mono text-[10px] text-[#8c8c8c]">
            {formatTimecode(sequenceDuration, useHours)}
          </span>
        </div>
      </div>
    </section>
  );
}
