import { useRef } from 'react';
import { evaluateClipProperty } from '../../lib/keyframeEngine';
import { getClipDuration, getClipFixedVideo } from '../../state/sequenceStore';
import type { OpacityMaskConfig, TimelineClip } from '../../types/sequence';

interface MotionTransformOverlayProps {
  clip: TimelineClip;
  currentTime: number;
  motionActive: boolean;
  maskActive: boolean;
  disabled?: boolean;
  onUpdateMotion: (
    patch: { posX?: number; posY?: number; scale?: number; scaleWidth?: number; rotation?: number; anchorX?: number; anchorY?: number },
    commit: boolean
  ) => void;
  onUpdateMask: (patch: Partial<OpacityMaskConfig>, commit: boolean) => void;
}

/**
 * Interactive Adobe Premiere Pro On-Canvas Bounding Box (Motion) & Opacity Mask Overlay
 * rendered directly over the Program Monitor video stage.
 */
export function MotionTransformOverlay({
  clip,
  currentTime,
  motionActive,
  maskActive,
  disabled = false,
  onUpdateMotion,
  onUpdateMask,
}: MotionTransformOverlayProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);

  if ((!motionActive && !maskActive) || clip.kind === 'audio') return null;

  const clipDur = getClipDuration(clip);
  const localTime = Math.max(0, Math.min(clipDur, currentTime - clip.timelineStart));
  const fv = getClipFixedVideo(clip);

  const posX = evaluateClipProperty(clip, 'motion.posX', clip.transform.posX, localTime);
  const posY = evaluateClipProperty(clip, 'motion.posY', clip.transform.posY, localTime);
  const scale = evaluateClipProperty(clip, 'motion.scale', clip.transform.scale, localTime);
  const scaleW = fv.uniformScale
    ? scale
    : evaluateClipProperty(clip, 'motion.scaleWidth', fv.scaleWidth, localTime);
  const rotation = evaluateClipProperty(
    clip,
    'motion.rotation',
    fv.rotation + clip.transform.rotate,
    localTime
  );
  const anchorX = evaluateClipProperty(clip, 'motion.anchorX', fv.anchorX, localTime);
  const anchorY = evaluateClipProperty(clip, 'motion.anchorY', fv.anchorY, localTime);

  const startDrag = (
    e: React.PointerEvent,
    mode: 'move' | 'scale' | 'rotate' | 'anchor' | 'mask_move' | 'mask_resize'
  ) => {
    if (disabled || e.button !== 0 || !stageRef.current) return;
    e.stopPropagation();
    e.preventDefault();

    const rect = stageRef.current.getBoundingClientRect();
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const startVals = {
      posX,
      posY,
      scale,
      scaleW,
      rotation,
      anchorX,
      anchorY,
      maskX: fv.mask.x,
      maskY: fv.mask.y,
      maskW: fv.mask.w,
      maskH: fv.mask.h,
    };

    const centerX = rect.left + rect.width * (0.5 + startVals.posX / 100);
    const centerY = rect.top + rect.height * (0.5 + startVals.posY / 100);
    const startDist = Math.max(12, Math.hypot(startClientX - centerX, startClientY - centerY));
    const startAngle = (Math.atan2(startClientY - centerY, startClientX - centerX) * 180) / Math.PI;

    let latestMotionPatch: Parameters<typeof onUpdateMotion>[0] | null = null;
    let latestMaskPatch: Partial<OpacityMaskConfig> | null = null;

    const onMove = (ev: PointerEvent) => {
      const dxPct = ((ev.clientX - startClientX) / Math.max(1, rect.width)) * 100;
      const dyPct = ((ev.clientY - startClientY) / Math.max(1, rect.height)) * 100;

      if (mode === 'move') {
        latestMotionPatch = {
          posX: Number(Math.max(-100, Math.min(100, startVals.posX + dxPct)).toFixed(1)),
          posY: Number(Math.max(-100, Math.min(100, startVals.posY + dyPct)).toFixed(1)),
        };
        onUpdateMotion(latestMotionPatch, false);
      } else if (mode === 'scale') {
        const curDist = Math.max(8, Math.hypot(ev.clientX - centerX, ev.clientY - centerY));
        const ratio = curDist / startDist;
        const nextScale = Number(Math.max(10, Math.min(400, startVals.scale * ratio)).toFixed(1));
        latestMotionPatch = ev.shiftKey
          ? {
              scale: nextScale,
              scaleWidth: Number(
                Math.max(10, Math.min(400, startVals.scaleW * (1 + dxPct / 50))).toFixed(1)
              ),
            }
          : { scale: nextScale };
        onUpdateMotion(latestMotionPatch, false);
      } else if (mode === 'rotate') {
        const curAngle = (Math.atan2(ev.clientY - centerY, ev.clientX - centerX) * 180) / Math.PI;
        let nextRot = startVals.rotation + (curAngle - startAngle);
        if (ev.shiftKey) nextRot = Math.round(nextRot / 15) * 15;
        nextRot = Math.max(-360, Math.min(360, Number(nextRot.toFixed(1))));
        latestMotionPatch = { rotation: nextRot };
        onUpdateMotion(latestMotionPatch, false);
      } else if (mode === 'anchor') {
        latestMotionPatch = {
          anchorX: Number(Math.max(-100, Math.min(100, startVals.anchorX + dxPct)).toFixed(1)),
          anchorY: Number(Math.max(-100, Math.min(100, startVals.anchorY + dyPct)).toFixed(1)),
        };
        onUpdateMotion(latestMotionPatch, false);
      } else if (mode === 'mask_move') {
        latestMaskPatch = {
          x: Number(Math.max(0.05, Math.min(0.95, startVals.maskX + dxPct / 100)).toFixed(3)),
          y: Number(Math.max(0.05, Math.min(0.95, startVals.maskY + dyPct / 100)).toFixed(3)),
        };
        onUpdateMask(latestMaskPatch, false);
      } else if (mode === 'mask_resize') {
        latestMaskPatch = {
          w: Number(Math.max(0.05, Math.min(1, startVals.maskW + (dxPct * 2) / 100)).toFixed(3)),
          h: Number(Math.max(0.05, Math.min(1, startVals.maskH + (dyPct * 2) / 100)).toFixed(3)),
        };
        onUpdateMask(latestMaskPatch, false);
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (latestMotionPatch) onUpdateMotion(latestMotionPatch, true);
      if (latestMaskPatch) onUpdateMask(latestMaskPatch, true);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div ref={stageRef} className="pointer-events-none absolute inset-0 z-30 overflow-hidden">
      {/* 1. Premiere Pro Blue Motion Bounding Box + Scale/Rotate/Anchor Handles */}
      {motionActive && (
        <div
          onPointerDown={(e) => startDrag(e, 'move')}
          style={{
            left: '50%',
            top: '50%',
            width: `${Math.max(12, Math.min(100, scaleW * 0.85))}%`,
            height: `${Math.max(12, Math.min(100, scale * 0.85))}%`,
            transform: `translate(-50%, -50%) translate(${posX}%, ${posY}%) rotate(${rotation}deg)`,
          }}
          title="Drag to move Position (X, Y)"
          className="pointer-events-auto absolute cursor-move border border-[#2680EB] bg-[#2680EB]/5 shadow-[0_0_0_1px_rgba(38,128,235,0.45)]"
        >
          {/* Corner Scale Handles */}
          {[
            'top-[-5px] left-[-5px] cursor-nwse-resize',
            'top-[-5px] right-[-5px] cursor-nesw-resize',
            'bottom-[-5px] left-[-5px] cursor-nesw-resize',
            'bottom-[-5px] right-[-5px] cursor-nwse-resize',
          ].map((posCls, i) => (
            <div
              key={i}
              onPointerDown={(e) => startDrag(e, 'scale')}
              title="Drag corner to Scale"
              className={`absolute h-[9px] w-[9px] border border-[#2680EB] bg-white ${posCls}`}
            />
          ))}

          {/* Top Rotation Stem + Circular Handle */}
          <div className="pointer-events-none absolute top-[-22px] left-1/2 h-[22px] w-px -translate-x-1/2 bg-[#2680EB]" />
          <div
            onPointerDown={(e) => startDrag(e, 'rotate')}
            title="Drag to Rotate (hold Shift to snap 15°)"
            className="absolute top-[-28px] left-1/2 h-[11px] w-[11px] -translate-x-1/2 cursor-grab rounded-full border-2 border-[#2680EB] bg-white hover:bg-[#4EA1FF]"
          />

          {/* Center Anchor Point Crosshair */}
          <div
            onPointerDown={(e) => startDrag(e, 'anchor')}
            style={{
              left: `${50 + anchorX / 2}%`,
              top: `${50 + anchorY / 2}%`,
            }}
            title="Anchor Point (drag to reposition pivot)"
            className="absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 cursor-crosshair rounded-full border border-[#4EA1FF] bg-[#2680EB]/20"
          >
            <div className="absolute top-1/2 left-0 right-0 h-px bg-[#4EA1FF]" />
            <div className="absolute top-0 bottom-0 left-1/2 w-px bg-[#4EA1FF]" />
          </div>

          {/* Live Telemetry Badge */}
          <div className="pointer-events-none absolute -bottom-5 left-0 rounded-[2px] bg-[#141414]/90 px-1.5 py-0.5 font-mono text-[9px] text-[#7ec2ff]">
            Pos {posX.toFixed(0)}%, {posY.toFixed(0)}% · Scale {scale.toFixed(0)}% · {rotation.toFixed(1)}°
          </div>
        </div>
      )}

      {/* 2. Interactive Opacity Mask Overlay */}
      {maskActive && fv.mask.shape !== 'none' && (
        <div
          onPointerDown={(e) => startDrag(e, 'mask_move')}
          style={{
            left: `${fv.mask.x * 100}%`,
            top: `${fv.mask.y * 100}%`,
            width: `${fv.mask.w * 100}%`,
            height: `${fv.mask.h * 100}%`,
            transform: 'translate(-50%, -50%)',
            borderRadius: fv.mask.shape === 'ellipse' ? '50%' : '2px',
          }}
          title="Drag to move Opacity Mask"
          className="pointer-events-auto absolute cursor-move border-2 border-dashed border-[#4EA1FF] bg-[#2680EB]/10"
        >
          <div
            onPointerDown={(e) => startDrag(e, 'mask_resize')}
            title="Drag to resize Mask"
            className="absolute right-[-5px] bottom-[-5px] h-[10px] w-[10px] cursor-nwse-resize rounded-full border border-[#2680EB] bg-white"
          />
          <div className="pointer-events-none absolute -top-5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-[2px] bg-[#141414]/90 px-1.5 py-0.5 font-mono text-[9px] text-[#7ec2ff]">
            {fv.mask.shape === 'ellipse' ? 'Ellipse Mask' : '4-Pt Mask'} ({Math.round(fv.mask.w * 100)}%×{Math.round(fv.mask.h * 100)}%)
          </div>
        </div>
      )}
    </div>
  );
}
