// Right inspector sidebar for Voxel / DICOM rendering, W/L, slices, HU presets, and mesh extraction.
import type { Dispatch, SetStateAction } from "react";
import { useEditor } from "../../editor-core/react";
import type { Item } from "../../editor-core/state/types";
import { patchVolumeMpr } from "../../features/ct/ux/volume-mpr";
import { VOLUME_PRESETS, WINDOW_PRESETS } from "../../features/ct/ux/volume-presets";
import { SLICE_AXES, type SliceAxis, sliceCount } from "../../features/ct/ux/volume-slice";
import type { VolumePayload } from "../../io/protocol";
import { Icon } from "../../shared/ui/Icons";
import { ScrubInput } from "../../shared/ui/ScrubInput";
import { ANATOMICAL_HU_PRESETS, ISO_TISSUE_PRESETS } from "./voxel-presets";

export interface VoxelControlSidebarProps {
  payload: VolumePayload;
  volumeId: string;
  display: Float32Array;
  range: [number, number];
  slices: Record<SliceAxis, number>;
  colorWindow: number;
  colorLevel: number;
  activePreset: number;
  activeWindow: number;
  hasCustomWindowLevel: boolean;
  mip: boolean;
  planesOn: boolean;
  isoThreshold: number;
  showIsoPreview: boolean;
  extracting: boolean;
  extractError: string | null;
  lastExtracted: Item | null;
  setPreset: (index: number) => void;
  setWindow: (index: number) => void;
  setSlices: Dispatch<SetStateAction<Record<SliceAxis, number>>>;
  onSetMip: (on: boolean) => void;
  onSetPlanesOn: (on: boolean) => void;
  onExtractMesh: () => void;
  onOpenExtractedMesh: (item: Item) => void;
}

export function VoxelControlSidebar(props: VoxelControlSidebarProps) {
  const {
    payload,
    volumeId,
    display,
    range,
    slices,
    colorWindow,
    colorLevel,
    activePreset,
    activeWindow,
    hasCustomWindowLevel,
    mip,
    planesOn,
    isoThreshold,
    showIsoPreview,
    extracting,
    extractError,
    lastExtracted,
    setPreset,
    setWindow,
    setSlices,
    onSetMip,
    onSetPlanesOn,
    onExtractMesh,
    onOpenExtractedMesh,
  } = props;
  const { toolState } = useEditor();

  // Fast sampled coverage estimate for live isosurface preview feedback (#300).
  const stride = Math.max(1, Math.floor(display.length / 16384));
  let above = 0;
  let sampled = 0;
  for (let i = 0; i < display.length; i += stride) {
    sampled++;
    if (display[i] >= isoThreshold) above++;
  }
  const pct = sampled > 0 ? (above / sampled) * 100 : 0;
  const estVoxels = Math.round((pct / 100) * display.length);

  return (
    <aside className="voxel-right" aria-label="Voxel inspector">
      <div className="voxel-card">
        <div className="voxel-card-head">
          <h3>3D Rendering</h3>
          <span className="muted small">
            {payload.columns}×{payload.rows}×{payload.slices}
          </span>
        </div>
        <div className="voxel-chip-row" role="group" aria-label="Volume preset">
          {VOLUME_PRESETS.map((p, i) => (
            <button
              key={p.name}
              type="button"
              data-action={`volume-preset-${p.name.toLowerCase().replace(/\s+/g, "-")}`}
              aria-pressed={activePreset === i}
              onClick={() => setPreset(i)}
            >
              {p.name}
            </button>
          ))}
        </div>
        <div className="row">
          <label className="check">
            <input type="checkbox" data-action="volume-mip" checked={mip} onChange={(e) => onSetMip(e.currentTarget.checked)} />
            MIP Mode
          </label>
          <label className="check">
            <input
              type="checkbox"
              data-action="volume-planes"
              checked={planesOn}
              onChange={(e) => onSetPlanesOn(e.currentTarget.checked)}
            />
            3D Slice Planes
          </label>
        </div>
      </div>

      <div className="voxel-card">
        <div className="voxel-card-head">
          <h3>Window / Level</h3>
        </div>
        <div className="voxel-chip-row" role="group" aria-label="Window preset">
          {WINDOW_PRESETS.map((p, i) => (
            <button
              key={p.name}
              type="button"
              aria-pressed={!hasCustomWindowLevel && activeWindow === i}
              onClick={() => {
                setWindow(i);
                patchVolumeMpr(toolState, volumeId, { customWindow: null, customLevel: null });
              }}
            >
              {p.name}
            </button>
          ))}
        </div>
        <ScrubInput
          label="Window"
          data-voxel-window
          value={colorWindow}
          min={10}
          max={Math.max(4000, range[1] - range[0])}
          step={10}
          unit="HU"
          onChange={(v) => patchVolumeMpr(toolState, volumeId, { customWindow: v })}
        />
        <ScrubInput
          label="Level"
          data-voxel-level
          value={colorLevel}
          min={range[0]}
          max={range[1]}
          step={10}
          unit="HU"
          onChange={(v) => patchVolumeMpr(toolState, volumeId, { customLevel: v })}
        />
      </div>

      <div className="voxel-card">
        <div className="voxel-card-head">
          <h3>Slice Positions</h3>
          <button
            type="button"
            className="small"
            onClick={() =>
              setSlices({
                axial: Math.floor((payload.slices - 1) / 2),
                coronal: Math.floor((payload.rows - 1) / 2),
                sagittal: Math.floor((payload.columns - 1) / 2),
              })
            }
          >
            Center
          </button>
        </div>
        {SLICE_AXES.map((axis) => (
          <ScrubInput
            key={axis}
            label={axis[0].toUpperCase() + axis.slice(1)}
            data-action={`slice-${axis}`}
            value={slices[axis]}
            min={0}
            max={sliceCount(axis, payload) - 1}
            step={1}
            precision={0}
            onChange={(v) => setSlices((s) => ({ ...s, [axis]: Math.round(v) }))}
          />
        ))}
      </div>

      <div className="voxel-card" data-voxel-hu-presets>
        <div className="voxel-card-head">
          <h3>Anatomical HU Presets</h3>
        </div>
        <div className="voxel-hu-preset-grid" role="group" aria-label="Anatomical HU presets">
          {ANATOMICAL_HU_PRESETS.map((p) => {
            const clampedIso = Math.max(range[0], Math.min(range[1], p.hu));
            const active = Math.abs(isoThreshold - clampedIso) < 15 && showIsoPreview;
            return (
              <button
                key={p.id}
                type="button"
                className="voxel-hu-card"
                data-hu-preset={p.id}
                aria-pressed={active}
                onClick={() => {
                  patchVolumeMpr(toolState, volumeId, {
                    customWindow: p.window,
                    customLevel: p.level,
                    isoThreshold: clampedIso,
                    showIsoPreview: true,
                  });
                }}
              >
                <span className="voxel-hu-swatch" style={{ background: p.swatch }} aria-hidden="true" />
                <span className="voxel-hu-info">
                  <strong>{p.label}</strong>
                  <small>{p.hint}</small>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="voxel-card" data-voxel-extract-card>
        <div className="voxel-card-head">
          <h3>Extract Surface Mesh</h3>
        </div>
        <ScrubInput
          label="ISO Threshold"
          data-voxel-iso
          value={isoThreshold}
          min={range[0]}
          max={range[1]}
          step={10}
          unit="HU"
          presets={ISO_TISSUE_PRESETS.filter((p) => p.value >= range[0] && p.value <= range[1])}
          onChange={(v) => patchVolumeMpr(toolState, volumeId, { isoThreshold: v })}
        />
        <div className="voxel-iso-stats" data-voxel-iso-stats>
          <div className="voxel-iso-stats-row">
            <span>Live Isosurface Coverage</span>
            <strong>{pct.toFixed(1)}%</strong>
          </div>
          <div className="voxel-iso-bar-track" aria-hidden="true">
            <div className="voxel-iso-bar-fill" style={{ width: `${Math.min(100, pct)}%` }} />
          </div>
          <span className="muted small">
            ~{estVoxels.toLocaleString("en")} voxels ≥ {Math.round(isoThreshold)} HU
          </span>
        </div>
        <label className="check">
          <input
            type="checkbox"
            data-voxel-iso-preview
            checked={showIsoPreview}
            onChange={(e) => patchVolumeMpr(toolState, volumeId, { showIsoPreview: e.currentTarget.checked })}
          />
          Preview threshold mask &amp; contour on slices
        </label>
        <button
          type="button"
          className="primary voxel-extract-cta"
          data-action="voxel-extract-mesh"
          disabled={extracting}
          onClick={onExtractMesh}
        >
          <Icon name="cube" size={15} />
          {extracting ? "Extracting Mesh…" : "Extract Mesh to Scene"}
        </button>
        {extractError !== null ? <p className="report error">{extractError}</p> : null}
        {lastExtracted !== null ? (
          <div className="voxel-extract-banner" data-voxel-extract-done>
            <span>Added {lastExtracted.name}</span>
            <button
              type="button"
              className="primary small"
              data-action="voxel-go-mesh"
              onClick={() => onOpenExtractedMesh(lastExtracted)}
            >
              Open in Mesh →
            </button>
          </div>
        ) : null}
      </div>
    </aside>
  );
}
