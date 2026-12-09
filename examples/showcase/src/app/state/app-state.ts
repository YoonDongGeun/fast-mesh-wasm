// Headless AppState facade composing 4 independent external stores:
// - `scene` (`SceneState`): items, mesh groups, multi-selection, check ticks, polylines
// - `view` (`ViewState`): theme, sidebars, wireframe/shading, gizmo, camera, units, build plate
// - `workspace` (`WorkspaceState`): activeEditor/tab/tool, toasts, command palette, jobs, history UI
// - `tools` (`ToolState`): collision, sculpt, mask, volumeMpr, repair, inspect, cut, wave6, align, etc.
//
// Subscribers to a single sub-store (`useSceneState`, `useViewState`, `useWorkspaceState`,
// `useToolState`) are only notified when that specific domain changes. `useApp(app, selector)`
// continues to expose the unified `AppSnapshot` facade for full compatibility.
import type { DyntopoMode, MeshHandle } from "fast-mesh-wasm";
import type { PermanentStep, SceneStore } from "fast-mesh-wasm/store";
import { useSyncExternalStore } from "react";
import { getToolClosePatch } from "../../editor-core/tool-manager";
import type { BuildPlate } from "../../features/build-plate/ux/plate";
import type { ObjectInfoState } from "../../features/inspect/ux/object-info-state";
import type { SurfacePathToolState } from "../../features/inspect/ux/surface-paths";
import type { Polyline, PolylineDisplay } from "../../features/polylines/ux/polyline";
import type { SculptBrush, SculptMask } from "../../features/sculpt/ux/sculpt";
import type { AlignToolState } from "../../features/transform/ux/align-state";
import type { PlacementToolState } from "../../features/transform/ux/placement-picks";
import type { LoadedMesh } from "../../io/protocol";
import type { Vec3 } from "../../io/mesh-data";
import { meshOrigin } from "../../shared/ux/mesh-center";
import {
  defaultSettings,
  type ScaleIndicator,
  type SculptFilterSettings,
  type SculptMethods,
  type SculptSymmetrySettings,
  type ShowcaseSettings,
  type ShowcaseTheme,
} from "../../shared/ux/settings";
import { type ImportScale, type LengthUnit, NO_IMPORT_SCALE } from "../../shared/ux/units";
import { describePermanent } from "../ux/history-notice";
import {
  computeBoundingRadius,
  createParkedItem,
  detachItemFromCollisionAndGroup,
  dropItemFromMeta,
  ITEM_PALETTE,
  type ParkedItem,
  registerItemInMeta,
  relistParkedItem,
  updateGroupMemberInMeta,
} from "./scene-meta-slice";
import { SceneState, type SceneStateSnapshot, useSceneState } from "./scene-state";
import { ToolState, type ToolStateSnapshot, useToolState } from "./tool-state";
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
  WorkbenchTab,
} from "./types";
import { ViewState, type ViewStateSnapshot, useViewState } from "./view-state";
import type { Wave6State } from "./wave6-state";
import { WorkspaceState, type WorkspaceStateSnapshot, useWorkspaceState } from "./workspace-state";

export * from "./types";
export {
  SceneState,
  ToolState,
  useSceneState,
  useToolState,
  useViewState,
  useWorkspaceState,
  ViewState,
  WorkspaceState,
};
export type { SceneStateSnapshot, ToolStateSnapshot, ViewStateSnapshot, WorkspaceStateSnapshot };

export class AppState {
  readonly scene: SceneState;
  readonly view: ViewState;
  readonly workspace: WorkspaceState;
  readonly tools: ToolState;

  #snap: AppSnapshot;
  #batchDepth = 0;
  #batchDirty = false;
  /** The pair defaults to the first two meshes added, until it is picked by hand. */
  #autoPick = true;
  /** The group defaults to the first three meshes added (the demo set), until it is ticked by hand. */
  #autoGroup = true;
  readonly #listeners = new Set<() => void>();
  /** Meshes out of the list that undo or redo can bring back (see {@link AppState.follow}). */
  readonly #parked = new Map<MeshHandle, ParkedItem>();
  #nextItem = 0;
  #nextColor = 0;

  /** Starts with the stored display settings (`main.tsx` passes them; tests take the defaults). */
  constructor(initial: ShowcaseSettings = defaultSettings()) {
    this.scene = new SceneState();
    this.view = new ViewState(initial);
    this.workspace = new WorkspaceState();
    this.tools = new ToolState(initial);
    this.#snap = this.#compose();

    const onSubStoreChange = () => {
      if (this.#batchDepth > 0) {
        this.#batchDirty = true;
        return;
      }
      this.#flush();
    };
    this.scene.subscribe(onSubStoreChange);
    this.view.subscribe(onSubStoreChange);
    this.workspace.subscribe(onSubStoreChange);
    this.tools.subscribe(onSubStoreChange);
  }

  #compose(): AppSnapshot {
    return {
      ...this.scene.getSnapshot(),
      ...this.view.getSnapshot(),
      ...this.workspace.getSnapshot(),
      ...this.tools.getSnapshot(),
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

  // ── SceneStore synchronization & item lifecycle ──

  follow(store: SceneStore): () => void {
    this.syncMeshes(store);
    const stop = [
      store.subscribe(() => this.syncMeshes(store)),
      store.onPermanent((step) => this.#notePermanent(store, step)),
    ];
    return () => stop.forEach((f) => f());
  }

  #notePermanent(store: SceneStore, step: PermanentStep): void {
    const nameOf = (mesh: MeshHandle) =>
      (this.scene.getSnapshot().items.find((i) => i.mesh === mesh) ?? this.#parked.get(mesh)?.item)?.name;
    this.workspace.setHistoryNotice(describePermanent(step, nameOf, store.historyBudget));
  }

  setHistoryNotice(text: string | null): void {
    this.workspace.setHistoryNotice(text);
  }

  syncMeshes(store: SceneStore): void {
    const { meshes } = store.getSnapshot();
    for (const item of this.scene.getSnapshot().items) {
      if (meshes.has(item.mesh) || !this.scene.getSnapshot().items.includes(item)) {
        continue;
      }
      const primary = this.scene.getSnapshot().multi[0] === item.mesh;
      const detached = this.#detach(store, item);
      if (this.scene.getSnapshot().items.includes(item)) {
        this.#leave(store, item, detached, primary);
      }
    }
    let select: MeshHandle | undefined;
    for (const [mesh, parked] of [...this.#parked].reverse()) {
      if (meshes.has(mesh)) {
        this.#relist(parked);
        select = parked.primary ? mesh : select;
      } else if (!store.isRestorable(mesh)) {
        this.#parked.delete(mesh);
      }
    }
    if (select !== undefined && store.getSnapshot().selection === null) {
      this.scene.setMulti([select]);
      store.select(select);
    }
  }

  parkedVolumes(): string[] {
    return [...this.#parked.values()].flatMap(({ item }) => item.volumeId ?? []);
  }

  addMesh(store: SceneStore, loaded: LoadedMesh, options: { undoable?: boolean } = {}): Item {
    const triangles = loaded.indices.length / 3;
    const mesh = store.addMesh(loaded.positions, loaded.indices, {
      ...(options.undoable === true ? { undoable: true } : {}),
      origin: loaded.center,
      ...(loaded.colors ? { colors: loaded.colors } : {}),
      ...(loaded.uvs ? { uvs: loaded.uvs } : {}),
    });
    return this.#registerItem(mesh, {
      name: loaded.name,
      triangles,
      center: loaded.center,
      radius: loaded.radius,
      volumeId: loaded.volumeId,
      preset: loaded.preset,
      importScale: loaded.importScale ?? NO_IMPORT_SCALE,
    });
  }

  adoptSceneMesh(store: SceneStore, mesh: MeshHandle, name: string): Item {
    const existing = this.scene.getSnapshot().items.find((it) => it.mesh === mesh);
    if (existing !== undefined) {
      return existing;
    }
    store.adoptMesh(mesh);
    const views = store.scene.views(mesh);
    const triangles = views.indices().length / 3;
    const radius = computeBoundingRadius(views.positions());
    return this.#registerItem(mesh, {
      name,
      triangles,
      center: meshOrigin(store.scene, mesh),
      radius,
      volumeId: null,
      preset: null,
      importScale: NO_IMPORT_SCALE,
    });
  }

  listMesh(mesh: MeshHandle, meta: Pick<Item, "name" | "triangles" | "center" | "radius">): Item {
    return this.#registerItem(mesh, { ...meta, volumeId: null, preset: null, importScale: NO_IMPORT_SCALE });
  }

  #registerItem(
    mesh: MeshHandle,
    meta: Pick<Item, "name" | "triangles" | "center" | "radius" | "volumeId" | "preset" | "importScale">,
  ): Item {
    const color = ITEM_PALETTE[this.#nextColor++ % ITEM_PALETTE.length];
    const snap = this.#compose();
    const res = registerItemInMeta(snap, {
      id: this.#nextItem++,
      mesh,
      color,
      meta,
      autoPick: this.#autoPick,
      autoGroup: this.#autoGroup,
    });
    this.#autoPick = res.autoPick;
    this.#batch(() => {
      if (res.patch.items !== undefined) {
        this.scene.applyPatch({ items: res.patch.items });
      }
      const toolPatch: Partial<{ -readonly [K in keyof ToolStateSnapshot]: ToolStateSnapshot[K] }> = {};
      if (res.patch.collision !== undefined) {
        toolPatch.collision = res.patch.collision;
      }
      if (res.patch.group !== undefined) {
        toolPatch.group = res.patch.group;
      }
      if (Object.keys(toolPatch).length > 0) {
        this.tools.applyPatch(toolPatch);
      }
    });
    return res.item;
  }

  removeMesh(store: SceneStore, item: Item, options: { undoable?: boolean } = {}): void {
    const target = this.scene.getSnapshot().items.find((i) => i.mesh === item.mesh) ?? item;
    const primary = store.getSnapshot().selection === target.mesh;
    const detached = this.#detach(store, target);
    store.removeMesh(target.mesh, { undoable: options.undoable ?? true });
    if (this.scene.getSnapshot().items.includes(target)) {
      this.#leave(store, target, detached, primary);
    }
  }

  #leave(
    store: SceneStore,
    item: Item,
    detached: { collision: CollisionPair; group: GroupSetup },
    primary: boolean,
  ): void {
    const snap = this.#compose();
    if (store.isRestorable?.(item.mesh) === true) {
      this.#parked.set(item.mesh, createParkedItem(snap, item, primary));
    }
    const metaPatch = dropItemFromMeta(snap, item, detached);
    this.#batch(() => {
      this.scene.applyPatch({
        items: metaPatch.items,
        checks: metaPatch.checks,
        meshGroups: metaPatch.meshGroups,
        multi: metaPatch.multi,
      });
      this.tools.applyPatch({
        collision: metaPatch.collision,
        group: metaPatch.group,
      });
      this.tools.dropItem(item);
    });
  }

  #relist(parked: ParkedItem): void {
    this.#parked.delete(parked.item.mesh);
    const snap = this.#compose();
    const patch = relistParkedItem(snap, parked);
    this.#batch(() => {
      this.scene.applyPatch({
        items: patch.items,
        meshGroups: patch.meshGroups,
      });
      this.tools.applyPatch({
        collision: patch.collision,
        group: patch.group,
      });
    });
  }

  #detach(store: SceneStore, item: Item): { collision: CollisionPair; group: GroupSetup } {
    const meshes = store.getSnapshot().meshes;
    const { collision, group, clearColoringOn } = detachItemFromCollisionAndGroup(
      this.#compose(),
      item.mesh,
      (handle) => meshes.has(handle),
    );
    if (clearColoringOn !== null) {
      store.setDisplay(clearColoringOn, { coloring: null });
    }
    return { collision, group };
  }

  // ── SceneState delegation ──

  setItemColor(mesh: MeshHandle, color: number): void {
    this.scene.setItemColor(mesh, color);
  }
  setMeshLocked(mesh: MeshHandle, locked: boolean): void {
    this.scene.setMeshLocked(mesh, locked);
  }
  setMeshShadingOverride(mesh: MeshHandle, shadingOverride: DiagnosticShadingMode | null): void {
    this.scene.setMeshShadingOverride(mesh, shadingOverride);
  }
  renameMesh(mesh: MeshHandle, name: string): void {
    this.scene.renameMesh(mesh, name);
  }
  toggleCheck(mesh: MeshHandle, on: boolean): void {
    this.scene.toggleCheck(mesh, on);
  }
  createGroup(name: string): void {
    this.scene.createGroup(name);
  }
  createAnalyzeGroup(members: readonly MeshHandle[], name?: string): number | null {
    return this.scene.createAnalyzeGroup(members, name);
  }
  addMembersToGroup(id: number, members: readonly MeshHandle[]): void {
    this.scene.addMembersToGroup(id, members);
  }
  renameGroup(id: number, name: string): void {
    this.scene.renameGroup(id, name);
  }
  removeGroup(id: number): void {
    this.scene.removeGroup(id);
  }
  setGroupColored(id: number, on: boolean): void {
    this.scene.setGroupColored(id, on);
  }
  setMulti(multi: readonly MeshHandle[]): void {
    this.scene.setMulti(multi);
  }
  editPolylines(store: SceneStore, polylines: readonly Polyline[], select?: readonly number[]): void {
    this.scene.editPolylines(store, polylines, select);
  }
  resetPolylines(polylines: readonly Polyline[]): void {
    this.scene.resetPolylines(polylines);
  }
  newPolylineId(): number {
    return this.scene.newPolylineId();
  }
  selectPolylines(ids: readonly number[]): void {
    this.scene.selectPolylines(ids);
  }
  setPolylineDisplay(ids: readonly number[], patch: Partial<PolylineDisplay>): void {
    this.scene.setPolylineDisplay(ids, patch);
  }

  // ── WorkspaceState delegation ──

  setActiveTab(activeTab: WorkbenchTab): void {
    this.workspace.setActiveTab(activeTab);
  }
  setActiveEditor(activeEditor: string): void {
    this.workspace.setActiveEditor(activeEditor);
  }
  setActiveTool(activeTool: ActiveToolId | null): void {
    const needReveal = activeTool !== null && !this.view.getSnapshot().rightVisible;
    if (this.workspace.getSnapshot().activeTool !== activeTool || needReveal) {
      const closePatch = getToolClosePatch(this.#compose(), activeTool);
      this.#batch(() => {
        this.workspace.setActiveTool(activeTool);
        if (needReveal) {
          this.view.setRightVisible(true);
        }
        if (Object.keys(closePatch).length > 0) {
          this.tools.applyPatch(closePatch as Partial<ToolStateSnapshot>);
        }
      });
    }
  }
  toggleActiveTool(tool: ActiveToolId): void {
    if (this.workspace.getSnapshot().activeTool === tool && this.view.getSnapshot().rightVisible) {
      this.setActiveTool(null);
    } else {
      this.setActiveTool(tool);
    }
  }
  showToast(message: string, kind: "info" | "success" | "warn" = "info"): void {
    this.workspace.showToast(message, kind);
  }
  clearToast(id?: number): void {
    this.workspace.clearToast(id);
  }
  setCommandPaletteOpen(commandPaletteOpen: boolean): void {
    this.workspace.setCommandPaletteOpen(commandPaletteOpen);
  }
  setJob(job: Job): void {
    this.workspace.setJob(job);
  }
  dropJob(id: number): void {
    this.workspace.dropJob(id);
  }
  pushHistoryStep(label: string, detail?: string): void {
    this.workspace.pushHistoryStep(label, detail);
  }
  moveHistoryCursor(delta: number): void {
    this.workspace.moveHistoryCursor(delta);
  }
  resetHistoryStack(): void {
    this.workspace.resetHistoryStack();
  }
  setPendingHistoryLabel(label: string, detail?: string): void {
    this.workspace.setPendingHistoryLabel(label, detail);
  }
  consumePendingHistoryLabel(): { label: string; detail?: string } | null {
    return this.workspace.consumePendingHistoryLabel();
  }
  setHistoryOpen(historyOpen: boolean): void {
    this.workspace.setHistoryOpen(historyOpen);
  }

  // ── ViewState delegation ──

  setEdgeSoftness(width: number): void {
    this.view.setEdgeSoftness(width);
  }
  setWireframe(on: boolean): void {
    this.view.setWireframe(on);
  }
  setShadingMode(shadingMode: DiagnosticShadingMode): void {
    this.view.setShadingMode(shadingMode);
  }
  setCreaseAngleDeg(deg: number): void {
    this.view.setCreaseAngleDeg(deg);
  }
  setGizmoMode(gizmoMode: GizmoMode): void {
    this.view.setGizmoMode(gizmoMode);
  }
  requestFocus(
    mesh: MeshHandle | null,
    dir?: readonly [number, number, number],
    box?: { center: readonly [number, number, number]; radius: number },
  ): void {
    this.view.requestFocus(mesh, dir, box);
  }
  requestResetView(): void {
    this.view.requestResetView();
  }
  setCameraProjection(cameraProjection: CameraProjection): void {
    this.view.setCameraProjection(cameraProjection);
  }
  toggleCameraProjection(): CameraProjection {
    return this.view.toggleCameraProjection();
  }
  requestCameraPreset(preset: CameraPreset): void {
    this.view.requestCameraPreset(preset);
  }
  requestCameraDirection(dir: readonly [number, number, number], up: readonly [number, number, number]): void {
    this.view.requestCameraDirection(dir, up);
  }
  requestCameraStep(step: CameraStep): void {
    this.view.requestCameraStep(step);
  }
  setScaleIndicator(scaleIndicator: ScaleIndicator): void {
    this.view.setScaleIndicator(scaleIndicator);
  }
  setShowAxisBasis(showAxisBasis: boolean): void {
    this.view.setShowAxisBasis(showAxisBasis);
  }
  setDecimateOnLoad(on: boolean): void {
    this.view.setDecimateOnLoad(on);
  }
  setTheme(theme: ShowcaseTheme): void {
    this.view.setTheme(theme);
  }
  setLeftVisible(visible: boolean): void {
    this.view.setLeftVisible(visible);
  }
  setRightVisible(visible: boolean): void {
    this.view.setRightVisible(visible);
  }
  setLeftWidth(width: number): void {
    this.view.setLeftWidth(width);
  }
  setRightWidth(width: number): void {
    this.view.setRightWidth(width);
  }
  setHeatmapParams(params: HeatmapParams | null): void {
    this.view.setHeatmapParams(params);
  }
  setHeatmapFast(fast: boolean): void {
    this.view.setHeatmapFast(fast);
  }
  setUnits(units: LengthUnit): void {
    this.view.setUnits(units);
  }
  setProjectUnits(units: LengthUnit | undefined): void {
    this.view.setProjectUnits(units);
  }
  setImportScale(importScale: ImportScale): void {
    this.view.setImportScale(importScale);
  }
  setSimpleMode(simpleMode: boolean): void {
    this.view.setSimpleMode(simpleMode);
  }
  toggleSimpleMode(): void {
    this.view.toggleSimpleMode();
  }
  setBuildPlate(patch: Partial<BuildPlate>): void {
    this.view.setBuildPlate(patch);
  }
  resetDisplaySettings(): void {
    const defaults = defaultSettings();
    this.#batch(() => {
      this.view.applyDisplaySettings(defaults);
      this.tools.applyDisplaySettings(defaults);
    });
  }

  // ── ToolState delegation ──

  pick(side: keyof CollisionPair, mesh: MeshHandle | null): void {
    this.#autoPick = false;
    this.tools.applyPatch({ collision: { ...this.tools.getSnapshot().collision, [side]: mesh } });
  }
  setCollisionMode(mode: CollisionMode): void {
    this.tools.setCollisionMode(mode);
  }
  setGroupMember(mesh: MeshHandle, on: boolean): void {
    this.#autoGroup = false;
    this.tools.applyPatch({
      group: updateGroupMemberInMeta(this.scene.getSnapshot().items, this.tools.getSnapshot().group, mesh, on),
    });
  }
  setGroupPairs(pairs: GroupSetup["pairs"]): void {
    this.tools.applyPatch({ group: { ...this.tools.getSnapshot().group, pairs } });
  }
  setGroup(group: GroupSetup): void {
    this.#autoGroup = false;
    this.tools.applyPatch({ group });
  }
  setBrushPick(pick: BrushPick | null): void {
    this.tools.setBrushPick(pick);
  }
  setSculpt(sculpt: SculptBrush | null): void {
    this.tools.setSculpt(sculpt);
  }
  setSculptMask(mask: SculptMask | null): void {
    this.tools.setSculptMask(mask);
  }
  setSculptMaskShown(on: boolean): void {
    this.tools.setSculptMaskShown(on);
  }
  setMaskPaint(on: boolean): void {
    this.tools.setMaskPaint(on);
  }
  setMaskRadius(radius: number): void {
    this.tools.setMaskRadius(radius);
  }
  setSculptMaskNotice(notice: string | null): void {
    this.tools.setSculptMaskNotice(notice);
  }
  setSculptRemesh(on: boolean): void {
    this.tools.setSculptRemesh(on);
  }
  setSculptLiveRemesh(on: boolean): void {
    this.tools.setSculptLiveRemesh(on);
  }
  setSculptDyntopo(on: boolean): void {
    this.tools.setSculptDyntopo(on);
  }
  setSculptDyntopoMode(mode: DyntopoMode): void {
    this.tools.setSculptDyntopoMode(mode);
  }
  setSculptDyntopoDetail(detail: number): void {
    this.tools.setSculptDyntopoDetail(detail);
  }
  setSculptMethods(patch: Partial<SculptMethods>): void {
    this.tools.setSculptMethods(patch);
  }
  setSculptGrabPoisson(poisson: number): void {
    this.tools.setSculptGrabPoisson(poisson);
  }
  setSculptFilter(patch: Partial<SculptFilterSettings>): void {
    this.tools.setSculptFilter(patch);
  }
  setSculptSymmetry(patch: Partial<SculptSymmetrySettings>): void {
    this.tools.setSculptSymmetry(patch);
  }
  setSculptPinToActive(sculptPinToActive: boolean): void {
    this.tools.setSculptPinToActive(sculptPinToActive);
  }
  setVolumeMpr(mpr: VolumeMpr | null): void {
    this.tools.setVolumeMpr(mpr);
  }
  setPlaneCutPreview(planeCutPreview: PlaneCutPreview | null): void {
    this.tools.setPlaneCutPreview(planeCutPreview);
  }
  patchSegmentCut(patch: Partial<SegmentCutState>): void {
    this.tools.patchSegmentCut(patch);
  }
  resetSegmentCut(): void {
    this.tools.resetSegmentCut();
  }
  setActiveColorbar(activeColorbar: ActiveColorbarLegend | null): void {
    this.tools.setActiveColorbar(activeColorbar);
  }
  setHealerOverlay(kind: HealerOverlayKind, on: boolean): void {
    this.tools.setHealerOverlay(kind, on);
  }
  focusDefect(mesh: MeshHandle, center: Vec3, radius: number): void {
    this.tools.focusDefect(mesh, center, radius);
  }
  setPlacementTool(patch: Partial<PlacementToolState>): void {
    this.tools.setPlacementTool(patch);
  }
  setAlignTool(patch: Partial<AlignToolState>): void {
    this.tools.setAlignTool(patch);
  }
  setObjectInfo(patch: Partial<ObjectInfoState>): void {
    this.tools.setObjectInfo(patch);
  }
  setSurfacePath(patch: Partial<SurfacePathToolState>): void {
    this.tools.setSurfacePath(patch);
  }
  setRepairOverlay(kind: RepairOverlayKind, on: boolean): void {
    this.tools.setRepairOverlay(kind, on);
  }
  setRepairAnalysis(analysis: RepairAnalysis | null): void {
    this.tools.setRepairAnalysis(analysis);
  }
  setInspectTool(tool: InspectTool | null): void {
    this.tools.setInspectTool(tool);
  }
  setRuler(ruler: { a: Vec3; b: Vec3 | null } | null): void {
    this.tools.setRuler(ruler);
  }
  setInspectQuery(query: InspectQuery | null): void {
    this.tools.setInspectQuery(query);
  }
  setInspectSection(section: InspectSection | null): void {
    this.tools.setInspectSection(section);
  }
  setClipBox(box: { min: Vec3; max: Vec3 } | null): void {
    this.tools.setClipBox(box);
  }
  setSurfaceField(patch: Partial<SurfaceFieldState>): void {
    this.tools.setSurfaceField(patch);
  }
  setSurfaceFieldValues(values: SurfaceFieldOverlayData | null): void {
    this.tools.setSurfaceFieldValues(values);
  }
  updateWave6(patch: Partial<Wave6State> | ((prev: Wave6State) => Wave6State)): void {
    this.tools.updateWave6(patch);
  }
  disarmWave6Tools(): void {
    this.tools.disarmWave6Tools();
  }
}

/** A slice of the app state; the component re-renders when it changes (`Object.is`). */
export function useApp<T>(app: AppState, select: (s: AppSnapshot) => T): T {
  const getSlice = () => select(app.getSnapshot());
  return useSyncExternalStore(app.subscribe, getSlice, getSlice);
}
