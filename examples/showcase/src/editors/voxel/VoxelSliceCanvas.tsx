// PACS-style 2D slice viewport for the Voxel / DICOM Editor:
// supports click/drag linked crosshairs, mouse-wheel slice scrubbing,
// and an optional real-time ISO threshold contour/mask highlight.
import { type Dispatch, type SetStateAction, type WheelEvent, useEffect, useRef } from "react";
import type { VolumePayload } from "../../io/protocol";
import { sliceNavigation } from "../../features/ct/ux/use-volume-panel";
import {
  AXIS_COLOR,
  crosshairLines,
  extractSlice,
  sliceCount,
  windowToGray,
  type SliceAxis,
} from "../../features/ct/ux/volume-slice";

const AXIS_LABELS: Record<SliceAxis, string> = {
  axial: "AXIAL (Z)",
  coronal: "CORONAL (Y)",
  sagittal: "SAGITTAL (X)",
};

export function VoxelSliceCanvas(props: {
  display: Float32Array;
  payload: VolumePayload;
  axis: SliceAxis;
  slices: Record<SliceAxis, number>;
  colorWindow: number;
  colorLevel: number;
  isoThreshold: number | null;
  showIsoPreview: boolean;
  setSlices: Dispatch<SetStateAction<Record<SliceAxis, number>>>;
  onReady?: (axis: SliceAxis) => void;
}) {
  const {
    display,
    payload,
    axis,
    slices,
    colorWindow,
    colorLevel,
    isoThreshold,
    showIsoPreview,
    setSlices,
    onReady,
  } = props;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const total = sliceCount(axis, payload);
  const current = slices[axis];

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const image = extractSlice(display, payload.columns, payload.rows, payload.slices, axis, current);
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext("2d");
    if (ctx === null) return;

    const rgba = windowToGray(image.data, colorWindow, colorLevel);
    if (showIsoPreview && isoThreshold !== null) {
      for (let i = 0; i < image.data.length; i++) {
        if (image.data[i] >= isoThreshold) {
          const p = i * 4;
          // Subtle cyan-teal mask over grayscale tissue inside the isosurface
          rgba[p] = Math.min(255, Math.round(rgba[p] * 0.55 + 32));
          rgba[p + 1] = Math.min(255, Math.round(rgba[p + 1] * 0.72 + 128));
          rgba[p + 2] = Math.min(255, Math.round(rgba[p + 2] * 0.8 + 140));
        }
      }
    }
    ctx.putImageData(new ImageData(rgba, image.width, image.height), 0, 0);

    const lines = crosshairLines(axis, slices, payload);
    for (const line of lines) {
      ctx.fillStyle = line.color;
      if (line.vertical) {
        ctx.fillRect(line.at, 0, 1, image.height);
      } else {
        ctx.fillRect(0, line.at, image.width, 1);
      }
    }
    onReady?.(axis);
  }, [display, payload, axis, current, slices, colorWindow, colorLevel, isoThreshold, showIsoPreview, onReady]);

  const { onPointerDown, onPointerMove } = sliceNavigation(canvasRef, axis, payload, (part) =>
    setSlices((s) => ({ ...s, ...part })),
  );

  const onWheel = (e: WheelEvent<HTMLCanvasElement>) => {
    const step = e.deltaY > 0 ? 1 : e.deltaY < 0 ? -1 : 0;
    if (step === 0) return;
    setSlices((s) => ({
      ...s,
      [axis]: Math.max(0, Math.min(total - 1, s[axis] + step)),
    }));
  };

  return (
    <div className="voxel-pane voxel-pane-slice" data-voxel-pane={axis}>
      <div className="voxel-pane-header">
        <span className="voxel-axis-pill">
          <span className="voxel-axis-dot" style={{ background: AXIS_COLOR[axis] }} />
          {AXIS_LABELS[axis]}
        </span>
        <span className="voxel-slice-counter" data-slice-counter={axis}>
          {current + 1} / {total}
        </span>
      </div>
      <div className="voxel-slice-host" data-slice={axis}>
        <canvas
          ref={canvasRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onWheel={onWheel}
          title="Click/drag to move crosshairs · Mouse wheel to scroll slices"
        />
      </div>
    </div>
  );
}
