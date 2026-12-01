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
      const w = image.width;
      const h = image.height;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          if (image.data[i] >= isoThreshold) {
            const isEdge =
              (x > 0 && image.data[i - 1] < isoThreshold) ||
              (x + 1 < w && image.data[i + 1] < isoThreshold) ||
              (y > 0 && image.data[i - w] < isoThreshold) ||
              (y + 1 < h && image.data[i + w] < isoThreshold);
            const p = i * 4;
            if (isEdge) {
              // Crisp bright cyan contour edge for clear isosurface preview
              rgba[p] = 56;
              rgba[p + 1] = 235;
              rgba[p + 2] = 255;
            } else {
              // Subtle cyan-teal mask over grayscale tissue inside the isosurface
              rgba[p] = Math.min(255, Math.round(rgba[p] * 0.55 + 24));
              rgba[p + 1] = Math.min(255, Math.round(rgba[p + 1] * 0.72 + 110));
              rgba[p + 2] = Math.min(255, Math.round(rgba[p + 2] * 0.8 + 130));
            }
          }
        }
      }
    }
    ctx.putImageData(new ImageData(rgba, image.width, image.height), 0, 0);

    const lines = crosshairLines(axis, slices, payload);
    const vLine = lines.find((l) => l.vertical);
    const hLine = lines.find((l) => !l.vertical);
    const gap = Math.max(2, Math.round(Math.min(image.width, image.height) * 0.03));
    for (const line of lines) {
      ctx.fillStyle = line.color;
      if (line.vertical) {
        const cy = hLine ? hLine.at : -999;
        if (cy >= 0) {
          ctx.fillRect(line.at, 0, 1, Math.max(0, cy - gap));
          ctx.fillRect(line.at, cy + gap, 1, Math.max(0, image.height - (cy + gap)));
        } else {
          ctx.fillRect(line.at, 0, 1, image.height);
        }
      } else {
        const cx = vLine ? vLine.at : -999;
        if (cx >= 0) {
          ctx.fillRect(0, line.at, Math.max(0, cx - gap), 1);
          ctx.fillRect(cx + gap, line.at, Math.max(0, image.width - (cx + gap)), 1);
        } else {
          ctx.fillRect(0, line.at, image.width, 1);
        }
      }
    }
    onReady?.(axis);
  }, [display, payload, axis, current, slices, colorWindow, colorLevel, isoThreshold, showIsoPreview, onReady]);

  // Compute live HU intensity at the synchronized 3D crosshair intersection.
  const vx = Math.max(0, Math.min(payload.columns - 1, Math.round(slices.sagittal)));
  const vy = Math.max(0, Math.min(payload.rows - 1, Math.round(slices.coronal)));
  const vz = Math.max(0, Math.min(payload.slices - 1, Math.round(slices.axial)));
  const voxelIdx = (vz * payload.rows + vy) * payload.columns + vx;
  const crosshairHu = voxelIdx >= 0 && voxelIdx < display.length ? Math.round(display[voxelIdx]) : 0;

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
        <span className="voxel-crosshair-badge" data-voxel-crosshair-hu={axis}>
          ({vx},{vy},{vz}) · {crosshairHu} HU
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
          title="Click/drag to sync crosshairs across all 3 views · Mouse wheel to scroll slices"
        />
      </div>
    </div>
  );
}
