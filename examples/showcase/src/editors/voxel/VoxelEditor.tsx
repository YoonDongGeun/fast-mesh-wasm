// Dedicated Voxel / DICOM Editor:
// - 2x2 MPR Quad (3D Volume + Axial/Coronal/Sagittal), 3D-only, or 3-Slice layouts
// - Custom Window / Level scrubbers + HU presets
// - Live ISO threshold preview on slices + off-thread "Extract Mesh to Scene"
import type { MeshHandle } from "fast-mesh-wasm";
import { useScene, useSelection } from "fast-mesh-wasm/react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  type AppState,
  type Item,
  useSceneState,
  useToolState,
  useViewState,
} from "../../app/state/app-state";
import { inspect } from "../../app/state/readouts";
import { VolumeView3D } from "../../features/ct/ui/volume-three";
import { patchVolumeMpr, useVolumeMpr } from "../../features/ct/ux/volume-mpr";
import { dataRange, normalizeVolume, presetLut } from "../../features/ct/ux/volume-lut";
import { VOLUME_PRESETS, WINDOW_PRESETS } from "../../features/ct/ux/volume-presets";
import { SLICE_AXES, sliceCount, slicePlaneImages } from "../../features/ct/ux/volume-slice";
import { usePanelVolume, useSliceViewsProbe } from "../../features/ct/ux/use-volume-panel";
import { selectMesh } from "../../features/select/ux/selection";
import { PHANTOM_NAMES, type PhantomKind } from "../../io/phantom";
import type { VolumePayload } from "../../io/protocol";
import { SAMPLE_NAMES, type SampleKind } from "../../io/vtkjs";
import type { EditorContextProps } from "../../shell/editors/registry";
import { Icon } from "../../shared/ui/Icons";
import { ScrubInput } from "../../shared/ui/ScrubInput";
import { VoxelSliceCanvas } from "./VoxelSliceCanvas";
import "./voxel-editor.css";

type VoxelLayout = "quad" | "3d" | "slices";

const ISO_TISSUE_PRESETS = [
  { label: "Skin -200", value: -200 },
  { label: "Soft +40", value: 40 },
  { label: "Vessels +150", value: 150 },
  { label: "Bone +300", value: 300 },
] as const;

const ANATOMICAL_HU_PRESETS = [
  { id: "bone", label: "Bone", hu: 300, window: 1800, level: 400, swatch: "#f1f5f9", hint: "≥ +300 HU" },
  { id: "teeth", label: "Teeth / Enamel", hu: 1200, window: 2500, level: 1000, swatch: "#fef08a", hint: "≥ +1200 HU" },
  { id: "soft", label: "Soft Tissue", hu: 40, window: 400, level: 40, swatch: "#f472b6", hint: "≥ +40 HU" },
  { id: "skin", label: "Skin", hu: -200, window: 600, level: -100, swatch: "#fdba74", hint: "≥ -200 HU" },
  { id: "airway", label: "Airway", hu: -700, window: 1500, level: -600, swatch: "#38bdf8", hint: "≥ -700 HU" },
] as const;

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
      patchVolumeMpr(app, volumeItem.volumeId, { layout: next });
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
      <button type="button" className="top-tool-btn" onClick={() => editor.commands.dispatch("file:open")} title="Open DICOM series (.dcm)">
        <Icon name="upload" size={14} />
        Open DICOM
      </button>
    </div>
  );
}

export function VoxelEditorWorkspace(props: EditorContextProps) {
  const { app, editor, loader, files } = props;
  const { loadPhantom: onLoadPhantom, loadSample: onLoadSample } = files;
  const onFocus = (
    mesh: MeshHandle | null,
    dir?: readonly [number, number, number],
    box?: { center: readonly [number, number, number]; radius: number },
  ) => app.requestFocus(mesh, dir, box);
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

  // Active volume is either selected volume item or the first loaded volume
  const activeVolumeItem =
    volumes.find((i) => i.mesh === selection) ?? volumes[0] ?? null;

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
      <aside className="voxel-left" aria-label="Volumes and extracted meshes">
        <div className="voxel-left-head">
          <h2>Volumes</h2>
          <button
            type="button"
            className="small"
            data-action="voxel-open-dicom"
            onClick={() => editor.commands.dispatch("file:open")}
            title="Load DICOM series"
          >
            <Icon name="plus" size={13} /> Add
          </button>
        </div>
        <div className="voxel-left-body">
          <div>
            <p className="voxel-section-title">Loaded Series ({volumes.length})</p>
            {volumes.length === 0 ? (
              <p className="muted small">No DICOM or CT volumes loaded.</p>
            ) : (
              <ul className="voxel-source-list">
                {volumes.map((v) => (
                  <li key={v.id}>
                    <button
                      type="button"
                      className="voxel-source-item"
                      data-voxel-source={v.name}
                      aria-pressed={activeVolumeItem?.id === v.id}
                      onClick={() => selectMesh(app, select, selection, v.mesh, false)}
                    >
                      <Icon name="volume" size={14} />
                      <span className="voxel-source-name" title={v.name}>
                        {v.name}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div>
            <p className="voxel-section-title">Quick Samples</p>
            <div className="voxel-chip-row">
              {(Object.keys(SAMPLE_NAMES) as SampleKind[]).map((kind) => (
                <button key={kind} type="button" data-action={`voxel-sample-${kind}`} onClick={() => onLoadSample(kind)}>
                  {SAMPLE_NAMES[kind]}
                </button>
              ))}
              {(Object.keys(PHANTOM_NAMES) as PhantomKind[]).map((kind) => (
                <button key={kind} type="button" data-action={`voxel-phantom-${kind}`} onClick={() => onLoadPhantom(kind)}>
                  {PHANTOM_NAMES[kind]}
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="voxel-section-title">Scene Meshes ({meshItems.length})</p>
            {meshItems.length === 0 ? (
              <p className="muted small">Extract an isosurface from a volume to edit it in the Mesh Editor.</p>
            ) : (
              <ul className="voxel-extracted-list">
                {meshItems.map((m) => (
                  <li key={m.id} className="voxel-extracted-item">
                    <span className="voxel-source-name" title={m.name}>
                      {m.name}
                    </span>
                    <button
                      type="button"
                      className="small"
                      data-action="voxel-open-mesh"
                      onClick={() => {
                        selectMesh(app, select, selection, m.mesh, false);
                        onFocus(m.mesh);
                        app.setActiveEditor("mesh");
                      }}
                    >
                      Edit →
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </aside>

      {activeVolumeItem === null || activeVolumeItem.volumeId === null ? (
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
                  <button type="button" className="voxel-empty-btn primary" onClick={() => editor.commands.dispatch("file:open")}>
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
                  <button
                    type="button"
                    className="voxel-empty-btn"
                    onClick={() => onLoadPhantom("brain")}
                  >
                    <Icon name="sparkles" size={15} />
                    Brain Phantom
                  </button>
                  <button
                    type="button"
                    className="voxel-empty-btn"
                    onClick={() => onLoadPhantom("vessels")}
                  >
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

type FocusCallback = (
  mesh: MeshHandle | null,
  dir?: readonly [number, number, number],
  box?: { center: readonly [number, number, number]; radius: number },
) => void;

function VoxelActiveSession(props: {
  app: AppState;
  loader: EditorContextProps["loader"];
  item: Item;
  volumeId: string;
  onFocus: FocusCallback;
}) {
  const { app, loader, item, volumeId, onFocus } = props;
  const store = useScene();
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
      store={store}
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
  store: ReturnType<typeof useScene>;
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
  } = useVolumeMpr(app, payload, volumeId, initialPreset, true);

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
            preset={live?.preset ?? initialPreset}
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
              onReady={markReady}
            />
          ))}
        </div>
      </main>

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
                aria-pressed={(live?.preset ?? initialPreset) === i}
                onClick={() => setPreset(i)}
              >
                {p.name}
              </button>
            ))}
          </div>
          <div className="row">
            <label className="check">
              <input type="checkbox" data-action="volume-mip" checked={mip} onChange={(e) => setMip(e.currentTarget.checked)} />
              MIP Mode
            </label>
            <label className="check">
              <input
                type="checkbox"
                data-action="volume-planes"
                checked={planesOn}
                onChange={(e) => setPlanesOn(e.currentTarget.checked)}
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
                aria-pressed={live?.customWindow == null && live?.customLevel == null && (live?.window ?? 0) === i}
                onClick={() => {
                  setWindow(i);
                  patchVolumeMpr(app, volumeId, { customWindow: null, customLevel: null });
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
            onChange={(v) => patchVolumeMpr(app, volumeId, { customWindow: v })}
          />
          <ScrubInput
            label="Level"
            data-voxel-level
            value={colorLevel}
            min={range[0]}
            max={range[1]}
            step={10}
            unit="HU"
            onChange={(v) => patchVolumeMpr(app, volumeId, { customLevel: v })}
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
                    patchVolumeMpr(app, volumeId, {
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
            onChange={(v) => patchVolumeMpr(app, volumeId, { isoThreshold: v })}
          />
          {(() => {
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
            );
          })()}
          <label className="check">
            <input
              type="checkbox"
              data-voxel-iso-preview
              checked={showIsoPreview}
              onChange={(e) => patchVolumeMpr(app, volumeId, { showIsoPreview: e.currentTarget.checked })}
            />
            Preview threshold mask &amp; contour on slices
          </label>
          <button
            type="button"
            className="primary voxel-extract-cta"
            data-action="voxel-extract-mesh"
            disabled={extracting}
            onClick={() => void handleExtractMesh()}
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
                onClick={() => {
                  selectMesh(app, select, null, lastExtracted.mesh, false);
                  onFocus(lastExtracted.mesh);
                  app.setActiveEditor("mesh");
                }}
              >
                Open in Mesh →
              </button>
            </div>
          ) : null}
        </div>
      </aside>
    </>
  );
}

function Voxel3DPane(props: {
  payload: VolumePayload;
  volumeId: string;
  display: Float32Array;
  range: [number, number];
  slices: Record<"axial" | "coronal" | "sagittal", number>;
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
