// 3D raycast pane + synchronized 2D MPR slice grid for the Voxel Editor.
import type { Dispatch, SetStateAction } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { inspect } from "../../editor-core/state/readouts";
import { VolumeView3D } from "../../features/ct/ui/volume-three";
import { normalizeVolume, presetLut } from "../../features/ct/ux/volume-lut";
import { VOLUME_PRESETS } from "../../features/ct/ux/volume-presets";
import { SLICE_AXES, type SliceAxis, slicePlaneImages } from "../../features/ct/ux/volume-slice";
import type { VolumePayload } from "../../io/protocol";
import type { VoxelLayout } from "./voxel-presets";
import { VoxelSliceCanvas } from "./VoxelSliceCanvas";

export interface VoxelViewportGridProps {
  layout: VoxelLayout;
  payload: VolumePayload;
  volumeId: string;
  display: Float32Array;
  range: [number, number];
  slices: Record<SliceAxis, number>;
  colorWindow: number;
  colorLevel: number;
  preset: number;
  mip: boolean;
  planesOn: boolean;
  isoThreshold: number;
  showIsoPreview: boolean;
  setSlices: Dispatch<SetStateAction<Record<SliceAxis, number>>>;
  onSliceReady: (axis: SliceAxis) => void;
}

export function VoxelViewportGrid(props: VoxelViewportGridProps) {
  const {
    layout,
    payload,
    volumeId,
    display,
    range,
    slices,
    colorWindow,
    colorLevel,
    preset,
    mip,
    planesOn,
    isoThreshold,
    showIsoPreview,
    setSlices,
    onSliceReady,
  } = props;

  return (
    <main className="voxel-stage">
      <div className={`voxel-mpr-grid layout-${layout}`} data-voxel-layout-view={layout}>
        <Voxel3DPane
          payload={payload}
          volumeId={volumeId}
          display={display}
          range={range}
          slices={slices}
          colorWindow={colorWindow}
          colorLevel={colorLevel}
          preset={preset}
          mip={mip}
          planesOn={planesOn}
        />
        {SLICE_AXES.map((axis) => (
          <VoxelSliceCanvas
            key={axis}
            display={display}
            payload={payload}
            axis={axis}
            slices={slices}
            colorWindow={colorWindow}
            colorLevel={colorLevel}
            isoThreshold={isoThreshold}
            showIsoPreview={showIsoPreview}
            setSlices={setSlices}
            onReady={onSliceReady}
          />
        ))}
      </div>
    </main>
  );
}

function Voxel3DPane(props: {
  payload: VolumePayload;
  volumeId: string;
  display: Float32Array;
  range: [number, number];
  slices: Record<SliceAxis, number>;
  colorWindow: number;
  colorLevel: number;
  preset: number;
  mip: boolean;
  planesOn: boolean;
}) {
  const { payload, volumeId, display, range, slices, colorWindow, colorLevel, preset, mip, planesOn } = props;
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewRef = useRef<VolumeView3D | null>(null);
  const [failed, setFailed] = useState(false);
  const prepared = useMemo(() => normalizeVolume(display, range[0], range[1]), [display, range]);

  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (host === null || canvas === null) return;
    let view: VolumeView3D | null = null;
    try {
      view = new VolumeView3D(
        canvas,
        prepared,
        { columns: payload.columns, rows: payload.rows, slices: payload.slices, spacing: payload.spacing },
        presetLut(VOLUME_PRESETS[preset], range[0], range[1]),
      );
    } catch {
      setFailed(true);
      return;
    }
    view.setMip(mip);
    view.setSize(host.clientWidth, host.clientHeight);
    const resize = new ResizeObserver(() => view?.setSize(host.clientWidth, host.clientHeight));
    resize.observe(host);
    viewRef.current = view;
    inspect.volume = { id: volumeId, preset: VOLUME_PRESETS[preset].name, mip, planes: 0, ready: true };
    return () => {
      resize.disconnect();
      viewRef.current = null;
      view?.dispose();
      if (inspect.volume.id === volumeId) {
        inspect.volume = { id: volumeId, preset: VOLUME_PRESETS[preset].name, mip, planes: 0, ready: false };
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payload, volumeId]);

  useEffect(() => {
    const view = viewRef.current;
    if (view !== null) {
      view.setLut(presetLut(VOLUME_PRESETS[preset], range[0], range[1]));
      view.setMip(mip);
      inspect.volume = { id: volumeId, preset: VOLUME_PRESETS[preset].name, mip, planes: planesOn ? 3 : 0, ready: true };
    }
  }, [preset, mip, planesOn, range, volumeId]);

  useEffect(() => {
    const view = viewRef.current;
    if (view === null) return;
    if (!planesOn) {
      view.setPlanes(null);
      return;
    }
    view.setPlanes(
      slicePlaneImages(
        display,
        { columns: payload.columns, rows: payload.rows, slices: payload.slices },
        slices,
        colorWindow,
        colorLevel,
      ),
    );
  }, [slices, colorWindow, colorLevel, planesOn, display, payload]);

  return (
    <div className="voxel-pane voxel-pane-3d" data-voxel-pane="3d">
      <div className="voxel-pane-header">
        <span className="voxel-axis-pill">3D VOLUME · {VOLUME_PRESETS[preset]?.name}</span>
      </div>
      <div ref={hostRef} className="voxel-3d-host" data-volume={volumeId}>
        {failed ? (
          <p className="muted small">WebGL is unavailable in this environment.</p>
        ) : (
          <canvas ref={canvasRef} />
        )}
      </div>
    </div>
  );
}
