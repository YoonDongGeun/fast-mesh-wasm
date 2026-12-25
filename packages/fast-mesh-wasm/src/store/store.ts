// `SceneStore`: an observable, immutable snapshot of a scene (sync `Scene` or
// `WorkerScene`) plus the actions that change it, for UI frameworks
// (`useSyncExternalStore`) and plain apps alike. Display state (opacity,
// visibility, colouring) and sections are declarative: a change updates
// `desired` at once and reaches the scene at the next `commitFrame()` (or on
// a microtask while no frame loop runs), the last value per frame winning.
import type { Indices, PlacementInput, Positions64, Vec3 } from "../api.js";
import { FastMeshError, reportListenerError } from "../core.js";
import { checkHistoryEntry, type HistoryEntry, type PermanentListener } from "../history.js";
import type {
  ColorRule,
  DragSession,
  EditOp,
  EditResult,
  FieldHandle,
  MeshChange,
  MeshHandle,
  AutoRepairReport,
  AutoRepairRequest,
  RemoveMeshOptions,
  RepairOp,
  RepairReport,
  RepairReportOf,
  Scene,
  SculptOp,
  SculptReport,
  SculptReportOf,
  SectionDesc,
  SectionHandle,
  SectionPlane,
  SignMode,
} from "../scene.js";
import type { SceneLike } from "../scene-like.js";
import type { WorkerScene } from "../worker/client.js";
import { targetsOf } from "../handles.js";
import { sectionAspects } from "../worker/protocol.js";
import { type Host, hostOf, type StoreAddMeshOptions } from "./host.js";
import {
  type Combined,
  type ContactGroup,
  combine,
  DEFAULT_DISPLAY,
  type DisplayState,
  type DistanceColoring,
  EMPTY_SNAPSHOT,
  frozenCopy,
  type MeshState,
  type SceneSnapshot,
  type SectionParts,
  type SectionState,
  sameData,
} from "./snapshot.js";

import {
  type SectionPatch,
  type HistoryStepMeta,
  type HistoryOperation,
  type HistoryEvent,
  type HistoryListener,
  normalizeMeta,
  type OwnedField,
  withoutTarget,
  type GroupEntry,
  partnersOf,
  checkGroupColoring,
  type InFlight,
  type MeshEntry,
  ASPECTS,
  ASPECT_KEYS,
  type Aspect,
  type SectionEntry,
  invalid,
  colorRule,
  addDeps,
  dropDeps,
  firstError,
  sameKeys,
} from "./store-helpers.js";
export type { SectionPatch, HistoryStepMeta, HistoryOperation, HistoryEvent, HistoryListener } from "./store-helpers.js";

/** Set by `SceneStore`'s static block: the test-only {@link listenerCount}. */
let listenerCountOf: (store: SceneStore) => number;
/** Set by `SceneStore`'s static block: the internal {@link setFrameLoop}. */
let setFrameLoopOf: (store: SceneStore, on: boolean) => void;
/** Set by `SceneStore`'s static block: the test-only {@link setFullRefresh}. */
let setFullRefreshOf: (store: SceneStore, on: boolean) => void;


/** Options of {@link createSceneStore}. */
export interface SceneStoreOptions {
  /**
   * The most bytes the scene's undo history may hold, set on the scene as by
   * {@link SceneStore.setHistoryBudget}. The scene's own by default (256 MiB
   * unless it was given another).
   */
  historyBudget?: number;
}

/**
 * An observable store over a scene. Read with {@link getSnapshot} and
 * {@link subscribe}; change through its actions. Call {@link commitFrame}
 * once per animation frame instead of the scene's.
 */
export class SceneStore {
  /** The scene, for the renderer adapters (`bindMesh`, ...). */
  readonly scene: SceneLike;
  /** `"local"` over a `Scene`, `"worker"` over a `WorkerScene`. */
  readonly mode: "local" | "worker";
  readonly #host: Host;
  readonly #meshes = new Map<MeshHandle, MeshEntry>();
  readonly #sections = new Map<SectionHandle, SectionEntry>();
  /** Meshes that left the scene and that undo or redo can bring back. */
  readonly #parked = new Map<MeshHandle, MeshEntry>();
  /** The host's `presenceVersion` last followed. */
  #presenceSeen = 0;
  readonly #listeners = new Set<() => void>();
  readonly #historyListeners = new Set<HistoryListener>();
  #stepDepth = 0;
  #stepOps: HistoryOperation[] = [];
  #stepMeta: HistoryStepMeta | undefined;
  #stepSkipEmpty = false;
  readonly #pendingStepCommits: Array<{
    rev: number;
    operations: readonly HistoryOperation[];
    meta?: HistoryStepMeta;
  }> = [];
  readonly #stepWaiters = new Set<() => void>();
  /** The latest step end, step cancel, undo or redo, by request revision: what {@link settleStep} waits for (0: none). */
  #historyRev = 0;
  /** The latest change, undo, redo or step cancel the scene shows only with the answer, by request revision (0: none). */
  #changeRev = 0;
  #historyWasNonEmpty = false;
  #inHistoryJump = false;
  #clearInFlight = false;
  #historyCleared = false;
  readonly #unsubscribe: (() => void)[];
  /** Meshes whose display changed since the last flush. */
  readonly #pendingDisplay = new Set<MeshEntry>();
  /** Sections whose parts changed since the last flush. */
  readonly #pendingSections = new Set<SectionEntry>();
  // The refresh is incremental: it re-derives only the states marked dirty,
  // by the actions and flushes that touch them and by the status keys they
  // read (`#meshDeps`/`#sectionDeps`, from the host's `changed` keys).
  // Every state reads whether `history` is "computing": when that flips,
  // all of them are re-derived.
  /** Meshes (tracked or just removed) whose state must be re-derived. */
  readonly #dirtyMeshes = new Set<MeshHandle>();
  /** Sections (tracked or just removed) whose state must be re-derived. */
  readonly #dirtySections = new Set<SectionHandle>();
  /** Every state must be re-derived (at the start, and when `history` starts or stops computing). */
  #allDirty = true;
  /** Whether `history` was "computing" when the states were last derived. */
  #historyBusy = false;
  /** Test-only: every refresh re-derives every state (see {@link setFullRefresh}). */
  #fullRefresh = false;
  /** The meshes whose state reads a status key, by key (`history` aside). */
  readonly #meshDeps = new Map<string, Set<MeshEntry>>();
  /** The sections whose state reads a status key, by key (`history` aside). */
  readonly #sectionDeps = new Map<string, Set<SectionEntry>>();
  /** Meshes that may have a colouring in flight (a superset; settled ones leave at the next refresh). */
  readonly #inflightMeshes = new Set<MeshEntry>();
  /** Sections that may have an aspect in flight (a superset, likewise). */
  readonly #inflightSections = new Set<SectionEntry>();
  /** The states in the snapshot whose status is `"computing"`. */
  #busy = 0;
  /** The states in the snapshot whose status is `"error"`. */
  #failed = 0;
  /** The first state in "error" (meshes, then sections), kept until a state enters or leaves "error". */
  #firstFailed: Combined | undefined;
  /** A state entered or left "error" (or changed its error) since `#firstFailed` was found. */
  #failedMoved = false;
  /** A scene event came: the snapshot may be stale until the next refresh. */
  #stale = false;
  /** A refresh on a microtask is queued (for scene events, and snapshots not yet announced). */
  #updateQueued = false;
  /** A snapshot was published and its listeners not yet called. */
  #owed = false;
  /** Contact groups by id. */
  readonly #groups = new Map<string, GroupEntry>();
  /** Meshes a contact group uncoloured: the next flush also removes their owned field. */
  readonly #dropFields = new Set<MeshEntry>();
  /** Fields added so far, for their names (`fast-mesh-store:<n>`). */
  #fieldCount = 0;
  #selection: MeshHandle | null = null;
  #snapshot: SceneSnapshot = EMPTY_SNAPSHOT;
  #frameLoop = false;
  #flushQueued = false;
  #disposed = false;

  constructor(scene: Scene | WorkerScene, options: SceneStoreOptions = {}) {
    this.#host = hostOf(scene);
    this.scene = this.#host.scene;
    this.mode = this.#host.mode;
    if (options.historyBudget !== undefined) {
      this.#host.setHistoryBudget(options.historyBudget);
    }
    // Scene events in one task make one snapshot, on a microtask; reading
    // the snapshot before then refreshes it (see `getSnapshot`).
    const event = (): void => {
      if (!this.#disposed) {
        if (this.#host.presenceVersion() !== this.#presenceSeen) {
          this.#followPresence();
        }
        this.#stale = true;
        this.#queueUpdate();
      }
    };
    const changes = (records: MeshChange[]): void => {
      if (!this.#disposed) {
        this.#followChanges(records);
      }
      event();
    };
    this.#unsubscribe = [
      scene.onChanges(changes),
      this.#host.onStatus(event),
      this.#host.onStepEnded((e) => this.#handleStepEnded(e)),
      () => this.#host.stop(),
    ];
    this.#update();
  }

  // ---- Reading ----

  /**
   * The current snapshot: frozen, replaced (never mutated) on change. It is
   * up to date with the scene's statuses when read: a status change not yet
   * announced refreshes it here, and its listeners are called on a microtask.
   */
  getSnapshot = (): SceneSnapshot => {
    if (!this.#disposed && (this.#stale || this.#host.changed.size > 0)) {
      this.#refresh();
      if (this.#owed || this.#historyCleared) {
        this.#queueUpdate();
      }
    }
    return this.#snapshot;
  };

  /**
   * Registers a listener called after each new snapshot; returns the function
   * that removes it. A listener that throws does not stop the others nor the
   * action that changed the state (which has taken effect): its error is
   * reported with `reportError` (an async rethrow where there is none), as
   * the Worker scene does with its listeners.
   */
  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  // ---- Frames ----

  /**
   * Call once per animation frame (instead of the scene's `commitFrame()`):
   * applies the frame's declarative changes, then commits the scene's frame
   * and returns its change records. From the first call on, declarative
   * changes wait for it instead of applying on a microtask.
   */
  commitFrame(): MeshChange[] {
    this.#alive();
    this.#frameLoop = true;
    this.#flush();
    const changes = this.#host.scene.commitFrame();
    this.#update();
    return changes;
  }

  // ---- Meshes ----

  /**
   * Adds a mesh (default display) and returns its handle at once. With
   * `undoable` the add is an undo step, or part of the open one: undo takes
   * the mesh out of the snapshot, and redo brings it back with the same
   * handle and display.
   */
  addMesh(positions: Positions64, indices: Indices, options?: StoreAddMeshOptions): MeshHandle {
    this.#alive();
    const handle = this.#host.addMesh(positions, indices, options);
    this.#meshes.set(handle, {
      handle,
      id: this.#host.idOf(handle),
      display: DEFAULT_DISPLAY,
      desired: DEFAULT_DISPLAY,
      asked: null,
      sent: null,
    });
    this.#dirtyMeshes.add(handle);
    this.#update();
    if (options?.undoable === true) {
      this.#recordHistoryOp({ kind: "addMesh", mesh: handle });
    }
    return handle;
  }

  /**
   * Registers an already-created scene `MeshHandle` in the store so snapshots,
   * dirty-buffer tracking, and `meshState` work cleanly for it.
   */
  adoptMesh(handle: MeshHandle): MeshHandle {
    this.#alive();
    if (this.#meshes.has(handle)) {
      return handle;
    }
    this.#meshes.set(handle, {
      handle,
      id: this.#host.idOf(handle),
      display: DEFAULT_DISPLAY,
      desired: DEFAULT_DISPLAY,
      asked: null,
      sent: null,
    });
    this.#dirtyMeshes.add(handle);
    this.#update();
    return handle;
  }

  /**
   * Removes a mesh; it leaves the snapshot (and the selection) at once. The
   * scene drops the fields measured to it alone, and the colourings by them:
   * a mesh coloured by distance to it alone shows no colouring, keeps its
   * rule in `desired`, and is in `"error"` (`UNKNOWN_MESH`) from the next
   * flush until its colouring changes. A colouring measured to it and other
   * meshes keeps the others (its `distanceTo` loses the mesh). It leaves its
   * contact groups, whose members' partners follow. Sections stop cutting it.
   *
   * With `undoable` the removal is an undo step, or part of the open one
   * ({@link isRestorable} tells whether it can still be undone). The undo
   * brings the mesh back into the snapshot with the same handle and display,
   * puts it back into the sections that cut it, and colours again the meshes
   * that were coloured by distance to it (unless their colouring was changed
   * since). It does not rejoin its contact groups: set them again with
   * {@link setContactGroup}. A removal larger than {@link historyBudget} is
   * permanent: {@link onPermanent} tells.
   */
  removeMesh(mesh: MeshHandle, options?: RemoveMeshOptions): void {
    this.#alive();
    this.#host.removeMesh(mesh, options);
    this.#leave([mesh], false);
    this.#update();
    if (options?.undoable !== false) {
      this.#recordHistoryOp({ kind: "removeMesh", mesh });
    }
  }

  /**
   * Whether undo or redo can still bring back a mesh that left the store: it
   * was removed with `undoable`, or its undoable add was undone, and the
   * history has not dropped the step. `false` for a mesh in the store.
   */
  isRestorable(mesh: MeshHandle): boolean {
    this.#alive();
    return this.#parked.has(mesh) && this.#host.presence(mesh) === "restorable";
  }

  /**
   * Meshes are out of the scene (removed here, or by an undo or a redo): they
   * leave the snapshot and whatever names them. Those undo or redo can bring
   * back are kept aside. Meshes that leave together keep their colourings by
   * each other, as the scene keeps their fields. `followed`: the store learns
   * it from the scene, after requests it has made meanwhile.
   */
  #leave(meshes: readonly MeshHandle[], followed: boolean): void {
    for (const mesh of meshes) {
      const entry = this.#meshes.get(mesh);
      if (entry === undefined) {
        continue;
      }
      this.#meshes.delete(mesh);
      this.#pendingDisplay.delete(entry);
      this.#dropFields.delete(entry);
      this.#inflightMeshes.delete(entry);
      this.#unindexMesh(entry);
      this.#dirtyMeshes.add(mesh);
      const display = `display:${entry.id}`;
      const field = entry.field === undefined ? undefined : `field:${entry.field.id}`;
      this.#host.forgetErrors((k) => k === display || k === field);
      if (this.#host.presence(mesh) === "restorable") {
        this.#parked.set(mesh, entry);
      }
    }
    for (const mesh of meshes) {
      this.#dropMesh(mesh, followed);
    }
  }

  /** A mesh that left is no longer selected, measured to, cut or grouped. */
  #dropMesh(mesh: MeshHandle, followed: boolean): void {
    if (this.#selection === mesh) {
      this.#selection = null;
    }
    for (const other of this.#meshes.values()) {
      this.#dropTarget(other, mesh, followed);
    }
    const without = (meshes: readonly MeshHandle[]): readonly MeshHandle[] =>
      meshes.includes(mesh) ? Object.freeze(meshes.filter((m) => m !== mesh)) : meshes;
    for (const s of this.#sections.values()) {
      const { applied, sent, desired } = s;
      if (followed && sent.meshes.includes(mesh) && !sameData(sent.meshes, applied.meshes)) {
        // Sent after the mesh had left (an undo in flight): it failed.
        delete s.inflight.meshes;
        s.sent = this.#withMeshes(s.sent, applied.meshes);
        s.retry = true;
        this.#pendingSections.add(s);
        this.#schedule();
      }
      s.applied = this.#withMeshes(s.applied, without(s.applied.meshes));
      s.sent = this.#withMeshes(s.sent, without(s.sent.meshes));
      s.desired = this.#withMeshes(s.desired, without(s.desired.meshes));
      if (s.applied !== applied || s.sent !== sent || s.desired !== desired) {
        this.#dirtySections.add(s.handle);
      }
      const inflight = s.inflight.meshes;
      if (inflight !== undefined) {
        inflight.value = without(inflight.value);
      }
    }
    for (const ge of this.#groups.values()) {
      const g = ge.group;
      if (!g.meshes.includes(mesh)) {
        continue;
      }
      const pairs = g.pairs;
      ge.group = Object.freeze({
        ...g,
        meshes: without(g.meshes),
        pairs:
          pairs === undefined || pairs === "all"
            ? pairs
            : Object.freeze(pairs.filter(([p, q]) => p !== mesh && q !== mesh)),
      });
      ge.given.delete(mesh);
      for (const [m, given] of ge.given) {
        // The members with other partners left were pruned above, as their
        // colourings were; a member left with none stops being coloured,
        // unless the app has coloured it since.
        const left = given === null ? null : withoutTarget(given, mesh);
        ge.given.set(m, left);
        if (left !== null && partnersOf(ge.group, m).length === 0) {
          this.#release(m, left);
          ge.given.set(m, null);
        }
      }
    }
  }

  /** `mesh` is no longer a target of `other`'s colouring and store-owned field. */
  #dropTarget(other: MeshEntry, mesh: MeshHandle, followed: boolean): void {
    // A colouring sent after the mesh had left (an undo in flight) failed.
    const unsure = followed && !sameData(other.sent, other.display.coloring);
    // A colouring measured to the mesh and others keeps the others.
    const prune = (d: DisplayState): DisplayState => {
      const c = withoutTarget(d.coloring, mesh);
      return c === d.coloring ? d : Object.freeze({ ...d, coloring: c });
    };
    const before = [other.display, other.desired, other.sent];
    other.display = prune(other.display);
    other.desired = prune(other.desired);
    other.sent = withoutTarget(other.sent, mesh);
    if (other.inflight !== undefined) {
      other.inflight.value = withoutTarget(other.inflight.value, mesh);
    }
    if (other.display !== before[0] || other.desired !== before[1] || other.sent !== before[2]) {
      this.#dirtyMeshes.add(other.handle);
    }
    const owned = other.field;
    if (owned === undefined || !owned.to.includes(mesh)) {
      return;
    }
    if (owned.to.length > 1 && unsure) {
      this.#startOver(other);
      this.#pendingDisplay.add(other);
      this.#dirtyMeshes.add(other.handle);
      this.#schedule();
      return;
    }
    if (owned.to.length > 1) {
      // The scene keeps the field without the mesh, and the colouring.
      const at = owned.to.indexOf(mesh);
      other.field = {
        ...owned,
        to: owned.to.filter((_, k) => k !== at),
        toIds: owned.toIds.filter((_, k) => k !== at),
      };
      // Re-derived, which also re-indexes it under its remaining targets' keys.
      this.#dirtyMeshes.add(other.handle);
      return;
    }
    // Gone from the scene with the mesh, and so is a colouring by it.
    const fieldKey = `field:${owned.id}`;
    this.#host.forgetErrors((k) => k === fieldKey);
    other.field = undefined;
    other.sent = null;
    other.inflight = undefined;
    this.#dirtyMeshes.add(other.handle);
    if (other.display.coloring !== null) {
      other.display = Object.freeze({ ...other.display, coloring: null });
    }
    if (other.desired.coloring !== null) {
      // The flush tries the rule again and reports why it cannot apply.
      this.#pendingDisplay.add(other);
      this.#schedule();
    }
  }

  /**
   * The colouring last sent for `entry` may never have applied: forgets it
   * (and its field), so that the next flush sends what is desired.
   */
  #startOver(entry: MeshEntry): void {
    entry.inflight = undefined;
    if (entry.sent === null) {
      entry.sent = entry.display.coloring;
      return;
    }
    entry.sent = null;
    try {
      this.#dropField(entry);
    } catch {
      // The scene no longer has the field.
    }
  }

  /**
   * A parked mesh is back in the scene: it comes back into the snapshot as
   * it was. The scene kept its own field and colouring; the colourings
   * measured to it and the sections that cut it are asked for again.
   */
  #comeBack(mesh: MeshHandle): void {
    const entry = this.#parked.get(mesh);
    if (entry === undefined) {
      return;
    }
    this.#parked.delete(mesh);
    this.#meshes.set(mesh, entry);
    this.#dirtyMeshes.add(mesh);
    if (entry.inflight !== undefined) {
      this.#inflightMeshes.add(entry);
    }
    this.#checkField(entry);
    // What its own colouring was measured to may be gone for good by now.
    const own = [entry.desired.coloring, entry.sent].flatMap((c) => (c === null ? [] : targetsOf(c.distanceTo)));
    for (const target of new Set([...own, ...(entry.field?.to ?? [])])) {
      if (this.#host.presence(target) !== "live") {
        this.#dropTarget(entry, target, true);
      }
    }
    if (!sameData(entry.sent, entry.display.coloring)) {
      // Sent while the mesh was on its way out (an undo in flight, say).
      this.#startOver(entry);
    }
    if (!sameData(entry.desired, entry.display) || !sameData(entry.desired.coloring, entry.sent)) {
      this.#pendingDisplay.add(entry);
      this.#schedule();
    }
    const live = (m: MeshHandle): boolean => this.#host.presence(m) === "live";
    for (const other of [...this.#meshes.values(), ...this.#parked.values()]) {
      const asked = other.asked;
      const to = asked === null ? [] : targetsOf(asked.distanceTo);
      if (asked === null || !to.includes(mesh)) {
        continue;
      }
      other.desired = Object.freeze({
        ...other.desired,
        coloring: to.every(live)
          ? asked
          : Object.freeze({ ...asked, distanceTo: Object.freeze(to.filter(live)) as readonly MeshHandle[] }),
      });
      if (this.#meshes.get(other.handle) === other) {
        this.#dirtyMeshes.add(other.handle);
        this.#pendingDisplay.add(other);
        this.#schedule();
      }
    }
    for (const s of this.#sections.values()) {
      if (s.asked.includes(mesh) && !s.desired.meshes.includes(mesh)) {
        s.desired = this.#withMeshes(s.desired, Object.freeze(s.asked.filter((m) => m === mesh || s.desired.meshes.includes(m))));
        this.#dirtySections.add(s.handle);
        this.#pendingSections.add(s);
        this.#schedule();
      }
    }
  }

  /**
   * After meshes moved: when the scene no longer has the store-owned field
   * as the store knows it (a target left and came back within one result,
   * or left before the mesh did), the next flush colours the mesh again.
   */
  #checkField(entry: MeshEntry): void {
    const field = entry.field;
    const left = field === undefined ? undefined : this.#host.fieldTargets(field.handle);
    if (field === undefined || left === undefined || (left !== null && left.length === field.to.length)) {
      return;
    }
    entry.sent = null;
    entry.inflight = undefined;
    entry.display = Object.freeze({ ...entry.display, coloring: null });
    this.#dirtyMeshes.add(entry.handle);
    if (left === null) {
      const key = `field:${field.id}`;
      this.#host.forgetErrors((k) => k === key);
      entry.field = undefined;
    } else {
      this.#dropField(entry);
    }
    if (this.#meshes.get(entry.handle) === entry) {
      this.#pendingDisplay.add(entry);
      this.#schedule();
    }
  }

  /** Follows a frame's change records: meshes undo or redo took out of the scene or brought back. */
  #followChanges(records: readonly MeshChange[]): void {
    const left = records.filter((c) => c.removed && this.#meshes.has(c.mesh)).map((c) => c.mesh);
    this.#leave(
      left.filter((m) => this.#host.presence(m) !== "live"),
      true,
    );
    for (const c of records) {
      if (!c.removed && this.#parked.has(c.mesh) && this.#host.presence(c.mesh) === "live") {
        this.#comeBack(c.mesh);
      }
    }
    this.#dropGone();
  }

  /** Follows the history at once, as a local scene applies it. */
  #followHistory(): void {
    if (this.mode === "local") {
      this.#followPresence();
    }
  }

  /** Follows where undoable adds and removals, their undo and redo moved meshes. */
  #followPresence(): void {
    this.#presenceSeen = this.#host.presenceVersion();
    this.#leave(
      [...this.#meshes.keys()].filter((m) => this.#host.presence(m) !== "live"),
      true,
    );
    for (const mesh of [...this.#parked.keys()]) {
      if (this.#host.presence(mesh) === "live") {
        this.#comeBack(mesh);
      }
    }
    for (const entry of this.#meshes.values()) {
      this.#checkField(entry);
    }
    for (const s of this.#sections.values()) {
      const cut = this.#host.sectionMeshes(s.handle);
      if (cut !== undefined && (cut.length !== s.sent.meshes.length || !cut.every((m) => s.sent.meshes.includes(m)))) {
        s.sent = this.#withMeshes(s.sent, Object.freeze([...cut]));
        this.#pendingSections.add(s);
        this.#schedule();
      }
    }
    this.#dropGone();
  }

  /** Forgets the parked meshes nothing can bring back any more. */
  #dropGone(): void {
    for (const mesh of [...this.#parked.keys()]) {
      if (this.#host.presence(mesh) === "gone") {
        this.#parked.delete(mesh);
      }
    }
  }

  /** `parts` with `meshes`, the same object when they are. */
  #withMeshes(parts: SectionParts, meshes: readonly MeshHandle[]): SectionParts {
    return meshes === parts.meshes ? parts : Object.freeze({ ...parts, meshes });
  }

  /** Sets a mesh's placement (one undo step). */
  setPlacement(mesh: MeshHandle, placement: PlacementInput): void {
    this.#alive();
    this.#host.setPlacement(mesh, placement);
    this.#update();
    this.#recordHistoryOp({ kind: "setPlacement", mesh });
  }

  /** Starts a drag of a mesh; see the scene's `drag()`. Ending or cancelling it updates the snapshot. */
  drag(mesh: MeshHandle): DragSession {
    this.#alive();
    const session = this.#host.scene.drag(mesh);
    const after = (): void => {
      if (!this.#disposed) {
        this.#update();
      }
    };
    return {
      move: (placement) => session.move(placement),
      get active() {
        return session.active;
      },
      end: () => {
        const wasActive = session.active;
        session.end();
        after();
        if (wasActive && !this.#disposed) {
          this.#recordHistoryOp({ kind: "drag", mesh });
        }
      },
      cancel: () => {
        session.cancel();
        after();
      },
    };
  }

  /** Edits a mesh's triangles (one undo step). */
  edit(mesh: MeshHandle, ops: readonly EditOp[]): Promise<EditResult> {
    this.#alive();
    const settled = this.#settled(this.#host.edit(mesh, ops));
    this.#recordHistoryOp({ kind: "edit", mesh, ops: Object.freeze([...ops]) });
    return settled;
  }

  /** Repairs a mesh (one undo step). */
  repair(mesh: MeshHandle, request: AutoRepairRequest): Promise<AutoRepairReport>;
  repair<const O extends RepairOp>(mesh: MeshHandle, op: O): Promise<RepairReportOf<O>>;
  repair<const O extends readonly RepairOp[]>(
    mesh: MeshHandle,
    ops: O,
  ): Promise<{ -readonly [K in keyof O]: RepairReportOf<O[K]> }>;
  repair(mesh: MeshHandle, op: RepairOp | readonly RepairOp[]): Promise<RepairReport | RepairReport[]>;
  repair(
    mesh: MeshHandle,
    op: RepairOp | readonly RepairOp[] | AutoRepairRequest,
  ): Promise<RepairReport | RepairReport[] | AutoRepairReport> {
    this.#alive();
    const settled = this.#settled(this.#host.repair(mesh, op as RepairOp));
    this.#recordHistoryOp({ kind: "repair", mesh, op: Array.isArray(op) ? Object.freeze([...op]) : op });
    return settled;
  }

  /** Sculpts a mesh (`Scene.sculpt`), updating the snapshot when it settles. */
  sculpt<const O extends SculptOp>(mesh: MeshHandle, op: O): Promise<SculptReportOf<O>>;
  sculpt<const O extends readonly SculptOp[]>(
    mesh: MeshHandle,
    ops: O,
  ): Promise<{ -readonly [K in keyof O]: SculptReportOf<O[K]> }>;
  sculpt(mesh: MeshHandle, op: SculptOp | readonly SculptOp[]): Promise<SculptReport | SculptReport[]>;
  sculpt(mesh: MeshHandle, op: SculptOp | readonly SculptOp[]): Promise<SculptReport | SculptReport[]> {
    this.#alive();
    const settled = this.#settled(this.#host.sculpt(mesh, op));
    this.#recordHistoryOp({ kind: "sculpt", mesh, op: Array.isArray(op) ? Object.freeze([...op]) : op });
    return settled;
  }

  /**
   * Live triangle-used vertex ids of `mesh` inside the closed local-space
   * sphere `(center, radius)`, in ascending order; see `Scene.verticesInSphere`.
   */
  verticesInSphere(mesh: MeshHandle, center: Readonly<Vec3>, radius: number): Promise<Uint32Array> {
    if (this.#disposed) {
      return Promise.reject(invalid("the store is disposed"));
    }
    return this.#host.verticesInSphere(mesh, center, radius);
  }

  /** Refreshes now (a synchronous host has applied the call) and once the promise settles. */
  #settled<T>(p: Promise<T>): Promise<T> {
    this.#update();
    const after = (): void => {
      if (!this.#disposed) {
        this.#update();
      }
    };
    return p.then(
      (v) => {
        after();
        return v;
      },
      (e: unknown) => {
        after();
        throw e;
      },
    );
  }

  // ---- History ----

  /**
   * Undoes the latest step. A mesh the step added undoably leaves the
   * snapshot and one it removed undoably comes back: at once on a local
   * scene, with the frame that delivers the result on a Worker scene.
   */
  undo(): void {
    this.#alive();
    const canUndo = this.#host.canUndo();
    this.#forgetStep();
    this.#inHistoryJump = true;
    try {
      this.#host.undo();
      this.#historyRev = this.#changeRev = this.#host.latestRev();
      this.#followHistory();
      this.#update();
    } finally {
      this.#inHistoryJump = false;
    }
    if (canUndo) {
      this.#emitHistory({ type: "undo" });
    }
  }

  /** Redoes the latest undone step; meshes follow as for {@link undo}. */
  redo(): void {
    this.#alive();
    const canRedo = this.#host.canRedo();
    this.#forgetStep();
    this.#inHistoryJump = true;
    try {
      this.#host.redo();
      this.#historyRev = this.#changeRev = this.#host.latestRev();
      this.#followHistory();
      this.#update();
    } finally {
      this.#inHistoryJump = false;
    }
    if (canRedo) {
      this.#emitHistory({ type: "redo" });
    }
  }

  /**
   * Opens a nested transaction step; edits/repairs/placements coalesce until
   * {@link endStep}. Optional `meta` attaches a caller-supplied label/detail
   * to the committed history event (outermost or first non-empty meta wins).
   */
  beginStep(meta?: HistoryStepMeta): void {
    this.#alive();
    this.#host.beginStep();
    this.#clearInFlight = false;
    if (this.#stepDepth === 0) {
      this.#stepSkipEmpty = meta?.skipEmpty === true;
    }
    this.#stepDepth += 1;
    const normalized = normalizeMeta(meta);
    if (normalized !== undefined && this.#stepMeta === undefined) {
      this.#stepMeta = normalized;
    }
    this.#update();
  }

  /** Commits one level of the open step transaction. Throws `STEP_NOT_OPEN` when none is open. */
  endStep(): void {
    this.#alive();
    const result = this.#host.endStep();
    let commit: { operations: readonly HistoryOperation[]; meta?: HistoryStepMeta } | undefined;
    if (this.#stepDepth > 0) {
      this.#stepDepth -= 1;
      if (this.#stepDepth === 0) {
        const ops = this.#stepOps;
        const meta = this.#stepMeta;
        const skipEmpty = this.#stepSkipEmpty;
        this.#forgetStep();
        this.#historyRev = this.#host.latestRev();
        if (skipEmpty) {
          if (result !== undefined && "pendingRev" in result) {
            this.#pendingStepCommits.push({
              rev: result.pendingRev,
              operations: Object.freeze(ops),
              ...(meta === undefined ? {} : { meta }),
            });
          } else if (result?.committed === true) {
            commit = meta === undefined ? { operations: Object.freeze(ops) } : { operations: Object.freeze(ops), meta };
          }
        } else if (ops.length > 0 || meta !== undefined) {
          commit = meta === undefined ? { operations: Object.freeze(ops) } : { operations: Object.freeze(ops), meta };
        }
      }
    }
    this.#update();
    if (commit !== undefined) {
      this.#emitHistory({ type: "commit", ...commit });
    }
  }

  /**
   * Whether the scene has yet to answer the latest step end, step cancel, undo
   * or redo. Until it does, `undoCount` and `redoCount` are those from before
   * it, and a `skipEmpty` step has not sent its `commit`. Always `false` on a
   * local scene. {@link settleStep} waits for the answer.
   */
  get stepPending(): boolean {
    return !this.#disposed && !this.#host.isAnswered(this.#historyRev);
  }

  /**
   * Whether the scene has yet to show the latest change, undo, redo or step
   * cancel. Until the Worker answers, its `placement()`, `matrix4()` and views
   * are those from before it, and what is worked out from them would undo it.
   * Always `false` on a local scene. A drag and a removal show at once, and the
   * promise of an edit or a repair resolves when it shows. {@link settleStep}
   * waits for the answer.
   */
  get changePending(): boolean {
    return !this.#disposed && !this.#host.isAnswered(this.#changeRev);
  }

  /**
   * Resolves once the scene has answered the latest step end, step cancel, undo
   * and redo: the commit of a `skipEmpty` step was sent (or dropped, when the
   * step changed nothing), the snapshot's `undoCount` and `redoCount` are the
   * new ones, and the scene shows every change made before. Resolves immediately
   * when nothing is awaited (always, on a local scene: see {@link stepPending}
   * and {@link changePending}), and also resolves cleanly if `clearHistory()`,
   * `restart()`, or `dispose()` runs while awaiting.
   */
  settleStep(): Promise<void> {
    if (!this.stepPending && !this.changePending) {
      return Promise.resolve();
    }
    const targetRev = Math.max(this.#historyRev, this.#changeRev);
    return new Promise<void>((resolve) => {
      const done = (): void => {
        this.#stepWaiters.delete(done);
        resolve();
      };
      this.#stepWaiters.add(done);
      void this.#host.flushStep(targetRev).then(done, done);
    });
  }

  /** Reverts and discards the active step transaction, however deeply nested. */
  cancelStep(): void {
    this.#alive();
    this.#host.cancelStep();
    this.#historyRev = this.#changeRev = this.#host.latestRev();
    this.#forgetStep();
    this.#followHistory();
    this.#update();
    this.#emitHistory({ type: "cancel" });
  }

  /** Closes any open step and clears every undo and redo step. */
  clearHistory(): void {
    this.#alive();
    this.#host.clearHistory();
    this.#forgetStep();
    this.#forgetAnswers();
    this.#historyWasNonEmpty = false;
    this.#historyCleared = false;
    this.#clearInFlight = this.mode === "worker";
    this.#followHistory();
    this.#update();
    this.#emitHistory({ type: "clear" });
  }

  #handleStepEnded(event: { rev: number; committed: boolean }): void {
    if (this.#disposed) {
      return;
    }
    const idx = this.#pendingStepCommits.findIndex((p) => p.rev === event.rev);
    if (idx === -1) {
      return;
    }
    const [pending] = this.#pendingStepCommits.splice(idx, 1);
    if (!event.committed) {
      return;
    }
    this.#update();
    const commit =
      pending.meta === undefined
        ? { operations: pending.operations }
        : { operations: pending.operations, meta: pending.meta };
    this.#emitHistory({ type: "commit", ...commit });
  }

  /** The open step, if any, is no more: what is recorded from here on is outside it. */
  #forgetStep(): void {
    this.#stepDepth = 0;
    this.#stepOps = [];
    this.#stepMeta = undefined;
    this.#stepSkipEmpty = false;
  }

  /** The answers under way no longer matter: drops their commits and lets {@link settleStep} go. */
  #forgetAnswers(): void {
    this.#pendingStepCommits.length = 0;
    this.#historyRev = 0;
    for (const done of [...this.#stepWaiters]) {
      done();
    }
  }

  /**
   * Records an entry of the application's own in the undo history, in order
   * with mesh edits: see the scene's `recordEntry`. The snapshot read in its
   * `undo` and `redo` has the meshes as the step left them. On a Worker scene
   * they run when the result arrives.
   *
   * @example
   * ```ts
   * const before = curves;
   * curves = [...curves, curve];
   * store.recordEntry({
   *   undo: () => (curves = before),
   *   redo: () => (curves = [...before, curve]),
   *   bytes: curve.points.byteLength,
   * });
   * ```
   */
  recordEntry(entry: HistoryEntry): void {
    this.#alive();
    const { bytes, coalesce } = checkHistoryEntry(entry);
    this.#host.recordEntry({
      undo: () => {
        this.#catchUp();
        entry.undo();
      },
      redo: () => {
        this.#catchUp();
        entry.redo();
      },
      drop: () => entry.drop?.(),
      bytes,
      ...(coalesce === undefined ? {} : { coalesce }),
    });
    this.#update();
    this.#recordHistoryOp({ kind: "entry" });
  }

  /** The scene has undone or redone a step and calls the application: the snapshot follows first. */
  #catchUp(): void {
    if (this.#disposed) {
      return;
    }
    if (this.mode === "local" || this.#host.presenceVersion() !== this.#presenceSeen) {
      this.#followPresence();
    }
    this.#stale = true;
    this.#queueUpdate();
  }

  /** The most bytes the undo history may hold: 256 MiB unless it was set. */
  get historyBudget(): number {
    return this.#host.historyBudget();
  }

  /**
   * Changes the most bytes the undo history may hold. A smaller budget is met
   * at once, the oldest steps first; a mesh only a dropped step could bring
   * back is gone for good.
   *
   * @throws `INVALID_ARGUMENT` for anything but a number, 0 or more.
   */
  setHistoryBudget(bytes: number): void {
    this.#alive();
    this.#host.setHistoryBudget(bytes);
    this.#followHistory();
    this.#update();
  }

  /**
   * Registers a listener called with each step the history could not keep,
   * since it is larger than the whole budget: an action that is permanent, or
   * one just undone that cannot be redone; see the scene's `onPermanent`.
   * Returns the function that removes it.
   *
   * @example
   * ```ts
   * store.onPermanent(({ lost, gone }) => {
   *   if (lost === "undo" && gone.includes(mesh)) {
   *     notify("Removed for good: it is larger than the undo memory.");
   *   }
   * });
   * ```
   */
  onPermanent(listener: PermanentListener): () => void {
    return this.#host.onPermanent(listener);
  }

  /**
   * Registers a listener for history lifecycle events (`commit`, `undo`,
   * `redo`, `cancel`, `clear`). Returns the function that removes it.
   * A listener that throws does not stop the others nor the action that
   * triggered it: its error is reported with `reportError`.
   */
  onHistory(listener: HistoryListener): () => void {
    if (this.#disposed) {
      return () => {};
    }
    this.#historyListeners.add(listener);
    return () => {
      this.#historyListeners.delete(listener);
    };
  }

  #recordHistoryOp(op: HistoryOperation): void {
    this.#clearInFlight = false;
    if (op.kind !== "entry" && op.kind !== "drag" && op.kind !== "removeMesh") {
      this.#changeRev = this.#host.latestRev();
    }
    const frozenOp = Object.freeze(op);
    if (this.#stepDepth > 0) {
      this.#stepOps.push(frozenOp);
      return;
    }
    this.#emitHistory({ type: "commit", operations: Object.freeze([frozenOp]) });
  }

  #emitHistory(event: HistoryEvent): void {
    if (this.#disposed || this.#historyListeners.size === 0) {
      return;
    }
    const frozen = Object.freeze(event);
    for (const listener of [...this.#historyListeners]) {
      try {
        listener(frozen);
      } catch (error) {
        reportListenerError(error);
      }
    }
  }

  // ---- Display ----

  /**
   * Changes how a mesh is shown. `desired` changes at once; `display` follows
   * at the next `commitFrame()` (or a microtask without a frame loop). A
   * patch equal to the current request changes nothing.
   *
   * A `coloring` colours the mesh by distance to `distanceTo` (one mesh or
   * several) through a field the store owns (one per mesh, named
   * `fast-mesh-store:<n>`, kept while colouring is off and replaced only
   * when the set of meshes in `distanceTo`, `maxDistance` or `sign`
   * changes). `display.coloring` is the colouring
   * last applied: on a Worker scene, once its `display:` request is ready.
   *
   * @throws `UNKNOWN_MESH` for a mesh not in the store, `INVALID_ARGUMENT` for a bad value.
   */
  setDisplay(mesh: MeshHandle, patch: Partial<DisplayState>): void {
    this.#alive();
    const entry = this.#mesh(mesh);
    const next: DisplayState = { ...entry.desired };
    if (patch.opacity !== undefined) {
      const o = patch.opacity;
      if (typeof o !== "number" || !(o >= 0 && o <= 1)) {
        throw invalid("opacity must be a number in [0, 1]");
      }
      next.opacity = o;
    }
    if (patch.visible !== undefined) {
      if (typeof patch.visible !== "boolean") {
        throw invalid("visible must be a boolean");
      }
      next.visible = patch.visible;
    }
    if (patch.coloring !== undefined) {
      if (patch.coloring !== null && typeof patch.coloring !== "object") {
        throw invalid("coloring must be an object or null");
      }
      if (!sameData(patch.coloring, entry.desired.coloring)) {
        next.coloring = frozenCopy(patch.coloring);
      }
      entry.asked = next.coloring;
    }
    if (
      next.opacity === entry.desired.opacity &&
      next.visible === entry.desired.visible &&
      next.coloring === entry.desired.coloring
    ) {
      return;
    }
    entry.desired = Object.freeze(next);
    this.#pendingDisplay.add(entry);
    this.#dirtyMeshes.add(mesh);
    this.#schedule();
    this.#update();
  }

  // ---- Contact groups ----

  /**
   * Sets contact group `id`, or removes it with `null`. Every member is
   * coloured by `group.coloring` with its partners (the members it is paired
   * with) as `distanceTo`, through one field per member measured to all of
   * its partners: each vertex shows the smallest signed distance over them
   * (the nearest surface, or the deepest penetration). Moving a member then
   * recomputes only its own field and those of its partners. A member
   * without partners shows no colouring.
   *
   * Members are coloured through {@link setDisplay}, so `desired` and
   * `display` show the colourings (groups themselves are not in the
   * snapshot). Setting the group colours every member, overriding a
   * colouring the app gave it. A member's later `setDisplay` colouring
   * overrides the group's: the group then leaves that member alone when it
   * shrinks, is removed, or loses a mesh, until it is set again. Members
   * dropped from the group, or all of them when it is removed, stop being
   * coloured, and their store-owned fields are removed (not kept for later,
   * as `setDisplay` keeps them). A removed mesh leaves its groups (and their
   * pairs); a member left without partners stops being coloured.
   *
   * @throws `UNKNOWN_MESH` for a mesh not in the store; `INVALID_ARGUMENT`
   *   for a mesh listed twice, a mesh already in another group, a pair that
   *   is not two different members, or a bad colouring (`maxDistance`,
   *   `range`, `map` or `sign`; checked here rather than at the flush).
   */
  setContactGroup(id: string, group: ContactGroup | null): void {
    this.#alive();
    if (typeof id !== "string") {
      throw invalid("a contact group id must be a string");
    }
    const old = this.#groups.get(id);
    if (group === null) {
      if (old !== undefined) {
        this.#groups.delete(id);
        for (const [m, given] of old.given) {
          this.#release(m, given);
        }
      }
      return;
    }
    if (typeof group !== "object" || !Array.isArray(group.meshes)) {
      throw invalid("a contact group needs a list of meshes");
    }
    const meshes: readonly MeshHandle[] = group.meshes;
    meshes.forEach((m, k) => {
      this.#mesh(m);
      if (meshes.indexOf(m) !== k) {
        throw invalid("a contact group lists a mesh twice");
      }
      for (const [other, g] of this.#groups) {
        if (other !== id && g.group.meshes.includes(m)) {
          throw invalid(`a mesh is already in contact group "${other}"`);
        }
      }
    });
    const pairs = group.pairs;
    if (pairs !== undefined && pairs !== "all") {
      if (!Array.isArray(pairs)) {
        throw invalid('pairs must be a list of mesh pairs or "all"');
      }
      for (const pair of pairs) {
        if (!Array.isArray(pair) || pair.length !== 2 || pair[0] === pair[1]) {
          throw invalid("a pair needs two different meshes");
        }
        if (!meshes.includes(pair[0]) || !meshes.includes(pair[1])) {
          throw invalid("a pair's meshes must be members of the group");
        }
      }
    }
    checkGroupColoring(group.coloring);
    const next: ContactGroup = frozenCopy({ meshes, pairs, coloring: group.coloring });
    const given = new Map<MeshHandle, DistanceColoring | null>();
    for (const [m, was] of old?.given ?? []) {
      if (!next.meshes.includes(m)) {
        this.#release(m, was);
      }
    }
    this.#groups.set(id, { group: next, given });
    for (const m of next.meshes) {
      const partners = partnersOf(next, m);
      if (partners.length === 0) {
        this.#release(m, this.#mesh(m).desired.coloring);
        given.set(m, null);
      } else {
        this.setDisplay(m, { coloring: { ...next.coloring, distanceTo: partners } });
        given.set(m, this.#mesh(m).desired.coloring);
      }
    }
  }

  /**
   * Uncolours member `m` of a contact group, and has the next flush remove
   * its owned field, when its requested colouring is still `given` (the
   * one the group gave it): a colouring the app set since is left alone.
   */
  #release(m: MeshHandle, given: DistanceColoring | null): void {
    const entry = this.#meshes.get(m);
    if (entry === undefined || !sameData(entry.desired.coloring, given)) {
      return;
    }
    this.#dropFields.add(entry);
    this.#pendingDisplay.add(entry);
    this.setDisplay(m, { coloring: null });
    this.#schedule();
  }

  /** Removes `entry`'s owned field (and so a colouring by it), if any. */
  #dropField(entry: MeshEntry): void {
    const field = entry.field;
    if (field === undefined) {
      return;
    }
    entry.field = undefined;
    this.#dirtyMeshes.add(entry.handle);
    const fieldKey = `field:${field.id}`;
    this.#host.forgetErrors((k) => k === fieldKey);
    this.#host.removeField(field.handle);
  }

  /**
   * The targets of the store-owned field behind the mesh's colouring (the
   * one last sent to the scene), in the field's order: the order its
   * nearest-target indices (`Scene.fieldNearest`,
   * `WorkerScene.fetchFieldNearest`) refer to. That is ascending scene id,
   * not the order of `distanceTo` or of a contact group's members. A target
   * removed since leaves the list, as it leaves the field. Frozen; `null`
   * when the mesh has no colouring.
   *
   * @throws `UNKNOWN_MESH` for a mesh not in the store; `INVALID_ARGUMENT`
   *   once the store is disposed.
   */
  coloringTargets(mesh: MeshHandle): readonly MeshHandle[] | null {
    this.#alive();
    const entry = this.#mesh(mesh);
    return entry.sent === null || entry.field === undefined ? null : entry.field.to;
  }

  /**
   * The values of the store-owned field behind the mesh's colouring (the one
   * last sent to the scene), one per vertex slot, as of the field's last
   * update: a copy the caller owns. `null` when the mesh has no colouring.
   * On a Worker scene the request is ordered after the calls made before
   * it, so it reads the colouring last flushed. Never a history step.
   *
   * Rejects with `UNKNOWN_MESH` for a mesh not in the store, and
   * `INVALID_ARGUMENT` once the store is disposed.
   */
  fetchColoringValues(mesh: MeshHandle): Promise<Float32Array | null> {
    return new Promise<Float32Array | null>((resolve) => {
      this.#alive();
      const entry = this.#mesh(mesh);
      const field = entry.field;
      resolve(entry.sent === null || field === undefined ? null : this.#host.fieldValues(field.handle));
    });
  }

  // ---- Sections ----

  /** Adds a plane section and returns its handle at once. */
  addSection(desc: SectionDesc): SectionHandle {
    this.#alive();
    const handle = this.#host.addSection(desc);
    const parts: SectionParts = frozenCopy({ plane: desc.plane, meshes: desc.meshes, fill: desc.fill ?? false });
    this.#sections.set(handle, {
      handle,
      id: this.#host.idOf(handle),
      applied: parts,
      desired: parts,
      asked: parts.meshes,
      sent: parts,
      inflight: {},
    });
    this.#dirtySections.add(handle);
    this.#update();
    return handle;
  }

  /**
   * Changes a section's plane, meshes or fill. `desired` changes at once;
   * the section follows at the next `commitFrame()` (or a microtask without
   * a frame loop), each aspect set only when it changed, the last value
   * per frame winning.
   *
   * @throws `UNKNOWN_SECTION` for a section not in the store.
   */
  setSection(section: SectionHandle, patch: SectionPatch): void {
    this.#alive();
    const entry = this.#section(section);
    const next: SectionParts = { ...entry.desired };
    if (patch.plane !== undefined && !sameData(patch.plane, next.plane)) {
      next.plane = frozenCopy(patch.plane as SectionPlane);
    }
    if (patch.meshes !== undefined) {
      if (!sameData(patch.meshes, next.meshes)) {
        next.meshes = frozenCopy(patch.meshes);
      }
      entry.asked = next.meshes;
    }
    if (patch.fill !== undefined) {
      if (typeof patch.fill !== "boolean") {
        throw invalid("fill must be a boolean");
      }
      next.fill = patch.fill;
    }
    if (next.plane === entry.desired.plane && next.meshes === entry.desired.meshes && next.fill === entry.desired.fill) {
      return;
    }
    entry.desired = Object.freeze(next);
    this.#pendingSections.add(entry);
    this.#dirtySections.add(section);
    this.#schedule();
    this.#update();
  }

  /** Removes a section; it leaves the snapshot at once. */
  removeSection(section: SectionHandle): void {
    this.#alive();
    this.#host.removeSection(section);
    const entry = this.#sections.get(section);
    if (entry !== undefined) {
      this.#sections.delete(section);
      this.#pendingSections.delete(entry);
      this.#inflightSections.delete(entry);
      this.#unindexSection(entry);
      this.#dirtySections.add(section);
      const own = `section:${entry.id}`;
      this.#host.forgetErrors((k) => k === own || k.startsWith(`${own}:`));
    }
    this.#update();
  }

  // ---- Selection ----

  /**
   * Selects a mesh, or nothing with `null`. UI state only: the scene never sees it.
   *
   * @throws `UNKNOWN_MESH` for a mesh not in the store.
   */
  select(mesh: MeshHandle | null): void {
    this.#alive();
    if (mesh !== null) {
      this.#mesh(mesh);
    }
    this.#selection = mesh;
    this.#update();
  }

  // ---- Lifecycle ----

  /**
   * Restarts the Worker scene (see `WorkerScene.restart()`). An open step goes
   * with the history, so a `clear` event is sent at once. Rejects with
   * `INVALID_ARGUMENT` on a local (synchronous) scene.
   */
  restart(): Promise<void> {
    if (this.#disposed) {
      return Promise.reject(invalid("the store is disposed"));
    }
    const before = this.#host.latestRev();
    const restarted = this.#host.restart();
    if (this.#host.latestRev() !== before) {
      // It began (a second call during one, or a refused one, sends nothing).
      this.#forgetStep();
      this.#forgetAnswers();
      this.#historyWasNonEmpty = false;
      this.#historyCleared = false;
      this.#update();
      this.#emitHistory({ type: "clear" });
    }
    // The scene replays what it was sent (its fields, colourings and
    // sections), so nothing is sent again here. What was sent and not yet
    // applied (pending, or failed by the poisoning) settles with the replay,
    // whose requests now hold those keys: wait for them.
    for (const entry of this.#meshes.values()) {
      if (!sameData(entry.display.coloring, entry.sent)) {
        entry.inflight = { value: entry.sent, rev: this.#host.status(`display:${entry.id}`).revision };
        this.#inflightMeshes.add(entry);
      }
    }
    for (const entry of this.#sections.values()) {
      for (const a of ASPECTS) {
        if (!sameData(entry.applied[a], entry.sent[a])) {
          this.#arm(entry, a, entry.sent[a]);
        }
      }
    }
    return this.#settled(restarted);
  }

  /**
   * Removes the distance fields the store owns (`fast-mesh-store:<n>`, and
   * so the colourings by them) and stops listening to the scene. The rest of
   * the scene is left as it is (it is the app's). On a Worker scene the
   * removals are queued like any call, and sent with the scene's next
   * `commitFrame()`; errors from a scene that can no longer take them (a
   * poisoned Worker scene, for one) are ignored. Later actions throw
   * `INVALID_ARGUMENT`; the last snapshot stays readable.
   */
  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    for (const entry of this.#meshes.values()) {
      const field = entry.field;
      if (field === undefined) {
        continue;
      }
      entry.field = undefined;
      try {
        this.#host.removeField(field.handle);
      } catch {
        // A scene that can no longer take it (a poisoned or terminated
        // Worker scene, a freed Scene): nothing left to clean up there.
      }
    }
    for (const off of this.#unsubscribe.splice(0)) {
      off();
    }
    this.#pendingDisplay.clear();
    this.#pendingSections.clear();
    this.#parked.clear();
    this.#historyListeners.clear();
    this.#forgetStep();
    this.#forgetAnswers();
    this.#historyCleared = false;
  }

  // ---- Internals ----

  #alive(): void {
    if (this.#disposed) {
      throw invalid("the store is disposed");
    }
  }

  #mesh(mesh: MeshHandle): MeshEntry {
    const entry = this.#meshes.get(mesh);
    if (entry === undefined) {
      throw new FastMeshError("UNKNOWN_MESH", "the mesh is not in the store (removed, or not added through it)");
    }
    return entry;
  }

  #section(section: SectionHandle): SectionEntry {
    const entry = this.#sections.get(section);
    if (entry === undefined) {
      throw new FastMeshError("UNKNOWN_SECTION", "the section is not in the store (removed, or not added through it)");
    }
    return entry;
  }

  /** Without a frame loop, flushes on a microtask; with one, the next `commitFrame()` does. */
  #schedule(): void {
    if (this.#frameLoop || this.#flushQueued) {
      return;
    }
    this.#flushQueued = true;
    queueMicrotask(() => {
      this.#flushQueued = false;
      if (this.#disposed || this.#frameLoop) {
        return;
      }
      this.#flush();
      this.#update();
    });
  }

  /**
   * Applies the declarative changes made since the last flush, the latest
   * value of each. Never throws: a scene call that fails puts its key (and
   * so the mesh or section) in `"error"`.
   */
  #flush(): void {
    for (const entry of this.#pendingDisplay) {
      // Its pending state ends here, whatever the flush does.
      this.#dirtyMeshes.add(entry.handle);
      const d = entry.display;
      const want = entry.desired;
      if (d.opacity !== want.opacity || d.visible !== want.visible) {
        entry.display = Object.freeze({ ...d, opacity: want.opacity, visible: want.visible });
      }
      this.#flushColoring(entry);
    }
    this.#pendingDisplay.clear();
    for (const entry of this.#pendingSections) {
      this.#dirtySections.add(entry.handle);
      this.#flushSection(entry);
    }
    this.#pendingSections.clear();
  }

  /**
   * Sends a mesh's desired colouring when it differs from the one sent:
   * resolves its owned field (reused, or replaced when its key changed),
   * then sets the colour rule. Under the `display:` key, so a call that
   * throws sets that key's error (and one that succeeds clears it).
   */
  #flushColoring(entry: MeshEntry): void {
    const key = `display:${entry.id}`;
    const want = entry.desired.coloring;
    // A contact group uncoloured it: its field goes too.
    const drop = this.#dropFields.delete(entry) && want === null;
    try {
      this.#host.track(key, () => {
        // Nothing to send, unless an earlier colouring failed in the scene
        // and holds the key in error.
        if (sameData(want, entry.sent) && (want !== null || this.#host.status(key).status !== "error")) {
          if (drop) {
            this.#dropField(entry);
          }
          return;
        }
        if (want === null) {
          // The field is kept (colouring back on with the same key reuses
          // it), unless a contact group let the mesh go.
          this.#host.setColoring(entry.handle, null);
          if (drop) {
            this.#dropField(entry);
          }
        } else {
          const field = this.#ownedField(entry, want, key);
          this.#host.setColoring(entry.handle, colorRule(field.handle, want));
        }
        entry.sent = want;
        entry.inflight = { value: want, rev: this.#host.status(key).revision };
        this.#inflightMeshes.add(entry);
      });
    } catch {
      // Reported through the key's status. A colouring the scene no longer
      // has (its field replaced before the failing call) is not shown.
      if (entry.sent === null && entry.display.coloring !== null) {
        entry.inflight = undefined;
        entry.display = Object.freeze({ ...entry.display, coloring: null });
      }
    }
  }

  /** The field for colouring `entry` by `want`: the owned one when its key matches, else a new one (replacing it). */
  #ownedField(entry: MeshEntry, want: DistanceColoring, key: string): OwnedField {
    const sign: SignMode = want.sign ?? "auto";
    // The targets as a set: by ascending id (ids unknown to the scene last).
    const order = (m: MeshHandle): number => this.#idOf(m) ?? Number.POSITIVE_INFINITY;
    const to = [...targetsOf(want.distanceTo)].sort((a, b) => order(a) - order(b));
    const old = entry.field;
    if (
      old !== undefined &&
      old.to.length === to.length &&
      old.to.every((m, k) => m === to[k]) &&
      Object.is(old.maxDistance, want.maxDistance) &&
      old.sign === sign
    ) {
      return old;
    }
    if (old !== undefined) {
      entry.field = undefined;
      // Removing the field also removes the colouring by it.
      entry.sent = null;
      this.#host.removeField(old.handle);
    }
    const handle = this.#host.addField(
      {
        name: `fast-mesh-store:${++this.#fieldCount}`,
        on: entry.handle,
        to,
        maxDistance: want.maxDistance,
        sign,
      },
      key,
    );
    const field: OwnedField = {
      handle,
      id: this.#host.idOf(handle),
      to: Object.freeze(to),
      toIds: Object.freeze(to.map((m) => this.#idOf(m))),
      maxDistance: want.maxDistance,
      sign,
    };
    entry.field = field;
    return field;
  }

  /**
   * A mesh's id in status keys, whether or not the store tracks it (a mesh
   * added straight to the scene); `undefined` for one the scene no longer
   * knows (removed).
   */
  #idOf(mesh: MeshHandle): number | undefined {
    try {
      return this.#host.idOf(mesh);
    } catch {
      return undefined;
    }
  }

  /** Sends each aspect of a section whose desired value differs from the one sent, under its own key. */
  #flushSection(entry: SectionEntry): void {
    const retry = entry.retry === true;
    entry.retry = undefined;
    for (const a of ASPECTS) {
      const want = entry.desired[a];
      if (sameData(want, entry.sent[a]) && !(retry && a === "meshes")) {
        continue;
      }
      try {
        this.#host.track(`section:${entry.id}:${a}`, () => {
          if (a === "plane") {
            this.#host.setSectionPlane(entry.handle, want as SectionPlane);
          } else if (a === "meshes") {
            this.#host.setSectionMeshes(entry.handle, want as readonly MeshHandle[]);
          } else {
            this.#host.setSectionFill(entry.handle, want as boolean);
          }
        });
      } catch {
        // Reported through the key's status.
        continue;
      }
      entry.sent = Object.freeze({ ...entry.sent, [a]: want });
      this.#arm(entry, a, want);
    }
  }

  /** Waits for the request now holding the key of a section's aspect, to apply `value`. */
  #arm<A extends Aspect>(entry: SectionEntry, a: A, value: SectionParts[A]): void {
    (entry.inflight as Record<Aspect, InFlight<unknown>>)[a] = {
      value,
      rev: this.#host.status(`section:${entry.id}:${a}`).revision,
    };
    this.#inflightSections.add(entry);
  }

  /**
   * Whether the request awaited under `key` is done: `"ready"` (apply it),
   * `"error"` (drop it), or `undefined` while it is pending.
   */
  #outcome(key: string, wait: InFlight<unknown>): "ready" | "error" | undefined {
    const s = this.#host.status(key);
    if (s.revision < wait.rev) {
      return undefined;
    }
    return s.status === "ready" ? "ready" : s.status === "error" ? "error" : undefined;
  }

  /**
   * Applies the colouring and section aspects whose requests are done, and
   * marks the states that change dirty. Only the entries that may have one
   * in flight are visited (all of them under the test-only full refresh).
   */
  #applyDone(): void {
    for (const entry of this.#fullRefresh ? [...this.#meshes.values()] : this.#inflightMeshes) {
      const wait = entry.inflight;
      if (wait === undefined) {
        this.#inflightMeshes.delete(entry);
        continue;
      }
      const done = this.#outcome(`display:${entry.id}`, wait);
      if (done !== undefined) {
        entry.inflight = undefined;
        this.#inflightMeshes.delete(entry);
        if (done === "ready" && entry.display.coloring !== wait.value) {
          entry.display = Object.freeze({ ...entry.display, coloring: wait.value });
          this.#dirtyMeshes.add(entry.handle);
        }
      }
    }
    for (const entry of this.#fullRefresh ? [...this.#sections.values()] : this.#inflightSections) {
      let waiting = false;
      for (const a of ASPECTS) {
        const wait = entry.inflight[a];
        if (wait === undefined) {
          continue;
        }
        const done = this.#outcome(`section:${entry.id}:${a}`, wait);
        if (done === undefined) {
          waiting = true;
          continue;
        }
        delete entry.inflight[a];
        if (done === "ready" && entry.applied[a] !== wait.value) {
          entry.applied = Object.freeze({ ...entry.applied, [a]: wait.value });
          this.#dirtySections.add(entry.handle);
        }
      }
      if (!waiting) {
        this.#inflightSections.delete(entry);
      }
    }
  }

  #key(key: string): Combined {
    const s = this.#host.status(key);
    return s.status === "error" ? { status: "error", error: s.error } : { status: s.status };
  }

  /**
   * The status of a state from its own keys (all of their status, errors
   * included) and the keys it depends on, which only add `"computing"`:
   * their errors belong to the requests that made them (a failed edit
   * rejects its promise) and are ignored here. `history` is a dependent key
   * of every state. `pending` (a request waiting for the next flush that
   * differs from what was sent) also makes it `"computing"`.
   */
  #status(own: readonly string[], dependent: readonly string[], pending: boolean): Combined {
    const parts = own.map((k) => this.#key(k));
    if (
      pending ||
      dependent.some((k) => this.#host.status(k).status === "computing") ||
      this.#host.status("history").status === "computing"
    ) {
      parts.push({ status: "computing" });
    }
    return combine(parts);
  }

  /**
   * A mesh's status: its own `mesh:` and `display:` keys and the `field:`
   * key of its store field, made `"computing"` also by its `placement:` and
   * `edit:` keys, those of the meshes it is coloured by distance to, and the
   * history, and while a requested colouring waits for the next flush.
   * (Opacity and visibility are store-only: they never make it pending.)
   * Indexes the mesh under the keys it read.
   */
  #meshStatus(entry: MeshEntry): Combined {
    const id = entry.id;
    const own = [`mesh:${id}`, `display:${id}`];
    const dependent = [`placement:${id}`, `edit:${id}`];
    const field = entry.field;
    if (field !== undefined) {
      own.push(`field:${field.id}`);
      if (entry.sent !== null) {
        for (const to of field.toIds) {
          if (to !== undefined && to !== id) {
            dependent.push(`placement:${to}`, `edit:${to}`);
          }
        }
      }
    }
    const keys = [...own, ...dependent];
    if (entry.keys === undefined || !sameKeys(entry.keys, keys)) {
      this.#unindexMesh(entry);
      addDeps(this.#meshDeps, entry, keys);
      entry.keys = keys;
    }
    return this.#status(own, dependent, this.#pendingDisplay.has(entry) && !sameData(entry.desired.coloring, entry.sent));
  }

  /**
   * A section's status: its own `section:` keys, made `"computing"` also by
   * the `placement:` and `edit:` keys of its meshes and the history, and
   * while a requested aspect waits for the next flush. Indexes the section
   * under the keys it read.
   */
  #sectionStatus(entry: SectionEntry): Combined {
    const own = [`section:${entry.id}`, ...ASPECT_KEYS.map((a) => `section:${entry.id}:${a}`)];
    const dependent: string[] = [];
    for (const m of entry.applied.meshes) {
      const mesh = this.#meshes.get(m);
      if (mesh !== undefined) {
        dependent.push(`placement:${mesh.id}`, `edit:${mesh.id}`);
      }
    }
    const keys = [...own, ...dependent];
    if (entry.keys === undefined || !sameKeys(entry.keys, keys)) {
      this.#unindexSection(entry);
      addDeps(this.#sectionDeps, entry, keys);
      entry.keys = keys;
    }
    const pending = this.#pendingSections.has(entry) && ASPECTS.some((a) => !sameData(entry.desired[a], entry.sent[a]));
    return this.#status(own, dependent, pending);
  }

  #unindexMesh(entry: MeshEntry): void {
    if (entry.keys !== undefined) {
      dropDeps(this.#meshDeps, entry, entry.keys);
      entry.keys = undefined;
    }
  }

  #unindexSection(entry: SectionEntry): void {
    if (entry.keys !== undefined) {
      dropDeps(this.#sectionDeps, entry, entry.keys);
      entry.keys = undefined;
    }
  }

  /**
   * Marks dirty the states that read a key whose status changed since the
   * last refresh, and clears the host's set; every state when `history`
   * starts or stops computing.
   */
  #takeChanged(): void {
    const changed = this.#host.changed;
    for (const key of changed) {
      for (const entry of this.#meshDeps.get(key) ?? []) {
        this.#dirtyMeshes.add(entry.handle);
      }
      for (const entry of this.#sectionDeps.get(key) ?? []) {
        this.#dirtySections.add(entry.handle);
      }
    }
    changed.clear();
    // Every state reads only whether `history` is "computing": when that
    // flips (an undo or redo sent, or done), every state is re-derived.
    const historyBusy = this.#host.status("history").status === "computing";
    if (historyBusy !== this.#historyBusy) {
      this.#historyBusy = historyBusy;
      this.#allDirty = true;
    }
  }

  /** Counts `state` (`by` 1) in, or (`-1`) out of, the busy and failed states. */
  #count(state: { status: string }, by: number): void {
    if (state.status === "computing") {
      this.#busy += by;
    } else if (state.status === "error") {
      this.#failed += by;
      this.#failedMoved = true;
    }
  }

  /** Refreshes the snapshot, then calls the listeners when it changed. */
  #update(): void {
    this.#refresh();
    this.#notify();
  }

  /** Queues an {@link #update} on a microtask (once). */
  #queueUpdate(): void {
    if (this.#updateQueued) {
      return;
    }
    this.#updateQueued = true;
    queueMicrotask(() => {
      this.#updateQueued = false;
      // Nothing left to do when a refresh in the meantime took the event (a
      // store `commitFrame()` takes its own scene's): no scene call then, so
      // a scene freed in the same task is never touched.
      if (!this.#disposed && (this.#stale || this.#host.changed.size > 0 || this.#owed || this.#historyCleared)) {
        this.#update();
      }
    });
  }

  /**
   * Re-derives the dirty states from the store and the scene, sharing every
   * other part of the previous snapshot; publishes a new snapshot only when
   * something changed (its listeners are called by {@link #notify}).
   */
  #refresh(): void {
    this.#stale = false;
    this.#applyDone();
    this.#takeChanged();
    const prev = this.#snapshot;
    const revision = prev.revision + 1;
    let changed = false;
    if (this.#allDirty || this.#fullRefresh) {
      this.#allDirty = false;
      for (const h of this.#meshes.keys()) {
        this.#dirtyMeshes.add(h);
      }
      for (const h of prev.meshes.keys()) {
        this.#dirtyMeshes.add(h);
      }
      for (const h of this.#sections.keys()) {
        this.#dirtySections.add(h);
      }
      for (const h of prev.sections.keys()) {
        this.#dirtySections.add(h);
      }
    }

    // Copied from the previous snapshot's map on the first change: order
    // kept, removed states deleted, new ones appended (as in `#meshes`).
    let meshes: Map<MeshHandle, MeshState> | undefined;
    let added = 0;
    for (const handle of this.#dirtyMeshes) {
      const entry = this.#meshes.get(handle);
      const old = prev.meshes.get(handle);
      if (entry === undefined) {
        if (old !== undefined) {
          meshes ??= new Map(prev.meshes);
          meshes.delete(handle);
          this.#count(old, -1);
        }
        continue;
      }
      const s = this.#meshStatus(entry);
      if (
        old !== undefined &&
        old.display === entry.display &&
        old.desired === entry.desired &&
        old.status === s.status &&
        old.error === s.error
      ) {
        continue;
      }
      const state: MeshState = { display: entry.display, desired: entry.desired, status: s.status, revision };
      if (s.error !== undefined) {
        state.error = s.error;
      }
      meshes ??= new Map(prev.meshes);
      if (old === undefined) {
        added++;
      } else {
        this.#count(old, -1);
      }
      meshes.set(handle, Object.freeze(state));
      this.#count(state, 1);
    }
    this.#dirtyMeshes.clear();
    if (meshes !== undefined) {
      changed = true;
      if (added > 1) {
        // Several added at once: put them in the order they were added.
        const m = meshes;
        meshes = new Map([...this.#meshes.keys()].map((h) => [h, m.get(h)!]));
      }
    }

    let sections: Map<SectionHandle, SectionState> | undefined;
    added = 0;
    for (const handle of this.#dirtySections) {
      const entry = this.#sections.get(handle);
      const old = prev.sections.get(handle);
      if (entry === undefined) {
        if (old !== undefined) {
          sections ??= new Map(prev.sections);
          sections.delete(handle);
          this.#count(old, -1);
        }
        continue;
      }
      const s = this.#sectionStatus(entry);
      const a = entry.applied;
      if (
        old !== undefined &&
        old.plane === a.plane &&
        old.meshes === a.meshes &&
        old.fill === a.fill &&
        old.desired === entry.desired &&
        old.status === s.status &&
        old.error === s.error
      ) {
        continue;
      }
      const state: SectionState = { ...a, desired: entry.desired, status: s.status, revision };
      if (s.error !== undefined) {
        state.error = s.error;
      }
      sections ??= new Map(prev.sections);
      if (old === undefined) {
        added++;
      } else {
        this.#count(old, -1);
      }
      sections.set(handle, Object.freeze(state));
      this.#count(state, 1);
    }
    this.#dirtySections.clear();
    if (sections !== undefined) {
      changed = true;
      if (added > 1) {
        const m = sections;
        sections = new Map([...this.#sections.keys()].map((h) => [h, m.get(h)!]));
      }
    }

    const canUndo = this.#host.canUndo();
    const canRedo = this.#host.canRedo();
    const undoCount = this.#host.undoCount();
    const redoCount = this.#host.redoCount();
    let history = prev.history;
    if (history.canUndo !== canUndo || history.canRedo !== canRedo) {
      history = Object.freeze({ canUndo, canRedo });
      changed = true;
    }
    if (prev.undoCount !== undoCount || prev.redoCount !== redoCount) {
      changed = true;
    }
    if (prev.selection !== this.#selection) {
      changed = true;
    }
    // As `combine` over every mesh, then every section, then the history:
    // the first error wins, then any "computing"; "ready" reads "idle".
    const meshStates = meshes ?? prev.meshes;
    const sectionStates = sections ?? prev.sections;
    const historyKey = this.#key("history");
    let overall: Combined = { status: "idle" };
    if (this.#failedMoved) {
      this.#failedMoved = false;
      this.#firstFailed =
        this.#failed > 0 ? (firstError(meshStates.values()) ?? firstError(sectionStates.values())) : undefined;
    }
    if (this.#firstFailed !== undefined) {
      overall = this.#firstFailed;
    } else if (historyKey.status === "error") {
      overall = historyKey;
    } else if (this.#busy > 0 || historyKey.status === "computing") {
      overall = { status: "computing" };
    }
    const status = overall.status === "ready" ? "idle" : overall.status;
    if (!canUndo && !canRedo) {
      this.#clearInFlight = false;
      if (this.#historyWasNonEmpty) {
        if (this.#inHistoryJump) {
          if (status !== "computing") {
            this.#historyWasNonEmpty = false;
          }
        } else if (this.#stepDepth === 0 && status !== "computing") {
          this.#historyWasNonEmpty = false;
          this.#historyCleared = true;
        }
      }
    } else if (!this.#clearInFlight) {
      this.#historyWasNonEmpty = true;
    }
    if (status !== prev.status || overall.error !== prev.error) {
      changed = true;
    }
    if (!changed) {
      return;
    }
    const snap: SceneSnapshot = {
      revision,
      meshes: meshes === undefined ? prev.meshes : Object.freeze(meshes),
      history,
      undoCount,
      redoCount,
      sections: sections === undefined ? prev.sections : Object.freeze(sections),
      selection: this.#selection,
      status,
    };
    if (overall.error !== undefined) {
      snap.error = overall.error;
    }
    this.#snapshot = Object.freeze(snap);
    this.#owed = true;
  }

  /** Calls the listeners once for the snapshots published since they were last called. */
  #notify(): void {
    const cleared = this.#historyCleared;
    this.#historyCleared = false;
    if (this.#owed) {
      this.#owed = false;
      // Every listener runs even if one throws; errors are reported, not thrown.
      for (const listener of [...this.#listeners]) {
        try {
          listener();
        } catch (error) {
          reportListenerError(error);
        }
      }
    }
    if (cleared) {
      this.#emitHistory({ type: "clear" });
    }
  }

  static {
    listenerCountOf = (store) => store.#listeners.size;
    setFrameLoopOf = (store, on) => {
      store.#frameLoop = on;
      if (!on && !store.#disposed && (store.#pendingDisplay.size > 0 || store.#pendingSections.size > 0)) {
        store.#schedule();
      }
    };
    setFullRefreshOf = (store, on) => {
      store.#fullRefresh = on;
      if (on && !store.#disposed) {
        store.#update();
      }
    };
  }
}

/** A store over `scene` (a `Scene` or a `WorkerScene`). */
export function createSceneStore(scene: Scene | WorkerScene, options?: SceneStoreOptions): SceneStore {
  return new SceneStore(scene, options);
}

/** Test-only, not exported from `fast-mesh-wasm/store`: the number of subscribed listeners. */
export function listenerCount(store: SceneStore): number {
  return listenerCountOf(store);
}

/**
 * Internal, not exported from `fast-mesh-wasm/store`: switches the store's
 * flushing. `commitFrame()` switches it on (declarative changes wait for the
 * next frame); `false` switches it back to flushing on a microtask, and
 * flushes the changes waiting for a frame. The r3f frame driver calls it
 * when the store's last driver unmounts.
 */
export function setFrameLoop(store: SceneStore, on: boolean): void {
  setFrameLoopOf(store, on);
}

/**
 * Test-only, not exported from `fast-mesh-wasm/store`: with `true`, every
 * refresh re-derives every state (the full rebuild the incremental refresh
 * must match), starting with one at once; `false` goes back to re-deriving
 * only the dirty states.
 */
export function setFullRefresh(store: SceneStore, on: boolean): void {
  setFullRefreshOf(store, on);
}
