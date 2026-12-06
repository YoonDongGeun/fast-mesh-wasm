// Headless external store for Showcase state, composed from three domain slices:
//   - SceneMetaSlice (`scene-meta-slice.ts`): items, jobs, collision/groups, polylines, history
//   - ViewPrefsSlice (`view-prefs-slice.ts`): theme, layout, shading, camera, units, settings
//   - ToolStateSlice (`tool-state-slice.ts`): active editor/tab/tool, sculpt, inspect, overlays
// Zero Three.js imports: per-mesh materials live in `viewport/ux/scene-materials.ts` (#308).
import type { DyntopoMode, MeshHandle } from "fast-mesh-wasm";
import type { PermanentStep, SceneStore } from "fast-mesh-wasm/store";
import { useSyncExternalStore } from "react";
import type { BuildPlate } from "../../features/build-plate/ux/plate";
import type { ObjectInfoState } from "../../features/inspect/ux/object-info-state";
import type { SurfacePathToolState } from "../../features/inspect/ux/surface-paths";
import type { Polyline, PolylineDisplay } from "../../features/polylines/ux/polyline";
import { PolylineHistory } from "../../features/polylines/ux/polyline-history";
import type { SculptBrush, SculptMask } from "../../features/sculpt/ux/sculpt";
import type { AlignToolState } from "../../features/transform/ux/align-state";
import type { PlacementToolState } from "../../features/transform/ux/placement-picks";
import type { Vec3 } from "../../io/mesh-data";
import type { LoadedMesh } from "../../io/protocol";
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
  addMembersToGroup,
  computeBoundingRadius,
  createAnalyzeGroupInMeta,
  createGroupInMeta,
  createInitialSceneMetaSlice,
  createParkedItem,
  detachItemFromCollisionAndGroup,
  dropItemFromMeta,
  dropJobInMeta,
  ITEM_PALETTE,
  mapItem,
  moveHistoryCursorInMeta,
  type ParkedItem,
  pushHistoryStepInMeta,
  registerItemInMeta,
  relistParkedItem,
  removeGroup,
  renameGroup,
  setGroupColoredInMeta,
  setPolylineDisplayInMeta,
  setPolylinesInMeta,
  toggleCheckInMeta,
  updateGroupMemberInMeta,
  upsertJobInMeta,
} from "./scene-meta-slice";
import {
  clampSculptDyntopoDetail,
  clampSculptGrabPoisson,
  createInitialToolStateSlice,
  disarmWave6ToolsInState,
  dropItemFromToolState,
  mergeSculptFilter,
  nextFocusDefectRequest,
} from "./tool-state-slice";
import {
  type ActiveColorbarLegend,
  type ActiveToolId,
  type AppSnapshot,
  type BrushPick,
  type CameraPreset,
  type CameraProjection,
  type CameraStep,
  type CollisionMode,
  type CollisionPair,
  DEFAULT_SEGMENT_CUT,
  type DiagnosticShadingMode,
  type GroupSetup,
  type HealerOverlayKind,
  type HeatmapParams,
  type InspectQuery,
  type InspectSection,
  type InspectTool,
  type Item,
  type Job,
  type PlaneCutPreview,
  type RepairAnalysis,
  type RepairOverlayKind,
  type SegmentCutState,
  type SurfaceFieldOverlayData,
  type SurfaceFieldState,
  type VolumeMpr,
  type WorkbenchTab,
} from "./types";
import {
  applySettings,
  clampCreaseAngleDeg,
  clampSidebarWidth,
  createInitialViewPrefsSlice,
  nextCameraDirectionRequest,
  nextCameraPresetRequest,
  nextCameraStepRequest,
  wireframePatch,
} from "./view-prefs-slice";
import type { Wave6State } from "./wave6-state";

export * from "./types";

export class AppState {
  #snap: AppSnapshot;
  /** The pair defaults to the first two meshes added, until it is picked by hand. */
  #autoPick = true;
  /** The group defaults to the first three meshes added (the demo set), until it is ticked by hand. */
  #autoGroup = true;
  readonly #listeners = new Set<() => void>();
  /** Meshes out of the list that undo or redo can bring back (see {@link AppState.follow}). */
  readonly #parked = new Map<MeshHandle, ParkedItem>();
  /** The polyline list's place in the undo history. */
  readonly #polylineHistory = new PolylineHistory();
  #nextItem = 0;
  #nextColor = 0;
  #nextGroup = 1;
  #nextPolyline = 1;
  #nextHistoryStep = 1;
  #pendingHistoryLabel: { label: string; detail?: string } | null = null;

  /** Starts with the stored display settings (`main.tsx` passes them; tests take the defaults). */
  constructor(initial: ShowcaseSettings = defaultSettings()) {
    this.#snap = {
      ...createInitialSceneMetaSlice(initial),
      ...createInitialViewPrefsSlice(initial),
      ...createInitialToolStateSlice(initial),
    };
  }

  getSnapshot = (): AppSnapshot => this.#snap;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  #set(patch: Partial<AppSnapshot>): void {
    this.#snap = { ...this.#snap, ...patch };
    for (const l of this.#listeners) {
      l();
    }
  }

  // ── SceneMeta slice: store sync, items, collision, groups, polylines, history, jobs ──

  /**
   * Keeps the list in step with the store as undoable adds and removals are
   * undone and redone: a mesh that left the scene leaves the list, and one
   * that is back is listed again as the item it was (name, colour,
   * place, groups, and the selection when nothing else is selected). It also
   * notes the actions that cannot be undone. Returns the function that stops
   * it.
   */
  follow(store: SceneStore): () => void {
    this.syncMeshes(store);
    const stop = [
      store.subscribe(() => this.syncMeshes(store)),
      store.onPermanent((step) => this.#notePermanent(store, step)),
    ];
    return () => stop.forEach((f) => f());
  }

  /** Says that a step cannot be undone, or redone (#281). */
  #notePermanent(store: SceneStore, step: PermanentStep): void {
    // Still listed, or just off the list: told before the list follows.
    const nameOf = (mesh: MeshHandle) =>
      (this.#snap.items.find((i) => i.mesh === mesh) ?? this.#parked.get(mesh)?.item)?.name;
    this.#set({ historyNotice: { text: describePermanent(step, nameOf, store.historyBudget) } });
  }

  /** Sets the notice of an action that cannot be undone; `null` dismisses it (#281). */
  setHistoryNotice(text: string | null): void {
    this.#set({ historyNotice: text === null ? null : { text } });
  }

  /** {@link AppState.follow}, once. */
  syncMeshes(store: SceneStore): void {
    const { meshes } = store.getSnapshot();
    for (const item of this.#snap.items) {
      if (meshes.has(item.mesh) || !this.#snap.items.includes(item)) {
        continue;
      }
      // Releasing a colouring notifies the store's listeners, so this call
      // comes back here: the item may have left by then.
      const primary = this.#snap.multi[0] === item.mesh;
      const detached = this.#detach(store, item);
      if (this.#snap.items.includes(item)) {
        this.#leave(store, item, detached, primary);
      }
    }
    // The last to leave first, so that each finds its place.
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
      this.#set({ multi: [select] });
      store.select(select);
    }
  }

  /** The volumes of the meshes undo or redo can bring back. */
  parkedVolumes(): string[] {
    return [...this.#parked.values()].flatMap(({ item }) => item.volumeId ?? []);
  }

  /**
   * Adds a loaded mesh to the store (its arrays are transferred to a Worker
   * scene) and lists it. With `undoable` the add is an undo step, or part of
   * the open one.
   */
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

  /**
   * Registers an already-created `MeshHandle` (from scene ops such as face
   * extraction/splitting, point-cloud reconstruction, drain plugs, or placed
   * stamps) in `items`.
   */
  adoptSceneMesh(store: SceneStore, mesh: MeshHandle, name: string): Item {
    const existing = this.#snap.items.find((it) => it.mesh === mesh);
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

  /**
   * Lists a mesh its caller added to the store (or adds empty and fills
   * itself), with the size it has or will have: the triangle count, centre
   * (its origin) and half diagonal.
   */
  listMesh(mesh: MeshHandle, meta: Pick<Item, "name" | "triangles" | "center" | "radius">): Item {
    return this.#registerItem(mesh, { ...meta, volumeId: null, preset: null, importScale: NO_IMPORT_SCALE });
  }

  #registerItem(
    mesh: MeshHandle,
    meta: Pick<Item, "name" | "triangles" | "center" | "radius" | "volumeId" | "preset" | "importScale">,
  ): Item {
    const color = ITEM_PALETTE[this.#nextColor++ % ITEM_PALETTE.length];
    const res = registerItemInMeta(this.#snap, {
      id: this.#nextItem++,
      mesh,
      color,
      meta,
      autoPick: this.#autoPick,
      autoGroup: this.#autoGroup,
    });
    this.#autoPick = res.autoPick;
    this.#set(res.patch);
    return res.item;
  }

  /**
   * Removes a mesh from the store and the list, as an undo step or part of
   * the open one (for good with `undoable: false`).
   * Viewport materials subscribed via `getSceneMaterials(app)` are disposed automatically.
   */
  removeMesh(store: SceneStore, item: Item, options: { undoable?: boolean } = {}): void {
    const target = this.#snap.items.find((i) => i.mesh === item.mesh) ?? item;
    const primary = store.getSnapshot().selection === target.mesh;
    const detached = this.#detach(store, target);
    store.removeMesh(target.mesh, { undoable: options.undoable ?? true });
    // A followed store has had it leave the list already.
    if (this.#snap.items.includes(target)) {
      this.#leave(store, target, detached, primary);
    }
  }

  #leave(
    store: SceneStore,
    item: Item,
    detached: { collision: CollisionPair; group: GroupSetup },
    primary: boolean,
  ): void {
    if (store.isRestorable?.(item.mesh) === true) {
      this.#parked.set(item.mesh, createParkedItem(this.#snap, item, primary));
    }
    this.#set({
      ...dropItemFromMeta(this.#snap, item, detached),
      ...dropItemFromToolState(this.#snap, item),
    });
  }

  #relist(parked: ParkedItem): void {
    this.#parked.delete(parked.item.mesh);
    this.#set(relistParkedItem(this.#snap, parked));
  }

  #detach(store: SceneStore, item: Item): { collision: CollisionPair; group: GroupSetup } {
    const meshes = store.getSnapshot().meshes;
    const { collision, group, clearColoringOn } = detachItemFromCollisionAndGroup(
      this.#snap,
      item.mesh,
      (handle) => meshes.has(handle),
    );
    if (clearColoringOn !== null) {
      store.setDisplay(clearColoringOn, { coloring: null });
    }
    return { collision, group };
  }

  /** Updates a mesh's swatch/base colour immutably (`0xrrggbb`). */
  setItemColor(mesh: MeshHandle, color: number): void {
    const items = mapItem(this.#snap.items, mesh, (item) => (item.color === color ? null : { ...item, color }));
    if (items !== null) {
      this.#set({ items });
    }
  }

  /** Locks or unlocks a mesh against move/rotate/scale and sculpt/mask edits (#235). */
  setMeshLocked(mesh: MeshHandle, locked: boolean): void {
    const items = mapItem(this.#snap.items, mesh, (item) => (item.locked === locked ? null : { ...item, locked }));
    if (items !== null) {
      this.#set({ items });
    }
  }

  /** Sets or clears a per-mesh diagnostic shading override (#235). */
  setMeshShadingOverride(mesh: MeshHandle, shadingOverride: DiagnosticShadingMode | null): void {
    const items = mapItem(this.#snap.items, mesh, (item) =>
      item.shadingOverride === shadingOverride ? null : { ...item, shadingOverride },
    );
    if (items !== null) {
      this.#set({ items });
    }
  }

  /** Renames a mesh in the scene tree (display metadata, trimmed, non-empty). */
  renameMesh(mesh: MeshHandle, name: string): void {
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      return;
    }
    const items = mapItem(this.#snap.items, mesh, (item) => (item.name === trimmed ? null : { ...item, name: trimmed }));
    if (items !== null) {
      this.#set({ items });
    }
  }

  /** Picks the collision pair's `side` (by hand: no more defaults). */
  pick(side: keyof CollisionPair, mesh: MeshHandle | null): void {
    this.#autoPick = false;
    this.#set({ collision: { ...this.#snap.collision, [side]: mesh } });
  }

  /** Switches the collision panel between the pair and the contact group. */
  setCollisionMode(mode: CollisionMode): void {
    this.#set({ collisionMode: mode });
  }

  /** Ticks (`on`) or unticks a mesh as a group member (by hand: no more defaults), kept in list order. */
  setGroupMember(mesh: MeshHandle, on: boolean): void {
    this.#autoGroup = false;
    this.#set({ group: updateGroupMemberInMeta(this.#snap.items, this.#snap.group, mesh, on) });
  }

  /** Sets which group members are measured to each other: `"all"`, or the listed pairs. */
  setGroupPairs(pairs: GroupSetup["pairs"]): void {
    this.#set({ group: { ...this.#snap.group, pairs } });
  }

  /** Replaces the active collision group setup directly (disables auto-grouping). */
  setGroup(group: GroupSetup): void {
    this.#autoGroup = false;
    this.#set({ group });
  }

  /** Ticks (`on`) or unticks a mesh in the list, kept in list order. */
  toggleCheck(mesh: MeshHandle, on: boolean): void {
    this.#set({ checks: toggleCheckInMeta(this.#snap.checks, this.#snap.items, mesh, on) });
  }

  /** Groups the ticked meshes under `name` (blank for `Group <n>`). Needs at least one tick. */
  createGroup(name: string): void {
    const members = this.#snap.checks;
    if (members.length === 0) {
      return;
    }
    const id = this.#nextGroup++;
    this.#set({ meshGroups: createGroupInMeta(this.#snap.meshGroups, id, name, members) });
  }

  /**
   * Creates an occlusion/clearance Analyze Group from explicit `members` (deduplicated)
   * and immediately enables contact/clearance heatmap coloring (`colored: true`).
   */
  createAnalyzeGroup(members: readonly MeshHandle[], name?: string): number | null {
    const id = this.#nextGroup;
    const nextGroups = createAnalyzeGroupInMeta(this.#snap.items, this.#snap.meshGroups, id, members, name);
    if (nextGroups === null) {
      return null;
    }
    this.#nextGroup++;
    this.#set({ meshGroups: nextGroups });
    return id;
  }

  /** Appends additional members to an existing group. */
  addMembersToGroup(id: number, members: readonly MeshHandle[]): void {
    const nextGroups = addMembersToGroup(this.#snap.meshGroups, id, members);
    if (nextGroups !== this.#snap.meshGroups) {
      this.#set({ meshGroups: nextGroups });
    }
  }

  /** Renames an existing group. */
  renameGroup(id: number, name: string): void {
    const nextGroups = renameGroup(this.#snap.meshGroups, id, name);
    if (nextGroups !== this.#snap.meshGroups) {
      this.#set({ meshGroups: nextGroups });
    }
  }

  /** Removes the named group `id` (its meshes stay). */
  removeGroup(id: number): void {
    this.#set({ meshGroups: removeGroup(this.#snap.meshGroups, id) });
  }

  /** Colours (`on`) or uncolours the named group `id` by its contacts. */
  setGroupColored(id: number, on: boolean): void {
    this.#set({ meshGroups: setGroupColoredInMeta(this.#snap.meshGroups, id, on) });
  }

  /** Sets the shift-clicked meshes, primary first (see `selectMesh`). */
  setMulti(multi: readonly MeshHandle[]): void {
    this.#set({ multi });
  }

  /**
   * Replaces the polyline list as an undo step, or as part of the open one
   * (#268). `select` becomes the selection; without it, the selected ones
   * still listed stay selected.
   */
  editPolylines(store: SceneStore, polylines: readonly Polyline[], select?: readonly number[]): void {
    const before = this.#snap.polylines;
    this.#polylineHistory.record(store, before, polylines, (edit) => this.#setPolylines(edit(this.#snap.polylines)));
    this.#setPolylines(polylines, select);
  }

  /** Replaces the polyline list for good, as opening a project does (#268): no undo changes it back. */
  resetPolylines(polylines: readonly Polyline[]): void {
    this.#polylineHistory.reset();
    this.#setPolylines(polylines, []);
  }

  #setPolylines(polylines: readonly Polyline[], select: readonly number[] = this.#snap.polylineSelection): void {
    this.#set(setPolylinesInMeta(polylines, select));
  }

  /** An id for a new polyline, never used before (#268). */
  newPolylineId(): number {
    return this.#nextPolyline++;
  }

  /** Selects polylines by id (#268). */
  selectPolylines(ids: readonly number[]): void {
    this.#set({ polylineSelection: ids });
  }

  /** Renames, recolours, shows or hides polylines (#268; display state, not undoable). */
  setPolylineDisplay(ids: readonly number[], patch: Partial<PolylineDisplay>): void {
    this.#set({ polylines: setPolylineDisplayInMeta(this.#snap.polylines, ids, patch) });
  }

  /** Appends a labeled step to the history timeline, truncating any undone redo branch. */
  pushHistoryStep(label: string, detail?: string): void {
    this.#set({
      historyStack: pushHistoryStepInMeta(this.#snap.historyStack, this.#nextHistoryStep++, label, detail),
    });
  }

  /** Moves the history timeline cursor by `delta` (`-1` on undo, `+1` on redo). */
  moveHistoryCursor(delta: number): void {
    const next = moveHistoryCursorInMeta(this.#snap.historyStack, delta);
    if (next !== null) {
      this.#set({ historyStack: next });
    }
  }

  /** Clears the history timeline (e.g. when a new project resets scene history). */
  resetHistoryStack(): void {
    this.#pendingHistoryLabel = null;
    if (this.#snap.historyStack.steps.length > 0 || this.#snap.historyStack.cursor !== 0) {
      this.#set({ historyStack: { steps: [], cursor: 0 } });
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
    if (this.#snap.historyOpen !== historyOpen) {
      this.#set({ historyOpen });
    }
  }

  setJob(job: Job): void {
    this.#set({ jobs: upsertJobInMeta(this.#snap.jobs, job) });
  }

  dropJob(id: number): void {
    this.#set({ jobs: dropJobInMeta(this.#snap.jobs, id) });
  }

  // ── ViewPrefs slice: theme, sidebars, shading, camera, heatmap, units, settings ──

  /** Sets the heatmap's boundary softness (a display setting: not undoable). */
  setEdgeSoftness(width: number): void {
    this.#set({ edgeSoftness: width });
  }

  /** Draws every mesh wireframed or solid (a display setting: not undoable). */
  setWireframe(on: boolean): void {
    this.#set(wireframePatch(on, this.#snap.shadingMode));
  }

  /** Sets the viewport diagnostic shading mode (#232). */
  setShadingMode(shadingMode: DiagnosticShadingMode): void {
    this.#set({ shadingMode });
  }

  /** Sets the dihedral crease threshold (degrees) for Auto-Crease shading (#232). */
  setCreaseAngleDeg(deg: number): void {
    const clamped = clampCreaseAngleDeg(deg);
    if (clamped !== null) {
      this.#set({ creaseAngleDeg: clamped });
    }
  }

  /** Switches the viewport camera projection mode (#195). */
  setCameraProjection(cameraProjection: CameraProjection): void {
    if (this.#snap.cameraProjection !== cameraProjection) {
      this.#set({ cameraProjection });
    }
  }

  /** Toggles between Perspective and Orthographic projection (#195). */
  toggleCameraProjection(): CameraProjection {
    const next: CameraProjection = this.#snap.cameraProjection === "perspective" ? "orthographic" : "perspective";
    this.#set({ cameraProjection: next });
    return next;
  }

  /** Requests the viewport to frame the scene from a standard camera preset (#195). */
  requestCameraPreset(preset: CameraPreset): void {
    this.#set({ cameraPresetRequest: nextCameraPresetRequest(this.#snap.cameraPresetRequest, preset) });
  }

  /** Requests the viewport to orbit/snap along an arbitrary ViewCube direction (#232). */
  requestCameraDirection(dir: readonly [number, number, number], up: readonly [number, number, number]): void {
    this.#set({ cameraDirectionRequest: nextCameraDirectionRequest(this.#snap.cameraDirectionRequest, dir, up) });
  }

  /** Requests a navigation cube arrow step: an orbit or a roll of the view (#255). */
  requestCameraStep(step: CameraStep): void {
    this.#set({ cameraStepRequest: nextCameraStepRequest(this.#snap.cameraStepRequest, step) });
  }

  /** Sets the viewport's scale indicator (#255; a display setting: persisted, not undoable). */
  setScaleIndicator(scaleIndicator: ScaleIndicator): void {
    this.#set({ scaleIndicator });
  }

  /** Shows or hides the XYZ axis basis (#255; a display setting: persisted, not undoable). */
  setShowAxisBasis(showAxisBasis: boolean): void {
    this.#set({ showAxisBasis });
  }

  /** Whether heavy loads are decimated on load (the mesh list's checkbox). */
  setDecimateOnLoad(on: boolean): void {
    this.#set({ decimateOnLoad: on });
  }

  /** Sets the app theme (a display setting: persisted, not undoable). */
  setTheme(theme: ShowcaseTheme): void {
    this.#set({ theme });
  }

  /** Shows or hides the left sidebar (a display setting: persisted, not undoable). */
  setLeftVisible(visible: boolean): void {
    this.#set({ leftVisible: visible });
  }

  /** Shows or hides the right sidebar (a display setting: persisted, not undoable). */
  setRightVisible(visible: boolean): void {
    this.#set({ rightVisible: visible });
  }

  /** Sets the left sidebar's width in pixels, clamped (a display setting: persisted, not undoable). */
  setLeftWidth(width: number): void {
    this.#set({ leftWidth: clampSidebarWidth(width) });
  }

  /** Sets the right sidebar's width in pixels, clamped (a display setting: persisted, not undoable). */
  setRightWidth(width: number): void {
    this.#set({ rightWidth: clampSidebarWidth(width) });
  }

  /** Sets the heatmap sliders (`null`: follow the meshes' scale). Persisted: last-used. */
  setHeatmapParams(params: HeatmapParams | null): void {
    this.#set({ heatmapParams: params });
  }

  /** Sets fast heatmap mode (bounded fields). Persisted: last-used, not undoable. */
  setHeatmapFast(fast: boolean): void {
    this.#set({ heatmapFast: fast });
  }

  /** The display unit picked by hand: this project's, and the default from here on. Text only. */
  setUnits(units: LengthUnit): void {
    this.#set({ units, defaultUnits: units });
  }

  /** The display unit of a project just opened; `undefined` (an older file) takes the default, which it never changes. */
  setProjectUnits(units: LengthUnit | undefined): void {
    this.#set({ units: units ?? this.#snap.defaultUnits });
  }

  /** Sets what files loaded from here on are assumed to be in. Meshes already loaded stay as they are. */
  setImportScale(importScale: ImportScale): void {
    this.#set({ importScale });
  }

  /** Enables or disables the simplified single-strip Mesh Editor mode. */
  setSimpleMode(simpleMode: boolean): void {
    if (this.#snap.simpleMode !== simpleMode) {
      this.#set({ simpleMode });
    }
  }

  /** Toggles simplified Mesh Editor mode. */
  toggleSimpleMode(): void {
    this.setSimpleMode(!this.#snap.simpleMode);
  }

  /**
   * Restores every persisted display setting to its default (the status
   * bar's "reset to defaults" button). Meshes, selection and history stay.
   */
  resetDisplaySettings(): void {
    this.#set(applySettings(defaultSettings()));
  }

  // ── ToolState slice: editor/tab/tool, sculpt, volume, repair, inspect, overlays, wave6 ──

  /** Sets the active workspace ribbon tab (#228). */
  setActiveTab(activeTab: WorkbenchTab): void {
    if (this.#snap.activeTab !== activeTab) {
      this.#set({ activeTab });
    }
  }

  /** Switches the active editor workspace ("mesh", "voxel", or registered custom editors). */
  setActiveEditor(activeEditor: string): void {
    if (this.#snap.activeEditor !== activeEditor) {
      this.#set({ activeEditor });
    }
  }

  /** Opens or closes the Mesh Editor single-tool right drawer. */
  setActiveTool(activeTool: ActiveToolId | null): void {
    const needReveal = activeTool !== null && !this.#snap.rightVisible;
    if (this.#snap.activeTool !== activeTool || needReveal) {
      this.#set({
        activeTool,
        ...(needReveal ? { rightVisible: true } : {}),
        ...(activeTool !== "planeCut" && this.#snap.planeCutPreview !== null ? { planeCutPreview: null } : {}),
        ...(activeTool !== "segmentCut" && this.#snap.segmentCut.armed
          ? { segmentCut: { ...this.#snap.segmentCut, armed: false } }
          : {}),
      });
    }
  }

  /** Toggles a tool in the Mesh Editor single-tool right drawer. */
  toggleActiveTool(tool: ActiveToolId): void {
    if (this.#snap.activeTool === tool && this.#snap.rightVisible) {
      this.setActiveTool(null);
    } else {
      this.setActiveTool(tool);
    }
  }

  /** Arms, lands or clears (`null`) the brush-center pick. */
  setBrushPick(pick: BrushPick | null): void {
    this.#set({ brushPick: pick });
  }

  /** Arms the sculpt brush, updates it while armed, or disarms it (`null`). */
  setSculpt(sculpt: SculptBrush | null): void {
    this.#set({ sculpt });
  }

  /** Stores the painted mask (`null` clears it by hand, and clears its notice). */
  setSculptMask(mask: SculptMask | null): void {
    this.#set(mask === null ? { sculptMask: null, sculptMaskNotice: null } : { sculptMask: mask });
  }

  /** Shows (`true`) or hides the mask's tint; the mask itself stays. */
  setSculptMaskShown(on: boolean): void {
    this.#set({ sculptMaskShown: on });
  }

  /** Arms (`true`) or disarms the mask paint. */
  setMaskPaint(on: boolean): void {
    this.#set({ maskPaint: on });
  }

  /** Sets the mask paint radius, in mesh units. */
  setMaskRadius(radius: number): void {
    this.#set({ maskRadius: radius });
  }

  /**
   * Reports a mask cleared against its will (a topology edit took a masked
   * vertex): the loud half of the mask contract, shown by the toolbox until
   * the next paint or hand clear.
   */
  setSculptMaskNotice(notice: string | null): void {
    this.#set({ sculptMaskNotice: notice });
  }

  /** Whether a stroke's end remeshes its region. */
  setSculptRemesh(on: boolean): void {
    this.#set({ sculptRemesh: on });
  }

  /** Whether a stroke is remeshed live while it paints. */
  setSculptLiveRemesh(on: boolean): void {
    this.#set({ sculptLiveRemesh: on });
  }

  /** Enables or disables Dynamic Topology during sculpt strokes (#212; persisted). */
  setSculptDyntopo(on: boolean): void {
    this.#set({ sculptDyntopo: on });
  }

  /** Sets the Dynamic Topology split/collapse mode (#212; persisted). */
  setSculptDyntopoMode(mode: DyntopoMode): void {
    this.#set({ sculptDyntopoMode: mode });
  }

  /** Sets the Dynamic Topology detail ratio clamped to `[0.01, 2]` (#212; persisted). */
  setSculptDyntopoDetail(detail: number): void {
    const clamped = clampSculptDyntopoDetail(detail);
    if (clamped !== null) {
      this.#set({ sculptDyntopoDetail: clamped });
    }
  }

  /** Updates per-brush sculpt algorithm selections (persisted). */
  setSculptMethods(patch: Partial<SculptMethods>): void {
    this.#set({ sculptMethods: { ...this.#snap.sculptMethods, ...patch } });
  }

  /** Updates the Kelvinlet grab Poisson ratio in `[0, 0.5]` (persisted). */
  setSculptGrabPoisson(poisson: number): void {
    const clamped = clampSculptGrabPoisson(poisson);
    if (clamped !== null) {
      this.#set({ sculptGrabPoisson: clamped });
    }
  }

  /** Updates composable surface filter settings clamped to `settings.ts` bounds (persisted). */
  setSculptFilter(patch: Partial<SculptFilterSettings>): void {
    this.#set({ sculptFilter: mergeSculptFilter(this.#snap.sculptFilter, patch) });
  }

  /** Updates mirror symmetry axis toggles (persisted). */
  setSculptSymmetry(patch: Partial<SculptSymmetrySettings>): void {
    this.#set({ sculptSymmetry: { ...this.#snap.sculptSymmetry, ...patch } });
  }

  /** Sets whether sculpt/mask paint restricts hover to `selection` (#229). */
  setSculptPinToActive(sculptPinToActive: boolean): void {
    this.#set({ sculptPinToActive });
  }

  /** Sets or clears (`null`) the linked MPR state. */
  setVolumeMpr(mpr: VolumeMpr | null): void {
    this.#set({ volumeMpr: mpr });
  }

  /** Displays a transient bottom-left action toast in the workspace. */
  showToast(message: string, kind: "info" | "success" | "warn" = "info"): void {
    const id = (this.#snap.toast?.id ?? 0) + 1;
    this.#set({ toast: { id, message, kind } });
  }

  /** Dismisses the active action toast (optionally only if its id matches). */
  clearToast(id?: number): void {
    if (this.#snap.toast === null) {
      return;
    }
    if (id !== undefined && this.#snap.toast.id !== id) {
      return;
    }
    this.#set({ toast: null });
  }

  /** Updates or clears the live 3D Plane Cut preview plane. */
  setPlaneCutPreview(planeCutPreview: PlaneCutPreview | null): void {
    this.#set({ planeCutPreview });
  }

  /** Partially updates the 2-Point Segment & Cut tool state (#294). */
  patchSegmentCut(patch: Partial<SegmentCutState>): void {
    this.#set({ segmentCut: { ...this.#snap.segmentCut, ...patch } });
  }

  /** Resets the 2-Point Segment & Cut tool state cleanly. */
  resetSegmentCut(): void {
    this.#set({ segmentCut: DEFAULT_SEGMENT_CUT });
  }

  /** Updates or clears the active Inspect Color Map colorbar legend (#299). */
  setActiveColorbar(activeColorbar: ActiveColorbarLegend | null): void {
    this.#set({ activeColorbar });
  }

  /** Toggles an extended Mesh Healer defect overlay (#235). */
  setHealerOverlay(kind: HealerOverlayKind, on: boolean): void {
    if (this.#snap.healerOverlays[kind] === on) {
      return;
    }
    this.#set({ healerOverlays: { ...this.#snap.healerOverlays, [kind]: on } });
  }

  /** Frames the camera onto a defect cluster or world sphere on `mesh` (#235). */
  focusDefect(mesh: MeshHandle, center: Vec3, radius: number): void {
    this.#set({
      healerFocusRequest: nextFocusDefectRequest(this.#snap.healerFocusRequest, mesh, center, radius),
    });
  }

  /** Opens or closes the Ctrl+K command search palette (#235). */
  setCommandPaletteOpen(commandPaletteOpen: boolean): void {
    if (this.#snap.commandPaletteOpen !== commandPaletteOpen) {
      this.#set({ commandPaletteOpen });
    }
  }

  /** Arms or clears (`pick: null`) a placement helper's surface pick, or sets its report (#256). */
  setPlacementTool(patch: Partial<PlacementToolState>): void {
    this.#set({ placementTool: { ...this.#snap.placementTool, ...patch } });
  }

  /** Sets the align panel's landmark pairs (`landmarks: null` clears them) or symmetry plane (#253). */
  setAlignTool(patch: Partial<AlignToolState>): void {
    this.#set({ alignTool: { ...this.#snap.alignTool, ...patch } });
  }

  /** Updates the object info box, its overlays or the angle measure's points (#257; display state, not undoable). */
  setObjectInfo(patch: Partial<ObjectInfoState>): void {
    this.#set({ objectInfo: { ...this.#snap.objectInfo, ...patch } });
  }

  /** Changes the geodesic map and surface path state: picks, the armed pick, the method (#252). */
  setSurfacePath(patch: Partial<SurfacePathToolState>): void {
    this.#set({ surfacePath: { ...this.#snap.surfacePath, ...patch } });
  }

  /** Changes the build plate: its size, place, spacing, or whether it shows (#266; not undoable). */
  setBuildPlate(patch: Partial<BuildPlate>): void {
    this.#set({ buildPlate: { ...this.#snap.buildPlate, ...patch } });
  }

  /** Draws (`on`) or hides a repair-issue kind in 3D (a display setting: not undoable). */
  setRepairOverlay(kind: RepairOverlayKind, on: boolean): void {
    if (this.#snap.repairOverlays[kind] === on) {
      return;
    }
    this.#set({ repairOverlays: { ...this.#snap.repairOverlays, [kind]: on } });
  }

  /** Shares the repair panel's latest analysis with the 3D overlay (`null` clears it). */
  setRepairAnalysis(analysis: RepairAnalysis | null): void {
    this.#set({ repairAnalysis: analysis });
  }

  /** Arms the inspection tool (`null` disarms it, keeping its results). */
  setInspectTool(tool: InspectTool | null): void {
    this.#set({ inspectTool: tool });
  }

  /** Sets the ruler's endpoints in world coordinates (`null` clears it). */
  setRuler(ruler: { a: Vec3; b: Vec3 | null } | null): void {
    this.#set({ ruler });
  }

  /** Records a click-to-query hit (`null` clears it). */
  setInspectQuery(query: InspectQuery | null): void {
    this.#set({ inspectQuery: query });
  }

  /** Shares the inspect section plane with the 3D gizmo (`null` clears it). */
  setInspectSection(section: InspectSection | null): void {
    this.#set({ inspectSection: section });
  }

  /** Sets the axis-aligned clip box in world coordinates (`null` clears it). */
  setClipBox(box: { min: Vec3; max: Vec3 } | null): void {
    this.#set({ clipBox: box });
  }

  /** Updates the Inspect surface field analysis controls (#195). */
  setSurfaceField(patch: Partial<SurfaceFieldState>): void {
    this.#set({ surfaceField: { ...this.#snap.surfaceField, ...patch } });
  }

  /** Sets or clears client-evaluated surface field overlay values (#195). */
  setSurfaceFieldValues(values: SurfaceFieldOverlayData | null): void {
    this.#set({ surfaceFieldValues: values });
  }

  /** Updates the Wave 6 state slice cleanly via partial object or updater callback. */
  updateWave6(patch: Partial<Wave6State> | ((prev: Wave6State) => Wave6State)): void {
    const next = typeof patch === "function" ? patch(this.#snap.wave6) : { ...this.#snap.wave6, ...patch };
    this.#set({ wave6: next });
  }

  /** Disarms any active Wave 6 viewport interaction tool while preserving results. */
  disarmWave6Tools(): void {
    const next = disarmWave6ToolsInState(this.#snap.wave6);
    if (next !== null) {
      this.#set({ wave6: next });
    }
  }
}

/** A slice of the app state; the component re-renders when it changes (`Object.is`). */
export function useApp<T>(app: AppState, select: (s: AppSnapshot) => T): T {
  const getSlice = () => select(app.getSnapshot());
  return useSyncExternalStore(app.subscribe, getSlice, getSlice);
}
