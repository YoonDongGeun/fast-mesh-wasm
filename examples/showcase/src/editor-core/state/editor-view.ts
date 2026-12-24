// Headless external store for viewport, display preferences, and app shell UI state:
// theme, sidebars, wireframe/shading, gizmo mode, camera requests,
// scale indicator, axis basis, heatmap display sliders, units, decimate-on-load,
// simple mode, build plate, active editor/tab/tool, toasts, command palette,
// load jobs, and history timeline UI. Zero React, DOM, or Three.js imports.
import type { MeshHandle } from "fast-mesh-wasm";
import type { CameraPort } from "fast-mesh-wasm/editor";
import { type BuildPlate, DEFAULT_BUILD_PLATE } from "../../shared/domain/build-plate";
import {
  clampSidebarWidth,
  defaultSettings,
  type PersistedSnapshot,
  type ScaleIndicator,
  settingsFromSnapshot,
  type ShowcaseSettings,
  type ShowcaseTheme,
} from "../../shared/ux/settings";
import { type ImportScale, type LengthUnit, NO_IMPORT_SCALE } from "../../shared/ux/units";
import { ExternalStore } from "./external-store";
import type {
  ActiveToolId,
  AppSnapshot,
  CameraDirectionRequest,
  CameraPreset,
  CameraPresetRequest,
  CameraProjection,
  CameraStep,
  CameraStepRequest,
  DiagnosticShadingMode,
  FocusRequest,
  GizmoMode,
  HeatmapParams,
  HistoryStackState,
  HistoryStackStep,
  Job,
  ViewPrefsSlice,
  WorkbenchTab,
} from "./types";

export interface EditorViewSnapshot extends ViewPrefsSlice {
  readonly buildPlate: BuildPlate;
  readonly activeEditor: string;
  readonly activeTab: WorkbenchTab;
  readonly activeTool: ActiveToolId | null;
  readonly toast: { id: number; message: string; kind: "info" | "success" | "warn" } | null;
  readonly commandPaletteOpen: boolean;
  readonly jobs: readonly Job[];
  readonly historyStack: HistoryStackState;
  readonly historyOpen: boolean;
  readonly historyNotice: { readonly text: string } | null;
}

export function createInitialViewPrefsSlice(initial: ShowcaseSettings): ViewPrefsSlice {
  return {
    theme: initial.theme,
    leftVisible: initial.leftVisible,
    rightVisible: initial.rightVisible,
    leftWidth: initial.leftWidth,
    rightWidth: initial.rightWidth,
    wireframe: initial.wireframe,
    shadingMode: "smooth",
    creaseAngleDeg: 35,
    gizmoMode: "translate",
    focusRequest: null,
    resetViewTick: 0,
    cameraProjection: initial.cameraProjection,
    cameraPresetRequest: null,
    cameraDirectionRequest: null,
    cameraStepRequest: null,
    scaleIndicator: initial.scaleIndicator,
    showAxisBasis: initial.showAxisBasis,
    edgeSoftness: initial.edgeSoftness,
    heatmapParams: initial.heatmap === null ? null : { ...initial.heatmap },
    heatmapFast: initial.heatmapFast,
    units: initial.defaultUnits,
    defaultUnits: initial.defaultUnits,
    importScale: NO_IMPORT_SCALE,
    decimateOnLoad: initial.decimateOnLoad,
    simpleMode: false,
  };
}

/** Projects a persisted `ShowcaseSettings` document onto the corresponding snapshot patch. */
export function applySettings(settings: ShowcaseSettings): Partial<AppSnapshot> {
  return {
    theme: settings.theme,
    leftVisible: settings.leftVisible,
    rightVisible: settings.rightVisible,
    leftWidth: settings.leftWidth,
    rightWidth: settings.rightWidth,
    wireframe: settings.wireframe,
    edgeSoftness: settings.edgeSoftness,
    repairOverlays: { ...settings.repairOverlays },
    collisionMode: settings.collisionMode,
    heatmapParams: settings.heatmap === null ? null : { ...settings.heatmap },
    heatmapFast: settings.heatmapFast,
    decimateOnLoad: settings.decimateOnLoad,
    sculptRemesh: settings.sculptEvenOut,
    sculptLiveRemesh: settings.sculptLiveRemesh,
    sculptDyntopo: settings.sculptDyntopo,
    sculptDyntopoMode: settings.sculptDyntopoMode,
    sculptDyntopoDetail: settings.sculptDyntopoDetail,
    maskRadius: settings.maskRadius,
    sculptMethods: { ...settings.sculptMethods },
    sculptGrabPoisson: settings.sculptGrabPoisson,
    sculptFilter: { ...settings.sculptFilter },
    sculptSymmetry: { ...settings.sculptSymmetry },
    units: settings.defaultUnits,
    defaultUnits: settings.defaultUnits,
    importScale: NO_IMPORT_SCALE,
    shadingMode: "smooth",
    creaseAngleDeg: 35,
    healerOverlays: { selfIntersections: true, inverted: true, slivers: true },
    sculptPinToActive: false,
    cameraProjection: settings.cameraProjection,
    scaleIndicator: settings.scaleIndicator,
    showAxisBasis: settings.showAxisBasis,
    buildPlate: { ...settings.buildPlate },
  };
}

/** Collects the persisted display settings from a snapshot (or compatible subset). */
export function settingsSnapshot(snap: PersistedSnapshot): ShowcaseSettings {
  return settingsFromSnapshot(snap);
}

export function wireframePatch(
  on: boolean,
  currentShadingMode: DiagnosticShadingMode,
): Partial<Pick<ViewPrefsSlice, "wireframe" | "shadingMode">> {
  return {
    wireframe: on,
    ...(on === false && currentShadingMode === "wireframeShaded" ? { shadingMode: "smooth" } : {}),
  };
}

export function clampCreaseAngleDeg(deg: number): number | null {
  if (!Number.isFinite(deg)) {
    return null;
  }
  return Math.min(175, Math.max(5, deg));
}

export function nextCameraPresetRequest(
  prev: CameraPresetRequest | null,
  preset: CameraPreset,
): CameraPresetRequest {
  return { preset, n: (prev?.n ?? 0) + 1 };
}

export function nextCameraDirectionRequest(
  prev: CameraDirectionRequest | null,
  dir: readonly [number, number, number],
  up: readonly [number, number, number],
): CameraDirectionRequest {
  return { dir: [...dir], up: [...up], n: (prev?.n ?? 0) + 1 };
}

export function nextCameraStepRequest(
  prev: CameraStepRequest | null,
  step: CameraStep,
): CameraStepRequest {
  return { ...step, n: (prev?.n ?? 0) + 1 };
}

export function pushHistoryStepInMeta(
  cur: HistoryStackState,
  id: number,
  label: string,
  detail?: string,
  now: number = Date.now(),
): HistoryStackState {
  const base = cur.steps.slice(0, cur.cursor);
  const nextStep: HistoryStackStep = {
    id,
    label,
    ...(detail === undefined ? {} : { detail }),
    at: now,
  };
  const combined = [...base, nextStep];
  const trimmed = combined.length > 100 ? combined.slice(combined.length - 100) : combined;
  return {
    steps: trimmed,
    cursor: trimmed.length,
  };
}

export function moveHistoryCursorInMeta(cur: HistoryStackState, delta: number): HistoryStackState | null {
  const nextCursor = Math.max(0, Math.min(cur.steps.length, cur.cursor + delta));
  if (nextCursor === cur.cursor) {
    return null;
  }
  return {
    steps: cur.steps,
    cursor: nextCursor,
  };
}

export function upsertJobInMeta(jobs: readonly Job[], job: Job): Job[] {
  return jobs.some((j) => j.id === job.id) ? jobs.map((j) => (j.id === job.id ? job : j)) : [...jobs, job];
}

export function dropJobInMeta(jobs: readonly Job[], id: number): Job[] {
  return jobs.filter((j) => j.id !== id);
}

export { clampSidebarWidth };

export function createInitialEditorView(initial: ShowcaseSettings = defaultSettings()): EditorViewSnapshot {
  return {
    ...createInitialViewPrefsSlice(initial),
    buildPlate: { ...DEFAULT_BUILD_PLATE, ...initial.buildPlate },
    activeEditor: "mesh",
    activeTab: "home",
    activeTool: null,
    toast: null,
    commandPaletteOpen: false,
    jobs: [],
    historyStack: { steps: [], cursor: 0 },
    historyOpen: false,
    historyNotice: null,
  };
}

export class EditorView extends ExternalStore<EditorViewSnapshot> {
  #nextHistoryStep = 1;
  #pendingHistoryLabel: { label: string; detail?: string } | null = null;

  constructor(initial: ShowcaseSettings = defaultSettings()) {
    super(createInitialEditorView(initial));
  }

  /** Sets the heatmap's boundary softness (a display setting: not undoable). */
  setEdgeSoftness(width: number): void {
    this.patch({ edgeSoftness: width });
  }

  /** Draws every mesh wireframed or solid (a display setting: not undoable). */
  setWireframe(on: boolean): void {
    this.patch(wireframePatch(on, this.getSnapshot().shadingMode));
  }

  /** Sets the viewport diagnostic shading mode (#232). */
  setShadingMode(shadingMode: DiagnosticShadingMode): void {
    this.patch({ shadingMode });
  }

  /** Sets the dihedral crease threshold (degrees) for Auto-Crease shading (#232). */
  setCreaseAngleDeg(deg: number): void {
    const clamped = clampCreaseAngleDeg(deg);
    if (clamped !== null) {
      this.patch({ creaseAngleDeg: clamped });
    }
  }

  /** Sets the active TransformControls gizmo mode ("translate" | "rotate" | "scale"). */
  setGizmoMode(gizmoMode: GizmoMode): void {
    if (this.getSnapshot().gizmoMode !== gizmoMode) {
      this.patch({ gizmoMode });
    }
  }

  /** Requests the viewport camera to focus a mesh or world bounding box. */
  requestFocus(
    mesh: MeshHandle | null,
    dir?: readonly [number, number, number],
    box?: { center: readonly [number, number, number]; radius: number },
  ): void {
    const n = (this.getSnapshot().focusRequest?.n ?? 0) + 1;
    const req: FocusRequest = { mesh, n };
    if (dir !== undefined) {
      req.dir = dir;
    }
    if (box !== undefined) {
      req.box = box;
    }
    this.patch({ focusRequest: req });
  }

  /** Triggers a viewport camera reset-view transition. */
  requestResetView(): void {
    this.patch({ resetViewTick: this.getSnapshot().resetViewTick + 1 });
  }

  /** Switches the viewport camera projection mode (#195). */
  setCameraProjection(cameraProjection: CameraProjection): void {
    if (this.getSnapshot().cameraProjection !== cameraProjection) {
      this.patch({ cameraProjection });
    }
  }

  /** Toggles between Perspective and Orthographic projection (#195). */
  toggleCameraProjection(): CameraProjection {
    const next: CameraProjection =
      this.getSnapshot().cameraProjection === "perspective" ? "orthographic" : "perspective";
    this.patch({ cameraProjection: next });
    return next;
  }

  /** Requests the viewport to frame the scene from a standard camera preset (#195). */
  requestCameraPreset(preset: CameraPreset): void {
    this.patch({ cameraPresetRequest: nextCameraPresetRequest(this.getSnapshot().cameraPresetRequest, preset) });
  }

  /** Requests the viewport to orbit/snap along an arbitrary ViewCube direction (#232). */
  requestCameraDirection(dir: readonly [number, number, number], up: readonly [number, number, number]): void {
    this.patch({
      cameraDirectionRequest: nextCameraDirectionRequest(this.getSnapshot().cameraDirectionRequest, dir, up),
    });
  }

  /** Requests a navigation cube arrow step: an orbit or a roll of the view (#255). */
  requestCameraStep(step: CameraStep): void {
    this.patch({ cameraStepRequest: nextCameraStepRequest(this.getSnapshot().cameraStepRequest, step) });
  }

  /** Sets the viewport's scale indicator (#255). */
  setScaleIndicator(scaleIndicator: ScaleIndicator): void {
    this.patch({ scaleIndicator });
  }

  /** Shows or hides the XYZ axis basis (#255). */
  setShowAxisBasis(showAxisBasis: boolean): void {
    this.patch({ showAxisBasis });
  }

  /** Whether heavy loads are decimated on load. */
  setDecimateOnLoad(on: boolean): void {
    this.patch({ decimateOnLoad: on });
  }

  /** Sets the app theme. */
  setTheme(theme: ShowcaseTheme): void {
    this.patch({ theme });
  }

  /** Shows or hides the left sidebar. */
  setLeftVisible(visible: boolean): void {
    this.patch({ leftVisible: visible });
  }

  /** Shows or hides the right sidebar. */
  setRightVisible(visible: boolean): void {
    this.patch({ rightVisible: visible });
  }

  /** Sets the left sidebar's width in pixels, clamped. */
  setLeftWidth(width: number): void {
    this.patch({ leftWidth: clampSidebarWidth(width) });
  }

  /** Sets the right sidebar's width in pixels, clamped. */
  setRightWidth(width: number): void {
    this.patch({ rightWidth: clampSidebarWidth(width) });
  }

  /** Sets the heatmap sliders (`null`: follow the meshes' scale). */
  setHeatmapParams(params: HeatmapParams | null): void {
    this.patch({ heatmapParams: params });
  }

  /** Sets fast heatmap mode (bounded fields). */
  setHeatmapFast(fast: boolean): void {
    this.patch({ heatmapFast: fast });
  }

  /** The display unit picked by hand: this project's, and the default from here on. */
  setUnits(units: LengthUnit): void {
    this.patch({ units, defaultUnits: units });
  }

  /** The display unit of a project just opened; `undefined` takes the default. */
  setProjectUnits(units: LengthUnit | undefined): void {
    this.patch({ units: units ?? this.getSnapshot().defaultUnits });
  }

  /** Sets what files loaded from here on are assumed to be in. */
  setImportScale(importScale: ImportScale): void {
    this.patch({ importScale });
  }

  /** Enables or disables the simplified single-strip Mesh Editor mode. */
  setSimpleMode(simpleMode: boolean): void {
    if (this.getSnapshot().simpleMode !== simpleMode) {
      this.patch({ simpleMode });
    }
  }

  /** Toggles simplified Mesh Editor mode. */
  toggleSimpleMode(): void {
    this.setSimpleMode(!this.getSnapshot().simpleMode);
  }

  /** Changes the build plate: its size, place, spacing, or whether it shows (#266). */
  setBuildPlate(patch: Partial<BuildPlate>): void {
    this.patch({ buildPlate: { ...this.getSnapshot().buildPlate, ...patch } });
  }

  /** Restores all persisted view/display settings to `settings` without touching shell/workspace fields. */
  applyDisplaySettings(settings: ShowcaseSettings): void {
    this.patch({
      theme: settings.theme,
      leftVisible: settings.leftVisible,
      rightVisible: settings.rightVisible,
      leftWidth: settings.leftWidth,
      rightWidth: settings.rightWidth,
      wireframe: settings.wireframe,
      edgeSoftness: settings.edgeSoftness,
      heatmapParams: settings.heatmap === null ? null : { ...settings.heatmap },
      heatmapFast: settings.heatmapFast,
      decimateOnLoad: settings.decimateOnLoad,
      units: settings.defaultUnits,
      defaultUnits: settings.defaultUnits,
      importScale: NO_IMPORT_SCALE,
      shadingMode: "smooth",
      creaseAngleDeg: 35,
      cameraProjection: settings.cameraProjection,
      scaleIndicator: settings.scaleIndicator,
      showAxisBasis: settings.showAxisBasis,
      buildPlate: { ...settings.buildPlate },
    });
  }

  /** Switches the active editor workspace ("mesh", "voxel", or registered custom editors). */
  setActiveEditor(activeEditor: string): void {
    if (this.getSnapshot().activeEditor !== activeEditor) {
      this.patch({ activeEditor });
    }
  }

  /** Sets the active workspace ribbon tab (#228). */
  setActiveTab(activeTab: WorkbenchTab): void {
    if (this.getSnapshot().activeTab !== activeTab) {
      this.patch({ activeTab });
    }
  }

  /** Updates the active single-tool drawer id in the Mesh Editor (`null` when collapsed). */
  setActiveTool(activeTool: ActiveToolId | null): void {
    if (this.getSnapshot().activeTool !== activeTool) {
      this.patch({ activeTool });
    }
  }

  /** Sets `activeTool` and atomically reveals `rightVisible` when `tool !== null`. */
  openTool(tool: ActiveToolId | null): void {
    const snap = this.getSnapshot();
    const needReveal = tool !== null && !snap.rightVisible;
    if (snap.activeTool === tool && !needReveal) {
      return;
    }
    this.patch(needReveal ? { activeTool: tool, rightVisible: true } : { activeTool: tool });
  }

  /** Displays a transient bottom-left action toast in the workspace. */
  showToast(message: string, kind: "info" | "success" | "warn" = "info"): void {
    const id = (this.getSnapshot().toast?.id ?? 0) + 1;
    this.patch({ toast: { id, message, kind } });
  }

  /** The toast of an action that failed. */
  showFailure(label: string, error: unknown): void {
    this.showToast(`${label} failed: ${error instanceof Error ? error.message : String(error)}`, "warn");
  }

  /** Dismisses the active action toast (optionally only if its id matches). */
  clearToast(id?: number): void {
    const cur = this.getSnapshot().toast;
    if (cur === null) {
      return;
    }
    if (id !== undefined && cur.id !== id) {
      return;
    }
    this.patch({ toast: null });
  }

  /** Opens or closes the Ctrl+K command search palette (#235). */
  setCommandPaletteOpen(commandPaletteOpen: boolean): void {
    if (this.getSnapshot().commandPaletteOpen !== commandPaletteOpen) {
      this.patch({ commandPaletteOpen });
    }
  }

  setJob(job: Job): void {
    this.patch({ jobs: upsertJobInMeta(this.getSnapshot().jobs, job) });
  }

  dropJob(id: number): void {
    this.patch({ jobs: dropJobInMeta(this.getSnapshot().jobs, id) });
  }

  /** Appends a labeled step to the history timeline, truncating any undone redo branch. */
  pushHistoryStep(label: string, detail?: string): void {
    this.patch({
      historyStack: pushHistoryStepInMeta(this.getSnapshot().historyStack, this.#nextHistoryStep++, label, detail),
    });
  }

  /** Moves the history timeline cursor by `delta` (`-1` on undo, `+1` on redo). */
  moveHistoryCursor(delta: number): void {
    const next = moveHistoryCursorInMeta(this.getSnapshot().historyStack, delta);
    if (next !== null) {
      this.patch({ historyStack: next });
    }
  }

  /** Keeps at most `count` of the undone steps: the engine dropped the others. */
  trimHistoryRedo(count: number): void {
    const { steps, cursor } = this.getSnapshot().historyStack;
    if (steps.length > cursor + count) {
      this.patch({ historyStack: { steps: steps.slice(0, cursor + count), cursor } });
    }
  }

  /** Clears the history timeline (e.g. when a new project resets scene history). */
  resetHistoryStack(): void {
    this.#pendingHistoryLabel = null;
    const { steps, cursor } = this.getSnapshot().historyStack;
    if (steps.length > 0 || cursor !== 0) {
      this.patch({ historyStack: { steps: [], cursor: 0 } });
    }
  }

  /** Registers an explicit label/detail override for the currently closing coalesced history step. */
  setPendingHistoryLabel(label: string, detail?: string): void {
    this.#pendingHistoryLabel = detail === undefined ? { label } : { label, detail };
  }

  /** Reads and clears any pending coalesced history step label override. */
  consumePendingHistoryLabel(): { label: string; detail?: string } | null {
    const pending = this.#pendingHistoryLabel;
    this.#pendingHistoryLabel = null;
    return pending;
  }

  /** Expands or collapses the bottom history stack tray. */
  setHistoryOpen(historyOpen: boolean): void {
    if (this.getSnapshot().historyOpen !== historyOpen) {
      this.patch({ historyOpen });
    }
  }

  /** Sets the notice of an action that cannot be undone; `null` dismisses it (#281). */
  setHistoryNotice(text: string | null): void {
    this.patch({ historyNotice: text === null ? null : { text } });
  }
}

/** Adapts `EditorView` camera requests into a `CameraPort` for headless or Three.js use. */
export function createViewCameraPort(view: EditorView): CameraPort<CameraPreset, CameraStep> {
  return {
    focusOn: (mesh, dir) => view.requestFocus(mesh, dir),
    focusBox: (box, dir) => view.requestFocus(null, dir, box),
    resetView: () => view.requestResetView(),
    requestPreset: (preset) => view.requestCameraPreset(preset),
    requestDirection: (dir, up) => view.requestCameraDirection(dir, up),
    requestStep: (step) => view.requestCameraStep(step),
  };
}
