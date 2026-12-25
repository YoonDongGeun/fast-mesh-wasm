// Internal: one shape over the synchronous `Scene` and the `WorkerScene`, so
// the store is written once. Types only from the scene modules, so the store
// entry never loads the WebAssembly glue; a Worker scene is told apart
// structurally (`"status" in scene`), not with `instanceof`.
import { FastMeshError } from "../core.js";
import type { HistoryEntry, PermanentListener } from "../history.js";
import type {
  AddMeshOptions,
  ColorRule,
  DistanceFieldDesc,
  EditOp,
  EditResult,
  FieldHandle,
  MeshHandle,
  AutoRepairReport,
  AutoRepairRequest,
  RepairOp,
  RemoveMeshOptions,
  RepairReport,
  Scene,
  SculptOp,
  SculptReport,
  SectionDesc,
  SectionHandle,
  SectionPlane,
} from "../scene.js";
import type { SceneLike } from "../scene-like.js";
import type { Indices, PlacementInput, Positions64, Vec3 } from "../api.js";
import {
  addFieldKeyed,
  endStepWithRev,
  fieldTargets,
  flushStep,
  isAnswered,
  type KeyStatus,
  latestRev,
  onStepEnded,
  presenceVersion,
  sectionMeshes,
  watchStatusKeys,
  type WorkerScene,
} from "../worker/client.js";

/** Options of `SceneStore.addMesh`: those both scenes take (a store mesh is always eager). */
export type StoreAddMeshOptions = Pick<AddMeshOptions, "origin" | "normals" | "uvs" | "undoable">;

/** What the store needs of a scene, the same on both hosts. */
export interface Host {
  readonly mode: "local" | "worker";
  readonly scene: SceneLike;
  addMesh(positions: Positions64, indices: Indices, options?: StoreAddMeshOptions): MeshHandle;
  removeMesh(mesh: MeshHandle, options?: RemoveMeshOptions): void;
  /**
   * Where the scene has a mesh: in it, out of it but within reach of undo or
   * redo, or out of it for good.
   */
  presence(mesh: MeshHandle): "live" | "restorable" | "gone";
  /**
   * Goes up when a result says that undoable adds and removals moved meshes.
   * Always 0 on the local host, where the store follows each step itself.
   */
  presenceVersion(): number;
  setPlacement(mesh: MeshHandle, placement: PlacementInput): void;
  edit(mesh: MeshHandle, ops: readonly EditOp[]): Promise<EditResult>;
  repair(mesh: MeshHandle, op: RepairOp | readonly RepairOp[]): Promise<RepairReport | RepairReport[]>;
  repair(mesh: MeshHandle, request: AutoRepairRequest): Promise<AutoRepairReport>;
  sculpt(mesh: MeshHandle, op: SculptOp | readonly SculptOp[]): Promise<SculptReport | SculptReport[]>;
  verticesInSphere(mesh: MeshHandle, center: Readonly<Vec3>, radius: number): Promise<Uint32Array>;
  undo(): void;
  redo(): void;
  beginStep(): void;
  endStep(): { committed: boolean } | { pendingRev: number } | undefined;
  cancelStep(): void;
  clearHistory(): void;
  canUndo(): boolean;
  canRedo(): boolean;
  undoCount(): number;
  redoCount(): number;
  onStepEnded(listener: (event: { rev: number; committed: boolean }) => void): () => void;
  flushStep(targetRev: number): Promise<void>;
  /** The revision of the latest request made, to ask {@link Host.isAnswered} about. Always 0 on the local host. */
  latestRev(): number;
  /** Whether the answer to a request came, or never will. Always true on the local host. */
  isAnswered(rev: number): boolean;
  recordEntry(entry: HistoryEntry): void;
  historyBudget(): number;
  setHistoryBudget(bytes: number): void;
  onPermanent(listener: PermanentListener): () => void;
  /** The state of a request key (`mesh:<id>`, `display:<id>`, ...). */
  status(key: string): KeyStatus;
  /** Registers a listener for status (and undo/redo state) changes; returns its remover. */
  onStatus(listener: () => void): () => void;
  /**
   * The keys whose status may have changed since the store last cleared the
   * set: added at once (before `onStatus` listeners run), by the scene and by
   * `track` and `forgetErrors`. The store clears it as it reads it.
   */
  readonly changed: Set<string>;
  /** Stops recording `changed` (the store is disposed). */
  stop(): void;
  /** The id of a handle as used in status keys. */
  idOf(handle: MeshHandle | FieldHandle | SectionHandle): number;
  /**
   * Adds a distance field. On the Worker host, `key` (the `display:<id>` key
   * of the colouring it is built for) lets the engine abandon the build when
   * that colouring is superseded first; the add's status is then under `key`.
   */
  addField(desc: DistanceFieldDesc, key?: string): FieldHandle;
  removeField(field: FieldHandle): void;
  /**
   * The targets a distance field is left with, `null` for one the scene no
   * longer has, or `undefined` when they are as the store knows them (the
   * local host: the store follows each step as it is undone or redone).
   */
  fieldTargets(field: FieldHandle): readonly MeshHandle[] | null | undefined;
  /** A copy of a field's values as of its last update, one per vertex slot. */
  fieldValues(field: FieldHandle): Promise<Float32Array>;
  setColoring(mesh: MeshHandle, rule: ColorRule | null): void;
  addSection(desc: SectionDesc): SectionHandle;
  setSectionPlane(section: SectionHandle, plane: SectionPlane): void;
  setSectionMeshes(section: SectionHandle, meshes: readonly MeshHandle[]): void;
  setSectionFill(section: SectionHandle, fill: boolean): void;
  /** The meshes a section cuts; `undefined` as for {@link Host.fieldTargets}. */
  sectionMeshes(section: SectionHandle): readonly MeshHandle[] | undefined;
  removeSection(section: SectionHandle): void;
  restart(): Promise<void>;
  /**
   * Runs `fn` (a call the store makes for a key, such as a colouring's)
   * under `key`: an exception sets the key's status to `"error"`, and is
   * rethrown, until a later call under the key succeeds.
   */
  track<T>(key: string, fn: () => T): T;
  /** Forgets the `track` errors of the keys `match` accepts (those of a removed mesh or section). */
  forgetErrors(match: (key: string) => boolean): void;
}

/** Whether `scene` is a Worker scene (structurally: it reports key statuses). */
export function isWorkerScene(scene: Scene | WorkerScene): scene is WorkerScene {
  return "status" in scene;
}

/** The host of `scene`. */
export function hostOf(scene: Scene | WorkerScene): Host {
  return isWorkerScene(scene) ? workerHost(scene) : localHost(scene);
}

/**
 * The errors of calls made under a key that threw at once (see `Host.track`),
 * by key; each key whose error is set or cleared goes into `changed`.
 */
function tracker(changed: Set<string>) {
  const errors = new Map<string, FastMeshError>();
  const track = <T>(key: string, fn: () => T): T => {
    try {
      const out = fn();
      if (errors.delete(key)) {
        changed.add(key);
      }
      return out;
    } catch (e) {
      changed.add(key);
      errors.set(
        key,
        e instanceof FastMeshError ? e : new FastMeshError("INVALID_ARGUMENT", e instanceof Error ? e.message : String(e)),
      );
      throw e;
    }
  };
  const forgetErrors = (match: (key: string) => boolean): void => {
    for (const key of [...errors.keys()]) {
      if (match(key)) {
        errors.delete(key);
        changed.add(key);
      }
    }
  };
  return { errors, track, forgetErrors };
}

/**
 * {@link Host.presence} from either scene. A stand-in scene without `has`
 * (tests make them) has every mesh it was given.
 */
function presenceIn(scene: Scene | WorkerScene, mesh: MeshHandle): "live" | "restorable" | "gone" {
  if (typeof scene.has !== "function") {
    return "live";
  }
  return scene.has(mesh) ? "live" : scene.isRestorable(mesh) ? "restorable" : "gone";
}

/**
 * The synchronous scene. Calls apply at once, so every key is `"ready"`,
 * except one whose latest call made through `track` threw: that key is
 * `"error"` until a call under it succeeds. Nothing is ever pending, so
 * `onStatus` never fires.
 */
export function localHost(scene: Scene): Host {
  const ids = new WeakMap<object, number>();
  let next = 0;
  const changed = new Set<string>();
  const { errors, track, forgetErrors } = tracker(changed);
  let rev = 0;
  const promised = <T>(fn: () => T): Promise<T> => new Promise<T>((resolve) => resolve(fn()));
  return {
    mode: "local",
    scene,
    addMesh: (positions, indices, options) => scene.addMesh(positions, indices, options),
    removeMesh: (mesh, options) => scene.removeMesh(mesh, options),
    presence: (mesh) => presenceIn(scene, mesh),
    presenceVersion: () => 0,
    setPlacement: (mesh, placement) => scene.setPlacement(mesh, placement),
    edit: (mesh, ops) => promised(() => scene.edit(mesh, ops)),
    // One op, a list or auto: the cast only picks an overload (all take any of them).
    repair: ((mesh: MeshHandle, op: RepairOp) => promised(() => scene.repair(mesh, op))) as Host["repair"],
    sculpt: ((mesh: MeshHandle, op: SculptOp) => promised(() => scene.sculpt(mesh, op))) as Host["sculpt"],
    verticesInSphere: (mesh, center, radius) => promised(() => scene.verticesInSphere(mesh, center, radius)),
    undo: () => {
      scene.undo();
    },
    redo: () => {
      scene.redo();
    },
    beginStep: () => scene.beginStep(),
    endStep: () => {
      const committed = scene.endStep();
      return typeof committed === "boolean" ? { committed } : undefined;
    },
    cancelStep: () => scene.cancelStep(),
    clearHistory: () => scene.clearHistory(),
    canUndo: () => scene.canUndo(),
    canRedo: () => scene.canRedo(),
    undoCount: () => (typeof scene.undoCount === "function" ? scene.undoCount() : 0),
    redoCount: () => (typeof scene.redoCount === "function" ? scene.redoCount() : 0),
    onStepEnded: () => () => {},
    flushStep: () => Promise.resolve(),
    latestRev: () => 0,
    isAnswered: () => true,
    recordEntry: (entry) => scene.recordEntry(entry),
    historyBudget: () => scene.historyBudget(),
    setHistoryBudget: (bytes) => scene.setHistoryBudget(bytes),
    onPermanent: (listener) => scene.onPermanent(listener),
    status: (key) => {
      const error = errors.get(key);
      return error === undefined ? { status: "ready", revision: rev } : { status: "error", revision: rev, error };
    },
    onStatus: () => () => {},
    changed,
    stop: () => {},
    idOf: (handle) => {
      let id = ids.get(handle);
      if (id === undefined) {
        id = ++next;
        ids.set(handle, id);
      }
      return id;
    },
    track: (key, fn) => {
      rev++;
      return track(key, fn);
    },
    forgetErrors,
    addField: (desc) => scene.addDistanceField(desc),
    removeField: (field) => scene.removeField(field),
    fieldTargets: (field) => {
      try {
        scene.fieldStatus(field);
        return undefined;
      } catch {
        return null;
      }
    },
    // A copy: the zero-copy view is only valid until the next allocation.
    fieldValues: (field) => promised(() => scene.fieldValues(field).slice()),
    setColoring: (mesh, rule) => scene.setColoring(mesh, rule),
    addSection: (desc) => scene.addSection(desc),
    setSectionPlane: (section, plane) => scene.setSectionPlane(section, plane),
    setSectionMeshes: (section, meshes) => scene.setSectionMeshes(section, meshes),
    setSectionFill: (section, fill) => scene.setSectionFill(section, fill),
    sectionMeshes: () => undefined,
    removeSection: (section) => scene.removeSection(section),
    restart: () => Promise.reject(new FastMeshError("INVALID_ARGUMENT", "restart needs a Worker scene")),
  };
}

/**
 * The Worker scene: statuses, ids and history come from it as they are,
 * except a key whose latest call made through `track` threw here, before any
 * request went out: that key is `"error"` until a call under it succeeds.
 */
export function workerHost(scene: WorkerScene): Host {
  const changed = new Set<string>();
  const { errors, track, forgetErrors } = tracker(changed);
  const stop = watchStatusKeys(scene, (key) => changed.add(key));
  return {
    mode: "worker",
    scene,
    addMesh: (positions, indices, options) => scene.addMesh(positions, indices, options),
    removeMesh: (mesh, options) => scene.removeMesh(mesh, options),
    presence: (mesh) => presenceIn(scene, mesh),
    presenceVersion: () => presenceVersion(scene),
    setPlacement: (mesh, placement) => scene.setPlacement(mesh, placement),
    edit: (mesh, ops) => scene.edit(mesh, ops),
    // One op, a list or auto: the cast only picks an overload (all take any of them).
    repair: ((mesh: MeshHandle, op: RepairOp) => scene.repair(mesh, op)) as Host["repair"],
    sculpt: ((mesh: MeshHandle, op: SculptOp) => scene.sculpt(mesh, op)) as Host["sculpt"],
    verticesInSphere: (mesh, center, radius) => scene.verticesInSphere(mesh, center, radius),
    undo: () => scene.undo(),
    redo: () => scene.redo(),
    beginStep: () => scene.beginStep(),
    endStep: () => {
      const { rev, outermost } = endStepWithRev(scene);
      return outermost ? { pendingRev: rev } : undefined;
    },
    cancelStep: () => scene.cancelStep(),
    clearHistory: () => scene.clearHistory(),
    canUndo: () => scene.canUndo,
    canRedo: () => scene.canRedo,
    undoCount: () => scene.undoCount,
    redoCount: () => scene.redoCount,
    onStepEnded: (listener) => onStepEnded(scene, listener),
    flushStep: (targetRev) => flushStep(scene, targetRev),
    latestRev: () => latestRev(scene),
    isAnswered: (rev) => isAnswered(scene, rev),
    recordEntry: (entry) => scene.recordEntry(entry),
    historyBudget: () => scene.historyBudget,
    setHistoryBudget: (bytes) => scene.setHistoryBudget(bytes),
    onPermanent: (listener) => scene.onPermanent(listener),
    status: (key) => {
      const error = errors.get(key);
      const s = scene.status(key);
      return error === undefined ? s : { status: "error", revision: s.revision, error };
    },
    onStatus: (listener) => scene.onStatus(listener),
    changed,
    stop,
    idOf: (handle) => scene.idOf(handle),
    addField: (desc, key) => (key === undefined ? scene.addDistanceField(desc) : addFieldKeyed(scene, desc, key)),
    removeField: (field) => scene.removeField(field),
    fieldTargets: (field) => fieldTargets(scene, field),
    fieldValues: (field) => scene.fetchFieldValues(field),
    setColoring: (mesh, rule) => scene.setColoring(mesh, rule),
    addSection: (desc) => scene.addSection(desc),
    setSectionPlane: (section, plane) => scene.setSectionPlane(section, plane),
    setSectionMeshes: (section, meshes) => scene.setSectionMeshes(section, meshes),
    setSectionFill: (section, fill) => scene.setSectionFill(section, fill),
    sectionMeshes: (section) => sectionMeshes(scene, section),
    removeSection: (section) => scene.removeSection(section),
    restart: () => {
      // Once the replay is applied, statuses are the replay's (9a): the
      // errors recorded before the restart go (later ones stay).
      const before = new Map(errors);
      return scene.restart().then(() => {
        for (const [key, error] of before) {
          if (errors.get(key) === error) {
            errors.delete(key);
            changed.add(key);
          }
        }
      });
    },
    track,
    forgetErrors,
  };
}
