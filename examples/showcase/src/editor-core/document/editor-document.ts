// Single source of truth for document metadata and all per-mesh derived state:
// items, mesh groups, multi-selection, sculpt mask, polylines, collision/group pairs
// and rule, repair analysis, symmetry plane, surfaceField (+ overlay values, activeField, lastFieldSummary),
// metrology (all 8 fields), boolPair, alignPair, ruler, section plane and clip box.
// Removing a mesh clears every dependent handle atomically in ONE state notification.
// Zero React, Three.js, DOM, `features/`, `viewport/`, `shell/`, or `app/` imports.
import type { CollisionRule, MeshHandle } from "fast-mesh-wasm";
import { ExternalStore } from "fast-mesh-wasm/editor";
import type { PermanentStep, SceneStore } from "fast-mesh-wasm/store";
import type { LoadedMesh } from "../../io/protocol";
import { DEFAULT_COLLISION_RULE } from "../../shared/domain/collision-rule";
import { planeToLocal, planeToWorld } from "../../shared/domain/placement-math";
import type { Polyline, PolylineDisplay } from "../../shared/domain/polyline";
import { PolylineHistory } from "../../shared/domain/polyline-history";
import { fitAt } from "../../shared/domain/primitive-fit";
import type { SculptMask } from "../../shared/domain/sculpt-types";
import { formatBytes } from "../../shared/ux/format";
import { meshOrigin } from "../../shared/ux/mesh-center";
import { NO_IMPORT_SCALE } from "../../shared/ux/units";
import type {
  CollisionMode,
  DiagnosticShadingMode,
  RepairAnalysis,
  SurfaceFieldOverlayData,
  SurfaceFieldState,
} from "../state/types";
import {
  addMembersToGroup,
  computeBoundingRadius,
  createAnalyzeGroupInMeta,
  createGroupInMeta,
  createParkedItem,
  detachItemFromCollisionAndGroup,
  dropItemFromMeta,
  ITEM_PALETTE,
  mapItem,
  type ParkedItem,
  registerItemInMeta,
  relistParkedItem,
  removeGroup,
  renameGroup,
  setGroupColoredInMeta,
  setPolylineDisplayInMeta,
  setPolylinesInMeta,
  updateGroupMemberInMeta,
} from "./mesh-parking";
import type {
  ActiveColorbarLegend,
  ActiveSurfaceFieldRef,
  AlignPair,
  BoolPair,
  ClipBox,
  CollisionPair,
  DocumentMetrologyState,
  EditorDocumentSnapshot,
  FieldSummary,
  GroupSetup,
  InspectSection,
  Item,
  Ruler,
  SymmetryPlaneShown,
} from "./types";

export type {
  ActiveSurfaceFieldRef,
  AlignPair,
  BoolPair,
  CollisionPair,
  DocumentMetrologyState,
  EditorDocumentSnapshot,
  FieldSummary,
  GroupSetup,
  Item,
  SymmetryPlaneShown,
};

export interface EditorDocumentOptions {
  /** Callback notified when an engine history step exceeds the undo memory budget. */
  readonly onHistoryNotice?: (text: string | null) => void;
}

const EMPTY_ACTIVE_FIELD: ActiveSurfaceFieldRef = { mesh: null, field: null, target: null };

export function createInitialMetrologyState(): DocumentMetrologyState {
  return {
    fittedPrimitive: null,
    showPrimitiveOverlay: false,
    contourSlices: null,
    showContoursOverlay: false,
    measure: null,
    pointCloud: null,
    showPointCloudOverlay: false,
    pointCloudReport: null,
  };
}

export function createInitialEditorDocument(): EditorDocumentSnapshot {
  return {
    items: [],
    meshGroups: [],
    multi: [],
    selectedFaces: {},
    sculptMask: null,
    sculptMaskShown: true,
    sculptMaskNotice: null,
    polylines: [],
    polylineSelection: [],
    collisionMode: "pair",
    collision: { a: null, b: null },
    group: { members: [], pairs: "all" },
    collisionRule: DEFAULT_COLLISION_RULE,
    repairAnalysis: null,
    symmetry: null,
    surfaceField: {
      mode: "none",
      mesh: null,
      target: null,
      map: "turbo",
      min: 0,
      max: 10,
      maxDistance: 20,
    },
    surfaceFieldValues: null,
    activeField: EMPTY_ACTIVE_FIELD,
    lastFieldSummary: null,
    metrology: createInitialMetrologyState(),
    boolPair: { target: null, source: null },
    alignPair: { moving: null, fixed: null },
    ruler: null,
    inspectSection: null,
    clipBox: null,
    activeColorbar: null,
  };
}

function quoted(names: readonly string[]): string {
  const q = names.map((n) => `"${n}"`);
  return q.length <= 2 ? q.join(" and ") : `${q.slice(0, 2).join(", ")} and ${q.length - 2} more`;
}

function formatPermanentNotice(
  step: PermanentStep,
  nameOf: (mesh: MeshHandle) => string | undefined,
  budget: number,
): string {
  const names = (meshes: readonly MeshHandle[]) => quoted(meshes.flatMap((m) => nameOf(m) ?? []));
  const gone = names(step.gone);
  const changed = names(step.meshes.filter((m) => !step.gone.includes(m)));
  let what: string;
  if (step.lost === "redo") {
    what = gone !== "" ? `Redo cannot bring back ${gone}` : "The undone change cannot be redone";
  } else if (gone !== "") {
    what = changed === "" ? `Removing ${gone} cannot be undone` : `Changing ${changed} and removing ${gone} cannot be undone`;
  } else {
    what = changed === "" ? "The last change cannot be undone" : `The last change to ${changed} cannot be undone`;
  }
  return `${what}: it takes ${formatBytes(step.bytes)} of undo memory, over the limit of ${formatBytes(budget)}.`;
}

function computeRemovedDependentsPatch(
  snap: EditorDocumentSnapshot,
  mesh: MeshHandle,
): Partial<EditorDocumentSnapshot> {
  const sf = snap.surfaceField;
  const af = snap.activeField;
  const sfMeshHit = sf.mesh === mesh;
  const sfTargetHit = sf.target === mesh;
  const afMeshHit = af.mesh === mesh;
  const afTargetHit = af.target === mesh;
  const fieldInvalidated = sfMeshHit || afMeshHit || afTargetHit || (sf.mode === "distance" && sfTargetHit);

  let surfaceField = sf;
  if (sfMeshHit) {
    surfaceField = { ...sf, mode: "none", mesh: null, target: null };
  } else if (afTargetHit || (sf.mode === "distance" && sfTargetHit)) {
    surfaceField = { ...sf, mode: "none", target: null };
  } else if (sfTargetHit) {
    surfaceField = { ...sf, target: null };
  }

  const m = snap.metrology;
  const clearFitted = m.fittedPrimitive?.mesh === mesh;
  const clearContours = m.contourSlices?.mesh === mesh;
  const clearMeasure = m.measure?.mesh === mesh;
  const metrology =
    clearFitted || clearContours || clearMeasure
      ? {
          ...m,
          ...(clearFitted ? { fittedPrimitive: null } : {}),
          ...(clearContours ? { contourSlices: null } : {}),
          ...(clearMeasure ? { measure: null } : {}),
        }
      : m;

  const maskHit = snap.sculptMask?.mesh === mesh;

  return {
    ...(maskHit ? { sculptMask: null, sculptMaskNotice: null } : {}),
    repairAnalysis: snap.repairAnalysis?.mesh === mesh ? null : snap.repairAnalysis,
    symmetry: snap.symmetry?.mesh === mesh ? null : snap.symmetry,
    surfaceField,
    surfaceFieldValues: fieldInvalidated || snap.surfaceFieldValues?.mesh === mesh ? null : snap.surfaceFieldValues,
    activeField: fieldInvalidated ? EMPTY_ACTIVE_FIELD : af,
    lastFieldSummary: fieldInvalidated ? null : snap.lastFieldSummary,
    metrology,
    boolPair:
      snap.boolPair.target === mesh || snap.boolPair.source === mesh
        ? {
            target: snap.boolPair.target === mesh ? null : snap.boolPair.target,
            source: snap.boolPair.source === mesh ? null : snap.boolPair.source,
          }
        : snap.boolPair,
    alignPair:
      snap.alignPair.moving === mesh || snap.alignPair.fixed === mesh
        ? {
            moving: snap.alignPair.moving === mesh ? null : snap.alignPair.moving,
            fixed: snap.alignPair.fixed === mesh ? null : snap.alignPair.fixed,
          }
        : snap.alignPair,
  };
}

export class EditorDocument extends ExternalStore<EditorDocumentSnapshot> {
  readonly #polylineHistory = new PolylineHistory();
  readonly #itemRemovedListeners = new Set<(item: Item) => void>();
  /** Meshes out of the list that undo or redo can bring back (see {@link EditorDocument.follow}). */
  readonly #parked = new Map<MeshHandle, ParkedItem>();
  readonly #pendingDetaches = new Map<MeshHandle, { collision: CollisionPair; group: GroupSetup }>();
  readonly #onHistoryNotice?: (text: string | null) => void;
  #autoPick = true;
  #autoGroup = true;
  #nextItem = 0;
  #nextColor = 0;
  #nextGroup = 1;
  #nextPolyline = 1;
  #detaching = false;

  constructor(options: EditorDocumentOptions = {}) {
    super(createInitialEditorDocument());
    this.#onHistoryNotice = options.onHistoryNotice;
  }

  /** Internal coordinator hook for applying document patch transitions atomically. */
  applyPatch(update: Partial<EditorDocumentSnapshot>): void {
    this.patch(update);
  }

  /** The entry of `mesh` in the list, if it has one. */
  itemOf(mesh: MeshHandle): Item | undefined {
    return this.getSnapshot().items.find((i) => i.mesh === mesh);
  }

  /** Subscribes sidecar stores to clean up ephemeral tool state when an item leaves the scene. */
  onItemRemoved(listener: (item: Item) => void): () => void {
    this.#itemRemovedListeners.add(listener);
    return () => this.#itemRemovedListeners.delete(listener);
  }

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
    if (this.#onHistoryNotice === undefined) {
      return;
    }
    const nameOf = (mesh: MeshHandle) =>
      (this.itemOf(mesh) ?? this.#parked.get(mesh)?.item)?.name;
    this.#onHistoryNotice(formatPermanentNotice(step, nameOf, store.historyBudget));
  }

  syncMeshes(store: SceneStore): void {
    if (this.#detaching) {
      return;
    }
    const { meshes } = store.getSnapshot();
    for (const item of this.getSnapshot().items) {
      if (meshes.has(item.mesh) || !this.getSnapshot().items.includes(item)) {
        continue;
      }
      const primary = this.getSnapshot().multi[0] === item.mesh;
      const precomputed = this.#pendingDetaches.get(item.mesh);
      const detached = precomputed ?? this.#detach(store, item);
      this.#pendingDetaches.delete(item.mesh);
      if (this.getSnapshot().items.includes(item)) {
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
      this.setMulti([select]);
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
    const existing = this.getSnapshot().items.find((it) => it.mesh === mesh);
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
    const snap = this.getSnapshot();
    const res = registerItemInMeta(snap, {
      id: this.#nextItem++,
      mesh,
      color,
      meta,
      autoPick: this.#autoPick,
      autoGroup: this.#autoGroup,
    });
    this.#autoPick = res.autoPick;
    this.patch(res.patch);
    return res.item;
  }

  removeMesh(store: SceneStore, item: Item, options: { undoable?: boolean } = {}): void {
    const target = this.getSnapshot().items.find((i) => i.mesh === item.mesh) ?? item;
    const primary = store.getSnapshot().selection === target.mesh;
    const detached = this.#detach(store, target);
    this.#pendingDetaches.set(target.mesh, detached);
    try {
      store.removeMesh(target.mesh, { undoable: options.undoable ?? true });
    } finally {
      this.#pendingDetaches.delete(target.mesh);
    }
    if (this.getSnapshot().items.includes(target)) {
      this.#leave(store, target, detached, primary);
    }
  }

  #leave(
    store: SceneStore,
    item: Item,
    detached: { collision: CollisionPair; group: GroupSetup },
    primary: boolean,
  ): void {
    const snap = this.getSnapshot();
    if (store.isRestorable?.(item.mesh) === true) {
      this.#parked.set(item.mesh, createParkedItem(snap, item, primary));
    }
    const metaPatch = dropItemFromMeta(snap, item, detached);
    const dependentsPatch = computeRemovedDependentsPatch(snap, item.mesh);
    // ONE atomic state notification clearing items, groups, pairs, symmetry, surfaceField, and metrology.
    this.patch({ ...metaPatch, ...dependentsPatch });
    for (const listener of this.#itemRemovedListeners) {
      listener(item);
    }
  }

  #relist(parked: ParkedItem): void {
    this.#parked.delete(parked.item.mesh);
    this.patch(relistParkedItem(this.getSnapshot(), parked));
  }

  #detach(store: SceneStore, item: Item): { collision: CollisionPair; group: GroupSetup } {
    this.#detaching = true;
    try {
      const meshes = store.getSnapshot().meshes;
      const snap = this.getSnapshot();
      const hasMesh = (handle: MeshHandle) => meshes.has(handle);
      const { collision, group, clearColoringOn } = detachItemFromCollisionAndGroup(snap, item.mesh, hasMesh);
      if (clearColoringOn !== null) {
        store.setDisplay(clearColoringOn, { coloring: null });
      }
      this.#detachSurfaceField(store, snap, item.mesh, hasMesh);
      return { collision, group };
    } finally {
      this.#detaching = false;
    }
  }

  #detachSurfaceField(
    store: SceneStore,
    snap: EditorDocumentSnapshot,
    removedMesh: MeshHandle,
    hasMesh: (handle: MeshHandle) => boolean,
  ): void {
    const sf = snap.surfaceField;
    const af = snap.activeField;
    const sfTargetHit = sf.mode === "distance" && sf.target === removedMesh;
    const afTargetHit = af.target === removedMesh;
    const fieldInvalidated = sf.mesh === removedMesh || af.mesh === removedMesh || afTargetHit || sfTargetHit;
    if (!fieldInvalidated) {
      return;
    }
    if (af.field !== null) {
      try {
        store.scene.inspect?.removeField(af.field);
      } catch {
        // Field or mesh may already have been removed.
      }
    }
    if (afTargetHit || sfTargetHit) {
      const surviving =
        af.mesh !== null && af.mesh !== removedMesh && hasMesh(af.mesh)
          ? af.mesh
          : sf.mesh !== null && sf.mesh !== removedMesh && hasMesh(sf.mesh)
            ? sf.mesh
            : null;
      if (surviving !== null) {
        try {
          store.setDisplay(surviving, { coloring: null });
        } catch {
          // Mesh may already be removed or store mock may not support display.
        }
        try {
          store.scene.inspect?.setColoring(surviving, null);
        } catch {
          // Mesh may already be removed.
        }
      }
    }
  }

  // ── Item & group metadata mutators ──

  setItemColor(mesh: MeshHandle, color: number): void {
    const items = mapItem(this.getSnapshot().items, mesh, (item) => (item.color === color ? null : { ...item, color }));
    if (items !== null) {
      this.patch({ items });
    }
  }

  setMeshLocked(mesh: MeshHandle, locked: boolean): void {
    const items = mapItem(this.getSnapshot().items, mesh, (item) =>
      item.locked === locked ? null : { ...item, locked },
    );
    if (items !== null) {
      this.patch({ items });
    }
  }

  setMeshShadingOverride(mesh: MeshHandle, shadingOverride: DiagnosticShadingMode | null): void {
    const items = mapItem(this.getSnapshot().items, mesh, (item) =>
      item.shadingOverride === shadingOverride ? null : { ...item, shadingOverride },
    );
    if (items !== null) {
      this.patch({ items });
    }
  }

  renameMesh(mesh: MeshHandle, name: string): void {
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      return;
    }
    const items = mapItem(this.getSnapshot().items, mesh, (item) => (item.name === trimmed ? null : { ...item, name: trimmed }));
    if (items !== null) {
      this.patch({ items });
    }
  }

  /** Chooses these triangles of an item's mesh, and no others. */
  setSelectedFaces(itemId: number, faces: Uint32Array): void {
    this.patch({ selectedFaces: { ...this.getSnapshot().selectedFaces, [itemId]: faces } });
  }

  /** Protects these vertices and no others, or none. `notice` says why, where nobody asked for that. */
  setSculptMask(sculptMask: SculptMask | null, sculptMaskNotice: string | null = null): void {
    this.patch({ sculptMask, sculptMaskNotice });
  }

  setSculptMaskShown(sculptMaskShown: boolean): void {
    this.patch({ sculptMaskShown });
  }

  createGroup(name: string, members: readonly MeshHandle[]): void {
    if (members.length > 0) {
      const { meshGroups } = this.getSnapshot();
      this.patch({ meshGroups: createGroupInMeta(meshGroups, this.#nextGroup++, name, members) });
    }
  }

  /** Returns the group's id, or `null` when fewer than two of `members` are listed. */
  createAnalyzeGroup(members: readonly MeshHandle[], name?: string): number | null {
    const snap = this.getSnapshot();
    const id = this.#nextGroup;
    const nextGroups = createAnalyzeGroupInMeta(snap.items, snap.meshGroups, id, members, name);
    if (nextGroups === null) {
      return null;
    }
    this.#nextGroup++;
    this.patch({ meshGroups: nextGroups });
    return id;
  }

  addMembersToGroup(id: number, members: readonly MeshHandle[]): void {
    const prev = this.getSnapshot().meshGroups;
    const nextGroups = addMembersToGroup(prev, id, members);
    if (nextGroups !== prev) {
      this.patch({ meshGroups: nextGroups });
    }
  }

  renameGroup(id: number, name: string): void {
    const prev = this.getSnapshot().meshGroups;
    const nextGroups = renameGroup(prev, id, name);
    if (nextGroups !== prev) {
      this.patch({ meshGroups: nextGroups });
    }
  }

  removeGroup(id: number): void {
    this.patch({ meshGroups: removeGroup(this.getSnapshot().meshGroups, id) });
  }

  setGroupColored(id: number, on: boolean): void {
    this.patch({ meshGroups: setGroupColoredInMeta(this.getSnapshot().meshGroups, id, on) });
  }

  setMulti(multi: readonly MeshHandle[]): void {
    this.patch({ multi });
  }

  editPolylines(store: SceneStore, polylines: readonly Polyline[], select?: readonly number[]): void {
    const before = this.getSnapshot().polylines;
    this.#polylineHistory.record(store, before, polylines, (edit) =>
      this.#setPolylines(edit(this.getSnapshot().polylines)),
    );
    this.#setPolylines(polylines, select);
  }

  resetPolylines(polylines: readonly Polyline[]): void {
    this.#polylineHistory.reset();
    this.#setPolylines(polylines, []);
  }

  #setPolylines(polylines: readonly Polyline[], select: readonly number[] = this.getSnapshot().polylineSelection): void {
    this.patch(setPolylinesInMeta(polylines, select));
  }

  newPolylineId(): number {
    return this.#nextPolyline++;
  }

  selectPolylines(ids: readonly number[]): void {
    this.patch({ polylineSelection: ids });
  }

  setPolylineDisplay(ids: readonly number[], patch: Partial<PolylineDisplay>): void {
    this.patch({ polylines: setPolylineDisplayInMeta(this.getSnapshot().polylines, ids, patch) });
  }

  // ── Collision & group pair mutators ──

  setCollisionMode(collisionMode: CollisionMode): void {
    if (this.getSnapshot().collisionMode !== collisionMode) {
      this.patch({ collisionMode });
    }
  }

  setCollisionRule(patch: Partial<CollisionRule>): void {
    this.patch({ collisionRule: { ...this.getSnapshot().collisionRule, ...patch } });
  }

  pick(side: keyof CollisionPair, mesh: MeshHandle | null): void {
    this.#autoPick = false;
    this.patch({ collision: { ...this.getSnapshot().collision, [side]: mesh } });
  }

  setGroupMember(mesh: MeshHandle, on: boolean): void {
    this.#autoGroup = false;
    const snap = this.getSnapshot();
    this.patch({ group: updateGroupMemberInMeta(snap.items, snap.group, mesh, on) });
  }

  setGroupPairs(pairs: GroupSetup["pairs"]): void {
    this.patch({ group: { ...this.getSnapshot().group, pairs } });
  }

  setGroup(group: GroupSetup): void {
    this.#autoGroup = false;
    this.patch({ group });
  }

  // ── Single-source-of-truth per-mesh derived state mutators ──

  setRepairAnalysis(repairAnalysis: RepairAnalysis | null): void {
    this.patch({ repairAnalysis });
  }

  setSymmetry(symmetry: SymmetryPlaneShown | null): void {
    this.patch({ symmetry });
  }

  setSurfaceField(patch: Partial<SurfaceFieldState>): void {
    this.patch({ surfaceField: { ...this.getSnapshot().surfaceField, ...patch } });
  }

  setSurfaceFieldValues(surfaceFieldValues: SurfaceFieldOverlayData | null): void {
    this.patch({ surfaceFieldValues });
  }

  setActiveField(activeField: ActiveSurfaceFieldRef): void {
    this.patch({ activeField });
  }

  setLastFieldSummary(lastFieldSummary: FieldSummary | null): void {
    this.patch({ lastFieldSummary });
  }

  setMetrology(
    update: Partial<DocumentMetrologyState> | ((prev: DocumentMetrologyState) => DocumentMetrologyState),
  ): void {
    const prev = this.getSnapshot().metrology;
    const next = typeof update === "function" ? update(prev) : { ...prev, ...update };
    this.patch({ metrology: next });
  }

  /**
   * A mesh got other coordinates of its own and lies where it did (Apply
   * Transform): its world matrix was `from` and is `to`. What is kept with it
   * stays where it is too.
   */
  keepInPlace(mesh: MeshHandle, from: ArrayLike<number>, to: ArrayLike<number>): void {
    const { metrology, symmetry } = this.getSnapshot();
    if (symmetry?.mesh === mesh) {
      const { point, normal } = planeToWorld(from, symmetry.point, symmetry.normal);
      this.setSymmetry({ ...symmetry, ...planeToLocal(to, point, normal) });
    }
    const fit = metrology.fittedPrimitive;
    if (fit?.mesh === mesh) {
      this.setMetrology({ fittedPrimitive: { ...fitAt(fit, from), matrix: to } });
    }
  }

  setBoolPair(patch: Partial<BoolPair>): void {
    this.patch({ boolPair: { ...this.getSnapshot().boolPair, ...patch } });
  }

  setAlignPair(patch: Partial<AlignPair>): void {
    this.patch({ alignPair: { ...this.getSnapshot().alignPair, ...patch } });
  }

  setRuler(ruler: Ruler | null): void {
    this.patch({ ruler });
  }

  /** Says which section plane of the scene is the one that is shown and moved. */
  setInspectSection(inspectSection: InspectSection | null): void {
    this.patch({ inspectSection });
  }

  setClipBox(clipBox: ClipBox | null): void {
    this.patch({ clipBox });
  }

  setActiveColorbar(activeColorbar: ActiveColorbarLegend | null): void {
    this.patch({ activeColorbar });
  }
}
