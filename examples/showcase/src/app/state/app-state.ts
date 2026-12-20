// Temporary Tasks 3-9 live strangler bridge over `EditorDocument`, `EditorView`,
// `EditorWorkspace`, and `EditorTools`. Both legacy `AppState` callers and new
// `Editor` callers share the exact same live store instances until Task 10 deletes
// `examples/showcase/src/app/state/` completely.
import type { DyntopoMode, MeshHandle } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import { useSyncExternalStore } from "react";
import {
  type DocumentMetrologyState,
  EditorDocument,
  type EditorDocumentSnapshot,
} from "../../editor-core/document/editor-document";
import { EditorTools, type EditorToolsSnapshot } from "../../editor-core/state/editor-tools";
import { EditorView, type EditorViewSnapshot } from "../../editor-core/state/editor-view";
import { EditorWorkspace, type EditorWorkspaceSnapshot } from "../../editor-core/state/editor-workspace";
import type {
  ActiveColorbarLegend,
  ActiveToolId,
  AppSnapshot,
  BrushPick,
  CameraPreset,
  CameraProjection,
  CameraStep,
  CollisionMode,
  CollisionPair,
  DiagnosticShadingMode,
  GizmoMode,
  GroupSetup,
  HealerOverlayKind,
  HeatmapParams,
  InspectQuery,
  InspectSection,
  InspectTool,
  Item,
  Job,
  PlaneCutPreview,
  RepairAnalysis,
  RepairOverlayKind,
  SegmentCutState,
  SurfaceFieldOverlayData,
  SurfaceFieldState,
  VolumeMpr,
  Wave6State,
  WorkbenchTab,
} from "../../editor-core/state/types";
import type { LoadedMesh } from "../../io/protocol";
import type { BuildPlate } from "../../shared/domain/build-plate";
import type { Polyline, PolylineDisplay } from "../../shared/domain/polyline";
import type { SculptBrush, SculptMask } from "../../shared/domain/sculpt-types";
import type { Vec3 } from "../../shared/domain/vec3";
import {
  defaultSettings,
  type ScaleIndicator,
  type SculptFilterSettings,
  type SculptMethods,
  type SculptSymmetrySettings,
  type ShowcaseSettings,
  type ShowcaseTheme,
} from "../../shared/ux/settings";
import type { ImportScale, LengthUnit } from "../../shared/ux/units";
import { useSceneState } from "./scene-state";
import { useToolState } from "./tool-state";
import { useViewState } from "./view-state";
import { useWorkspaceState } from "./workspace-state";

export * from "../../editor-core/state/types";
export {
  EditorDocument as SceneState,
  EditorTools as ToolState,
  EditorView as ViewState,
  EditorWorkspace as WorkspaceState,
  useSceneState,
  useToolState,
  useViewState,
  useWorkspaceState,
};
export type {
  EditorDocumentSnapshot as SceneStateSnapshot,
  EditorToolsSnapshot as ToolStateSnapshot,
  EditorViewSnapshot as ViewStateSnapshot,
  EditorWorkspaceSnapshot as WorkspaceStateSnapshot,
};

interface SharedStores {
  readonly document: EditorDocument;
  readonly view: EditorView;
  readonly workspace: EditorWorkspace;
  readonly tools: EditorTools;
}

export class AppState {
  readonly document: EditorDocument;
  /** Temporary alias matching legacy `app.scene` calls (same live `EditorDocument`). */
  readonly scene: EditorDocument;
  readonly view: EditorView;
  readonly workspace: EditorWorkspace;
  readonly tools: EditorTools;

  #snap: AppSnapshot;
  #lastDoc: EditorDocumentSnapshot;
  #lastTools: EditorToolsSnapshot;
  #syncing = false;
  #pendingDocSync = false;
  #pendingToolsSync = false;
  #pendingNotify = false;
  #batchDepth = 0;
  #batchDirty = false;
  readonly #listeners = new Set<() => void>();
  readonly #itemRemovedListeners = new Set<(item: Item) => void>();

  /** Starts with the stored display settings (`main.tsx` passes them; tests take the defaults). */
  constructor(initial: ShowcaseSettings = defaultSettings(), shared?: SharedStores) {
    if (shared !== undefined) {
      this.document = shared.document;
      this.view = shared.view;
      this.workspace = shared.workspace;
      this.tools = shared.tools;
    } else {
      this.view = new EditorView(initial);
      this.workspace = new EditorWorkspace();
      this.tools = new EditorTools(initial);
      this.document = new EditorDocument({
        onHistoryNotice: (text) => this.workspace.setHistoryNotice(text),
        getCollisionMode: () => this.tools.getSnapshot().collisionMode,
      });
    }
    this.scene = this.document;
    this.document.configure({
      onHistoryNotice: (text) => this.workspace.setHistoryNotice(text),
      getCollisionMode: () => this.tools.getSnapshot().collisionMode,
    });

    this.#lastDoc = this.document.getSnapshot();
    this.#lastTools = this.tools.getSnapshot();
    if (shared !== undefined) {
      this.#drainSync("doc", false);
    }
    this.#snap = this.#compose();

    const notify = () => {
      if (this.#batchDepth > 0) {
        this.#batchDirty = true;
        return;
      }
      this.#flush();
    };

    this.document.subscribe(() => {
      if (this.#syncing) {
        this.#pendingDocSync = true;
        this.#pendingNotify = true;
        return;
      }
      this.#drainSync("doc", true);
      if (this.#pendingNotify) {
        this.#pendingNotify = false;
        notify();
      }
    });
    this.view.subscribe(notify);
    this.workspace.subscribe(notify);
    this.tools.subscribe(() => {
      if (this.#syncing) {
        this.#pendingToolsSync = true;
        this.#pendingNotify = true;
        return;
      }
      this.#drainSync("tools", true);
      if (this.#pendingNotify) {
        this.#pendingNotify = false;
        notify();
      }
    });

    this.document.onItemRemoved((item) => {
      if (this.#syncing) {
        this.#pendingToolsSync = true;
        this.#pendingNotify = true;
      }
      const wasOuter = !this.#syncing;
      this.#syncing = true;
      try {
        this.tools.dropItem(item, { skipDocumentFields: true });
        if (wasOuter) {
          this.#drainPendingLoops();
        }
      } finally {
        if (wasOuter) {
          this.#syncing = false;
        }
      }
      if (wasOuter) {
        this.#pendingNotify = false;
        notify();
      }
      for (const listener of this.#itemRemovedListeners) {
        listener(item);
      }
    });
  }

  /** Constructs a forwarding `AppState` sharing live `Editor` store instances. */
  static fromStores(shared: SharedStores): AppState {
    return new AppState(defaultSettings(), shared);
  }

  #drainSync(source: "doc" | "tools", shouldNotify: boolean): void {
    this.#syncing = true;
    if (source === "doc") this.#pendingDocSync = true;
    else this.#pendingToolsSync = true;
    if (shouldNotify) this.#pendingNotify = true;
    try {
      this.#drainPendingLoops();
    } finally {
      this.#syncing = false;
    }
  }

  #drainPendingLoops(): void {
    const MAX_SYNC_PASSES = 16;
    for (let pass = 0; pass < MAX_SYNC_PASSES; pass++) {
      const doDoc = this.#pendingDocSync;
      const doTools = this.#pendingToolsSync;
      if (!doDoc && !doTools) {
        return;
      }
      this.#pendingDocSync = false;
      this.#pendingToolsSync = false;
      if (doDoc) {
        this.#syncDocToTools();
      }
      if (doTools) {
        this.#syncToolsToDoc();
      }
    }
    this.#pendingDocSync = false;
    this.#pendingToolsSync = false;
  }

  #syncDocToTools(): void {
    const doc = this.document.getSnapshot();
    const prevDoc = this.#lastDoc;
    this.#lastDoc = doc;
    const tools = this.tools.getSnapshot();
    const patch: Partial<{ -readonly [K in keyof EditorToolsSnapshot]: EditorToolsSnapshot[K] }> = {};

    if (doc.collision !== prevDoc.collision && tools.collision !== doc.collision) {
      patch.collision = doc.collision;
    }
    if (doc.group !== prevDoc.group && tools.group !== doc.group) {
      patch.group = doc.group;
    }
    if (doc.surfaceField !== prevDoc.surfaceField && tools.surfaceField !== doc.surfaceField) {
      patch.surfaceField = doc.surfaceField;
    }
    if (doc.surfaceFieldValues !== prevDoc.surfaceFieldValues && tools.surfaceFieldValues !== doc.surfaceFieldValues) {
      patch.surfaceFieldValues = doc.surfaceFieldValues;
    }
    if (doc.metrology !== prevDoc.metrology) {
      const dm = doc.metrology;
      const pm = prevDoc.metrology;
      const wm = tools.wave6.metrology;
      const nextMetrology = {
        ...wm,
        ...(dm.fittedPrimitive !== pm.fittedPrimitive
          ? { fittedPrimitive: dm.fittedPrimitive?.report ?? null }
          : {}),
        ...(dm.showPrimitiveOverlay !== pm.showPrimitiveOverlay
          ? { showPrimitiveOverlay: dm.showPrimitiveOverlay }
          : {}),
        ...(dm.contourSlices !== pm.contourSlices
          ? { contourSlices: dm.contourSlices ? [...dm.contourSlices.slices] : null }
          : {}),
        ...(dm.showContoursOverlay !== pm.showContoursOverlay
          ? { showContoursOverlay: dm.showContoursOverlay }
          : {}),
        ...(dm.pointCloud !== pm.pointCloud ? { pointCloud: dm.pointCloud } : {}),
        ...(dm.showPointCloudOverlay !== pm.showPointCloudOverlay
          ? { showPointCloudOverlay: dm.showPointCloudOverlay }
          : {}),
        ...(dm.pointCloudReport !== pm.pointCloudReport ? { pointCloudReport: dm.pointCloudReport } : {}),
      };
      patch.wave6 = { ...tools.wave6, metrology: nextMetrology };
    }

    if (Object.keys(patch).length > 0) {
      this.#lastTools = { ...this.#lastTools, ...patch };
      this.tools.applyPatch(patch);
    }
  }

  #syncToolsToDoc(): void {
    const tools = this.tools.getSnapshot();
    const prevTools = this.#lastTools;
    this.#lastTools = tools;
    const doc = this.document.getSnapshot();
    const docPatch: Partial<{ -readonly [K in keyof EditorDocumentSnapshot]: EditorDocumentSnapshot[K] }> = {};

    if (tools.collision !== prevTools.collision) docPatch.collision = tools.collision;
    if (tools.group !== prevTools.group) docPatch.group = tools.group;
    if (tools.surfaceField !== prevTools.surfaceField) docPatch.surfaceField = tools.surfaceField;
    if (tools.surfaceFieldValues !== prevTools.surfaceFieldValues) docPatch.surfaceFieldValues = tools.surfaceFieldValues;

    if (tools.wave6.metrology !== prevTools.wave6.metrology) {
      const wm = tools.wave6.metrology;
      const pwm = prevTools.wave6.metrology;
      const dm = doc.metrology;
      const mp: Partial<{ -readonly [K in keyof DocumentMetrologyState]: DocumentMetrologyState[K] }> = {};
      if (wm.fittedPrimitive !== pwm.fittedPrimitive) {
        if (wm.fittedPrimitive === null) mp.fittedPrimitive = null;
        else if (dm.fittedPrimitive !== null) mp.fittedPrimitive = { mesh: dm.fittedPrimitive.mesh, report: wm.fittedPrimitive };
      }
      if (wm.showPrimitiveOverlay !== pwm.showPrimitiveOverlay) mp.showPrimitiveOverlay = wm.showPrimitiveOverlay;
      if (wm.contourSlices !== pwm.contourSlices) {
        if (wm.contourSlices === null) mp.contourSlices = null;
        else if (dm.contourSlices !== null) mp.contourSlices = { mesh: dm.contourSlices.mesh, slices: wm.contourSlices };
      }
      if (wm.showContoursOverlay !== pwm.showContoursOverlay) mp.showContoursOverlay = wm.showContoursOverlay;
      if (wm.pointCloud !== pwm.pointCloud) mp.pointCloud = wm.pointCloud;
      if (wm.showPointCloudOverlay !== pwm.showPointCloudOverlay) mp.showPointCloudOverlay = wm.showPointCloudOverlay;
      if (wm.pointCloudReport !== pwm.pointCloudReport) mp.pointCloudReport = wm.pointCloudReport;
      if (Object.keys(mp).length > 0) docPatch.metrology = { ...dm, ...mp };
    }

    if (Object.keys(docPatch).length > 0) {
      this.#lastDoc = { ...this.#lastDoc, ...docPatch };
      this.document.applyPatch(docPatch);
    }
  }

  #compose(): AppSnapshot {
    const doc = this.document.getSnapshot();
    return {
      ...this.tools.getSnapshot(),
      ...this.view.getSnapshot(),
      ...this.workspace.getSnapshot(),
      items: doc.items,
      checks: doc.checks,
      meshGroups: doc.meshGroups,
      multi: doc.multi,
      polylines: doc.polylines,
      polylineSelection: doc.polylineSelection,
      collision: doc.collision,
      group: doc.group,
      surfaceField: doc.surfaceField,
      surfaceFieldValues: doc.surfaceFieldValues,
    };
  }

  #flush(): void {
    this.#snap = this.#compose();
    for (const l of this.#listeners) {
      l();
    }
  }

  #batch<R>(fn: () => R): R {
    this.#batchDepth++;
    try {
      return fn();
    } finally {
      this.#batchDepth--;
      if (this.#batchDepth === 0 && this.#batchDirty) {
        this.#batchDirty = false;
        this.#flush();
      }
    }
  }

  getSnapshot = (): AppSnapshot => this.#snap;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  onItemRemoved(listener: (item: Item) => void): () => void {
    this.#itemRemovedListeners.add(listener);
    return () => this.#itemRemovedListeners.delete(listener);
  }

  // ── EditorDocument delegation ──
  follow(store: SceneStore): () => void { return this.document.follow(store); }
  setHistoryNotice(text: string | null): void { this.workspace.setHistoryNotice(text); }
  syncMeshes(store: SceneStore): void { this.#batch(() => this.document.syncMeshes(store)); }
  parkedVolumes(): string[] { return this.document.parkedVolumes(); }
  addMesh(store: SceneStore, loaded: LoadedMesh, options: { undoable?: boolean } = {}): Item {
    return this.document.addMesh(store, loaded, options);
  }
  adoptSceneMesh(store: SceneStore, mesh: MeshHandle, name: string): Item {
    return this.document.adoptSceneMesh(store, mesh, name);
  }
  listMesh(mesh: MeshHandle, meta: Pick<Item, "name" | "triangles" | "center" | "radius">): Item {
    return this.document.listMesh(mesh, meta);
  }
  removeMesh(store: SceneStore, item: Item, options: { undoable?: boolean } = {}): void {
    this.#batch(() => this.document.removeMesh(store, item, options));
  }
  setItemColor(mesh: MeshHandle, color: number): void { this.document.setItemColor(mesh, color); }
  setMeshLocked(mesh: MeshHandle, locked: boolean): void { this.document.setMeshLocked(mesh, locked); }
  setMeshShadingOverride(mesh: MeshHandle, shadingOverride: DiagnosticShadingMode | null): void {
    this.document.setMeshShadingOverride(mesh, shadingOverride);
  }
  renameMesh(mesh: MeshHandle, name: string): void { this.document.renameMesh(mesh, name); }
  toggleCheck(mesh: MeshHandle, on: boolean): void { this.document.toggleCheck(mesh, on); }
  createGroup(name: string): void { this.document.createGroup(name); }
  createAnalyzeGroup(members: readonly MeshHandle[], name?: string): number | null {
    return this.document.createAnalyzeGroup(members, name);
  }
  addMembersToGroup(id: number, members: readonly MeshHandle[]): void { this.document.addMembersToGroup(id, members); }
  renameGroup(id: number, name: string): void { this.document.renameGroup(id, name); }
  removeGroup(id: number): void { this.document.removeGroup(id); }
  setGroupColored(id: number, on: boolean): void { this.document.setGroupColored(id, on); }
  setMulti(multi: readonly MeshHandle[]): void { this.document.setMulti(multi); }
  editPolylines(store: SceneStore, polylines: readonly Polyline[], select?: readonly number[]): void {
    this.document.editPolylines(store, polylines, select);
  }
  resetPolylines(polylines: readonly Polyline[]): void { this.document.resetPolylines(polylines); }
  newPolylineId(): number { return this.document.newPolylineId(); }
  selectPolylines(ids: readonly number[]): void { this.document.selectPolylines(ids); }
  setPolylineDisplay(ids: readonly number[], patch: Partial<PolylineDisplay>): void {
    this.document.setPolylineDisplay(ids, patch);
  }
  pick(side: keyof CollisionPair, mesh: MeshHandle | null): void { this.document.pick(side, mesh); }
  setGroupMember(mesh: MeshHandle, on: boolean): void { this.document.setGroupMember(mesh, on); }
  setGroupPairs(pairs: GroupSetup["pairs"]): void { this.document.setGroupPairs(pairs); }
  setGroup(group: GroupSetup): void { this.document.setGroup(group); }
  setSurfaceField(patch: Partial<SurfaceFieldState>): void { this.document.setSurfaceField(patch); }
  setSurfaceFieldValues(values: SurfaceFieldOverlayData | null): void { this.document.setSurfaceFieldValues(values); }

  // ── EditorWorkspace delegation ──
  setActiveTab(activeTab: WorkbenchTab): void { this.workspace.setActiveTab(activeTab); }
  setActiveEditor(activeEditor: string): void { this.workspace.setActiveEditor(activeEditor); }
  setActiveTool(activeTool: ActiveToolId | null): void {
    const needReveal = activeTool !== null && !this.view.getSnapshot().rightVisible;
    if (this.workspace.getSnapshot().activeTool !== activeTool || needReveal) {
      this.#batch(() => {
        this.workspace.setActiveTool(activeTool);
        if (needReveal) this.view.setRightVisible(true);
      });
    }
  }
  toggleActiveTool(tool: ActiveToolId): void {
    const open = this.workspace.getSnapshot().activeTool === tool && this.view.getSnapshot().rightVisible;
    this.setActiveTool(open ? null : tool);
  }
  showToast(message: string, kind: "info" | "success" | "warn" = "info"): void { this.workspace.showToast(message, kind); }
  clearToast(id?: number): void { this.workspace.clearToast(id); }
  setCommandPaletteOpen(open: boolean): void { this.workspace.setCommandPaletteOpen(open); }
  setJob(job: Job): void { this.workspace.setJob(job); }
  dropJob(id: number): void { this.workspace.dropJob(id); }
  pushHistoryStep(label: string, detail?: string): void { this.workspace.pushHistoryStep(label, detail); }
  moveHistoryCursor(delta: number): void { this.workspace.moveHistoryCursor(delta); }
  resetHistoryStack(): void { this.workspace.resetHistoryStack(); }
  setPendingHistoryLabel(label: string, detail?: string): void { this.workspace.setPendingHistoryLabel(label, detail); }
  consumePendingHistoryLabel(): { label: string; detail?: string } | null {
    return this.workspace.consumePendingHistoryLabel();
  }
  setHistoryOpen(open: boolean): void { this.workspace.setHistoryOpen(open); }

  // ── EditorView delegation ──
  setEdgeSoftness(width: number): void { this.view.setEdgeSoftness(width); }
  setWireframe(on: boolean): void { this.view.setWireframe(on); }
  setShadingMode(mode: DiagnosticShadingMode): void { this.view.setShadingMode(mode); }
  setCreaseAngleDeg(deg: number): void { this.view.setCreaseAngleDeg(deg); }
  setGizmoMode(mode: GizmoMode): void { this.view.setGizmoMode(mode); }
  requestFocus(
    mesh: MeshHandle | null,
    dir?: readonly [number, number, number],
    box?: { center: readonly [number, number, number]; radius: number },
  ): void { this.view.requestFocus(mesh, dir, box); }
  requestResetView(): void { this.view.requestResetView(); }
  setCameraProjection(proj: CameraProjection): void { this.view.setCameraProjection(proj); }
  toggleCameraProjection(): CameraProjection { return this.view.toggleCameraProjection(); }
  requestCameraPreset(preset: CameraPreset): void { this.view.requestCameraPreset(preset); }
  requestCameraDirection(dir: readonly [number, number, number], up: readonly [number, number, number]): void {
    this.view.requestCameraDirection(dir, up);
  }
  requestCameraStep(step: CameraStep): void { this.view.requestCameraStep(step); }
  setScaleIndicator(s: ScaleIndicator): void { this.view.setScaleIndicator(s); }
  setShowAxisBasis(on: boolean): void { this.view.setShowAxisBasis(on); }
  setDecimateOnLoad(on: boolean): void { this.view.setDecimateOnLoad(on); }
  setTheme(theme: ShowcaseTheme): void { this.view.setTheme(theme); }
  setLeftVisible(on: boolean): void { this.view.setLeftVisible(on); }
  setRightVisible(on: boolean): void { this.view.setRightVisible(on); }
  setLeftWidth(w: number): void { this.view.setLeftWidth(w); }
  setRightWidth(w: number): void { this.view.setRightWidth(w); }
  setHeatmapParams(p: HeatmapParams | null): void { this.view.setHeatmapParams(p); }
  setHeatmapFast(fast: boolean): void { this.view.setHeatmapFast(fast); }
  setUnits(u: LengthUnit): void { this.view.setUnits(u); }
  setProjectUnits(u: LengthUnit | undefined): void { this.view.setProjectUnits(u); }
  setImportScale(s: ImportScale): void { this.view.setImportScale(s); }
  setSimpleMode(on: boolean): void { this.view.setSimpleMode(on); }
  toggleSimpleMode(): void { this.view.toggleSimpleMode(); }
  setBuildPlate(patch: Partial<BuildPlate>): void { this.view.setBuildPlate(patch); }
  resetDisplaySettings(): void {
    const defaults = defaultSettings();
    this.#batch(() => {
      this.view.applyDisplaySettings(defaults);
      this.tools.applyDisplaySettings(defaults);
    });
  }

  // ── EditorTools delegation ──
  setCollisionMode(mode: CollisionMode): void { this.tools.setCollisionMode(mode); }
  setBrushPick(pick: BrushPick | null): void { this.tools.setBrushPick(pick); }
  setSculpt(sculpt: SculptBrush | null): void { this.tools.setSculpt(sculpt); }
  setSculptMask(mask: SculptMask | null): void { this.tools.setSculptMask(mask); }
  setSculptMaskShown(on: boolean): void { this.tools.setSculptMaskShown(on); }
  setMaskPaint(on: boolean): void { this.tools.setMaskPaint(on); }
  setMaskRadius(r: number): void { this.tools.setMaskRadius(r); }
  setSculptMaskNotice(n: string | null): void { this.tools.setSculptMaskNotice(n); }
  setSculptRemesh(on: boolean): void { this.tools.setSculptRemesh(on); }
  setSculptLiveRemesh(on: boolean): void { this.tools.setSculptLiveRemesh(on); }
  setSculptDyntopo(on: boolean): void { this.tools.setSculptDyntopo(on); }
  setSculptDyntopoMode(m: DyntopoMode): void { this.tools.setSculptDyntopoMode(m); }
  setSculptDyntopoDetail(d: number): void { this.tools.setSculptDyntopoDetail(d); }
  setSculptMethods(p: Partial<SculptMethods>): void { this.tools.setSculptMethods(p); }
  setSculptGrabPoisson(p: number): void { this.tools.setSculptGrabPoisson(p); }
  setSculptFilter(p: Partial<SculptFilterSettings>): void { this.tools.setSculptFilter(p); }
  setSculptSymmetry(p: Partial<SculptSymmetrySettings>): void { this.tools.setSculptSymmetry(p); }
  setSculptPinToActive(on: boolean): void { this.tools.setSculptPinToActive(on); }
  setVolumeMpr(mpr: VolumeMpr | null): void { this.tools.setVolumeMpr(mpr); }
  setPlaneCutPreview(p: PlaneCutPreview | null): void { this.tools.setPlaneCutPreview(p); }
  patchSegmentCut(p: Partial<SegmentCutState>): void { this.tools.patchSegmentCut(p); }
  resetSegmentCut(): void { this.tools.resetSegmentCut(); }
  setActiveColorbar(l: ActiveColorbarLegend | null): void { this.tools.setActiveColorbar(l); }
  setHealerOverlay(k: HealerOverlayKind, on: boolean): void { this.tools.setHealerOverlay(k, on); }
  focusDefect(mesh: MeshHandle, center: Vec3, radius: number): void { this.tools.focusDefect(mesh, center, radius); }
  setRepairOverlay(k: RepairOverlayKind, on: boolean): void { this.tools.setRepairOverlay(k, on); }
  setRepairAnalysis(a: RepairAnalysis | null): void { this.tools.setRepairAnalysis(a); }
  setInspectTool(t: InspectTool | null): void { this.tools.setInspectTool(t); }
  setRuler(r: { a: Vec3; b: Vec3 | null } | null): void { this.tools.setRuler(r); }
  setInspectQuery(q: InspectQuery | null): void { this.tools.setInspectQuery(q); }
  setInspectSection(s: InspectSection | null): void { this.tools.setInspectSection(s); }
  setClipBox(b: { min: Vec3; max: Vec3 } | null): void { this.tools.setClipBox(b); }
  updateWave6(p: Partial<Wave6State> | ((prev: Wave6State) => Wave6State)): void { this.tools.updateWave6(p); }
  disarmWave6Tools(): void { this.tools.disarmWave6Tools(); }
}

/** A slice of the app state; the component re-renders when it changes (`Object.is`). */
export function useApp<T>(app: AppState, select: (s: AppSnapshot) => T): T {
  const getSlice = () => select(app.getSnapshot());
  return useSyncExternalStore(app.subscribe, getSlice, getSlice);
}
