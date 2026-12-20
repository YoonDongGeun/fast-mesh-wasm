// Dedicated Voxel / DICOM Editor orchestrator:
// - Top layout toolbar (`VoxelTopTools`)
// - Left source/mesh list sidebar & empty onboarding
// - Coordinates `VoxelViewportGrid` + `VoxelControlSidebar`
import type { MeshHandle } from "fast-mesh-wasm";
import { useScene, useSelection } from "fast-mesh-wasm/react";
import { useEffect, useMemo, useState } from "react";
import {
  type AppState,
  type Item,
  useSceneState,
  useToolState,
  useViewState,
} from "../../app/state/app-state";
import { dataRange } from "../../features/ct/ux/volume-lut";
import { patchVolumeMpr, useVolumeMpr } from "../../features/ct/ux/volume-mpr";
import { VOLUME_PRESETS } from "../../features/ct/ux/volume-presets";
import { usePanelVolume, useSliceViewsProbe } from "../../features/ct/ux/use-volume-panel";
import { selectMesh } from "../../features/select/ux/selection";
import { PHANTOM_NAMES, type PhantomKind } from "../../io/phantom";
import type { VolumePayload } from "../../io/protocol";
import type { SampleKind } from "../../io/vtkjs";
import type { EditorContextProps } from "../../shell/editors/registry";
import { Icon } from "../../shared/ui/Icons";
import { VoxelControlSidebar } from "./VoxelControlSidebar";
import type { VoxelLayout } from "./voxel-presets";
import { VoxelSourceSidebar } from "./VoxelSourceSidebar";
import { VoxelViewportGrid } from "./VoxelViewportGrid";
import "./voxel-editor.css";

export function VoxelTopTools({ app, editor }: EditorContextProps) {
  const [selection] = useSelection();
  const items = useSceneState(app.scene, (s) => s.items);
  const mpr = useToolState(app.tools, (s) => s.volumeMpr);
  const volumeItem =
    items.find((i) => i.mesh === selection && i.volumeId !== null) ??
    items.find((i) => i.volumeId !== null) ??
    null;
  const layout: VoxelLayout = (mpr?.volumeId === volumeItem?.volumeId ? mpr?.layout : undefined) ?? "quad";

  const setLayout = (next: VoxelLayout) => {
    if (volumeItem?.volumeId) {
      patchVolumeMpr(app.tools, volumeItem.volumeId, { layout: next });
    }
  };

  return (
    <div className="top-tools-group" role="toolbar" aria-label="Voxel workspace tools">
      <div className="segmented-pills" role="group" aria-label="MPR layout">
        <button
          type="button"
          data-voxel-layout="quad"
          aria-pressed={layout === "quad"}
          onClick={() => setLayout("quad")}
          title="2x2 MPR Quad (3D + Axial + Coronal + Sagittal)"
        >
          <Icon name="layoutQuad" size={14} />
          MPR Quad
        </button>
        <button
          type="button"
          data-voxel-layout="3d"
          aria-pressed={layout === "3d"}
          onClick={() => setLayout("3d")}
          title="Full-screen 3D Volume Raycast"
        >
          <Icon name="layout3d" size={14} />
          3D Volume
        </button>
        <button
          type="button"
          data-voxel-layout="slices"
          aria-pressed={layout === "slices"}
          onClick={() => setLayout("slices")}
          title="Side-by-side 2D Slice Views"
        >
          <Icon name="layoutSlices" size={14} />
          2D Slices
        </button>
      </div>
      <button type="button" className="top-tool-btn" onClick={() => editor.commandBus.dispatch("file:open")} title="Open DICOM series (.dcm)">
        <Icon name="upload" size={14} />
        Open DICOM
      </button>
    </div>
  );
}

type FocusCallback = (
  mesh: MeshHandle | null,
  dir?: readonly [number, number, number],
  box?: { center: readonly [number, number, number]; radius: number },
) => void;

export function VoxelEditorWorkspace(props: EditorContextProps) {
  const { app, editor, loader, files } = props;
  const { loadPhantom: onLoadPhantom, loadSample: onLoadSample } = files;
  const onFocus: FocusCallback = (mesh, dir, box) => app.requestFocus(mesh, dir, box);
  const store = useScene();
  const [selection, select] = useSelection();
  const items = useSceneState(app.scene, (s) => s.items);
  const leftVisible = useViewState(app.view, (s) => s.leftVisible);
  const volumes = useMemo(() => items.filter((i) => i.volumeId !== null), [items]);
  const meshItems = useMemo(() => items.filter((i) => i.volumeId === null), [items]);

  // Keep SceneStore / WorkerScene flushing while MeshEditor's <Viewport> (and its R3F
  // useFrameDriver) is unmounted, so CT sample loads and "Extract Mesh to Scene" settle
  // immediately instead of waiting until the user switches back to Mesh Editor.
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      try {
        store.commitFrame();
      } catch {
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [store]);

  const activeVolumeItem = volumes.find((i) => i.mesh === selection) ?? volumes[0] ?? null;

  // Auto-select the first volume when entering Voxel Editor if none is selected
  useEffect(() => {
    if (activeVolumeItem !== null && activeVolumeItem.mesh !== selection) {
      selectMesh(app, select, selection, activeVolumeItem.mesh, false);
    }
  }, [app, select, selection, activeVolumeItem]);

  return (
    <div
      className={`voxel-editor${leftVisible ? "" : " is-left-collapsed"}`}
      data-editor-workspace="voxel"
    >
      <VoxelSourceSidebar
        volumes={volumes}
        meshItems={meshItems}
        activeVolumeItem={activeVolumeItem}
        onOpenFile={() => editor.commandBus.dispatch("file:open")}
        onSelectVolume={(mesh) => selectMesh(app, select, selection, mesh, false)}
        onLoadSample={onLoadSample}
        onLoadPhantom={onLoadPhantom}
        onOpenMesh={(mesh) => {
          selectMesh(app, select, selection, mesh, false);
          onFocus(mesh);
          app.setActiveEditor("mesh");
        }}
      />

      {activeVolumeItem === null || activeVolumeItem.volumeId === null ? (
        <VoxelEmptyState
          onOpenFile={() => editor.commandBus.dispatch("file:open")}
          onLoadSample={onLoadSample}
          onLoadPhantom={onLoadPhantom}
        />
      ) : (
        <VoxelActiveSession
          key={activeVolumeItem.volumeId}
          app={app}
          loader={loader}
          item={activeVolumeItem}
          volumeId={activeVolumeItem.volumeId}
          onFocus={onFocus}
        />
      )}
    </div>
  );
}

function VoxelEmptyState(props: {
  onOpenFile: () => void;
  onLoadSample: (kind: SampleKind) => void;
  onLoadPhantom: (kind: PhantomKind) => void;
}) {
  const { onOpenFile, onLoadSample, onLoadPhantom } = props;
  return (
    <>
      <main className="voxel-stage">
        <div className="voxel-empty" data-voxel-empty>
          <div className="voxel-empty-card">
            <h2>Voxel &amp; DICOM Workstation</h2>
            <p>
              Inspect medical CT/MRI stacks in synchronized 2×2 MPR views, tune HU Window/Level and presets, and
              extract clean surface meshes directly into the Mesh Editor.
            </p>
            <div className="voxel-empty-grid">
              <button type="button" className="voxel-empty-btn primary" onClick={onOpenFile}>
                <Icon name="upload" size={16} />
                Load DICOM Series (.dcm)
              </button>
              <button
                type="button"
                className="voxel-empty-btn"
                data-action="voxel-quick-headsq"
                onClick={() => onLoadSample("headsq")}
              >
                <Icon name="volume" size={15} />
                Head CT (Sample)
              </button>
              <button
                type="button"
                className="voxel-empty-btn"
                data-action="voxel-quick-lidc2"
                onClick={() => onLoadSample("lidc2")}
              >
                <Icon name="volume" size={15} />
                Chest CT (Sample)
              </button>
              <button type="button" className="voxel-empty-btn" onClick={() => onLoadPhantom("brain")}>
                <Icon name="sparkles" size={15} />
                Brain Phantom
              </button>
              <button type="button" className="voxel-empty-btn" onClick={() => onLoadPhantom("vessels")}>
                <Icon name="sparkles" size={15} />
                Vessels Phantom
              </button>
            </div>
          </div>
        </div>
      </main>
      <aside className="voxel-right" aria-label="Voxel controls">
        <div className="voxel-card">
          <div className="voxel-card-head">
            <h3>Ready</h3>
          </div>
          <p className="muted small">Load a DICOM series or CT sample to enable 3D volume raycasting and mesh extraction.</p>
        </div>
      </aside>
    </>
  );
}

function VoxelActiveSession(props: {
  app: AppState;
  loader: EditorContextProps["loader"];
  item: Item;
  volumeId: string;
  onFocus: FocusCallback;
}) {
  const { app, loader, item, volumeId, onFocus } = props;
  const [, select] = useSelection();
  const { payload, failed } = usePanelVolume(loader, volumeId);

  if (failed) {
    return (
      <>
        <main className="voxel-stage">
          <div className="voxel-empty">
            <div className="voxel-empty-card">
              <h2>Volume Unavailable</h2>
              <p>The source volume for {item.name} is no longer retained in worker memory.</p>
            </div>
          </div>
        </main>
        <aside className="voxel-right" />
      </>
    );
  }

  if (payload === null) {
    return (
      <>
        <main className="voxel-stage">
          <div className="voxel-empty">
            <div className="voxel-empty-card">
              <h2>Loading Volume…</h2>
              <p>Fetching voxel grid for {item.name}…</p>
            </div>
          </div>
        </main>
        <aside className="voxel-right" />
      </>
    );
  }

  const suggested = item.preset === null ? -1 : VOLUME_PRESETS.findIndex((p) => p.name === item.preset);
  const initialPreset = suggested < 0 ? 0 : suggested;

  return (
    <VoxelLoadedWorkspace
      app={app}
      loader={loader}
      select={select}
      item={item}
      payload={payload}
      volumeId={volumeId}
      initialPreset={initialPreset}
      onFocus={onFocus}
    />
  );
}

function VoxelLoadedWorkspace(props: {
  app: AppState;
  loader: EditorContextProps["loader"];
  select: (mesh: Item["mesh"] | null) => void;
  item: Item;
  payload: VolumePayload;
  volumeId: string;
  initialPreset: number;
  onFocus: FocusCallback;
}) {
  const { app, loader, payload, volumeId, initialPreset, select, onFocus } = props;
  const {
    live,
    display,
    range,
    windowName,
    colorWindow: presetW,
    colorLevel: presetL,
    setPreset,
    setWindow,
    setSlices,
  } = useVolumeMpr(app.tools, payload, volumeId, initialPreset, true);

  const [mip, setMip] = useState(false);
  const [planesOn, setPlanesOn] = useState(true);
  const [extracting, setExtracting] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [lastExtracted, setLastExtracted] = useState<Item | null>(null);

  const slices = live?.slices ?? {
    axial: Math.floor((payload.slices - 1) / 2),
    coronal: Math.floor((payload.rows - 1) / 2),
    sagittal: Math.floor((payload.columns - 1) / 2),
  };
  const layout: VoxelLayout = live?.layout ?? "quad";
  const colorWindow = live?.customWindow ?? presetW;
  const colorLevel = live?.customLevel ?? presetL;
  const defaultIso = useMemo(() => {
    const r = dataRange(display);
    return Math.round(Math.min(r[1], Math.max(r[0], 300)));
  }, [display]);
  const isoThreshold = live?.isoThreshold ?? defaultIso;
  const showIsoPreview = live?.showIsoPreview ?? true;
  const markReady = useSliceViewsProbe(volumeId, windowName, slices);

  const handleExtractMesh = async () => {
    setExtracting(true);
    setExtractError(null);
    try {
      const name = `${props.item.name.replace(/\s*\(iso.*\)$/i, "")} · ISO ${Math.round(isoThreshold)}`;
      const added = await loader.extractVolumeMesh(volumeId, isoThreshold, name);
      if (added.length > 0) {
        setLastExtracted(added[0]);
      } else {
        setExtractError("No surface generated at this threshold.");
      }
    } catch (err) {
      setExtractError(err instanceof Error ? err.message : String(err));
    } finally {
      setExtracting(false);
    }
  };

  return (
    <>
      <VoxelViewportGrid
        layout={layout}
        payload={payload}
        volumeId={volumeId}
        display={display}
        range={range}
        slices={slices}
        colorWindow={colorWindow}
        colorLevel={colorLevel}
        preset={live?.preset ?? initialPreset}
        mip={mip}
        planesOn={planesOn}
        isoThreshold={isoThreshold}
        showIsoPreview={showIsoPreview}
        setSlices={setSlices}
        onSliceReady={markReady}
      />
      <VoxelControlSidebar
        app={app}
        payload={payload}
        volumeId={volumeId}
        display={display}
        range={range}
        slices={slices}
        colorWindow={colorWindow}
        colorLevel={colorLevel}
        activePreset={live?.preset ?? initialPreset}
        activeWindow={live?.window ?? 0}
        hasCustomWindowLevel={live?.customWindow != null || live?.customLevel != null}
        mip={mip}
        planesOn={planesOn}
        isoThreshold={isoThreshold}
        showIsoPreview={showIsoPreview}
        extracting={extracting}
        extractError={extractError}
        lastExtracted={lastExtracted}
        setPreset={setPreset}
        setWindow={setWindow}
        setSlices={setSlices}
        onSetMip={setMip}
        onSetPlanesOn={setPlanesOn}
        onExtractMesh={() => void handleExtractMesh()}
        onOpenExtractedMesh={(addedItem) => {
          selectMesh(app, select, null, addedItem.mesh, false);
          onFocus(addedItem.mesh);
          app.setActiveEditor("mesh");
        }}
      />
    </>
  );
}
