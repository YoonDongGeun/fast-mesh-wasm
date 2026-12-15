// Scene & SceneStore method interception helpers used by `MaskLiveTracker` to
// synchronously bump topology versions and invalidate caches before `commitFrame()`.
import type { MeshChange, MeshHandle } from "fast-mesh-wasm";

export interface MaskLiveScene {
  views(mesh: MeshHandle): { positions(): ArrayLike<number>; indices(): ArrayLike<number> };
  onChanges(listener: (changes: MeshChange[]) => void): () => void;
  status?(key: string): { status?: string };
  onStatus?(listener: () => void): () => void;
  undo?: () => unknown;
  redo?: () => unknown;
  cancelStep?: () => unknown;
  repair?: (...args: never[]) => unknown;
  edit?: (...args: never[]) => unknown;
  sculpt?: (...args: never[]) => unknown;
  compact?: (...args: never[]) => unknown;
  join?: (...args: never[]) => unknown;
  removeMesh?: (...args: never[]) => unknown;
}

export interface MaskLiveStore {
  subscribe?(listener: () => void): () => void;
  getSnapshot?(): { status?: string; history?: { status?: string; canUndo?: boolean; canRedo?: boolean } };
  undo?: () => void;
  redo?: () => void;
  repair?: (...args: never[]) => unknown;
  edit?: (...args: never[]) => unknown;
  sculpt?: (...args: never[]) => unknown;
  removeMesh?: (mesh: MeshHandle) => void;
}

export interface LiveMaskSnapshot {
  vertices: Uint32Array;
  positions: ArrayLike<number>;
  indices: ArrayLike<number>;
  live: Uint8Array;
}

export interface MaskPaintState {
  mesh: MeshHandle;
  vertices: Uint32Array;
  slots: number;
  inherited?: ReadonlySet<number>;
}

const POSITION_OR_CAPTURE_OPS = new Set([
  "inflate",
  "relax",
  "smooth",
  "grab",
  "flatten",
  "crease",
  "clay",
  "twist",
  "captureRestSizes",
  "captureStrokeState",
]);

function isPositionOrCaptureSingle(op: unknown): boolean {
  return (
    typeof op === "object" &&
    op !== null &&
    typeof (op as { op?: unknown }).op === "string" &&
    POSITION_OR_CAPTURE_OPS.has((op as { op: string }).op)
  );
}

function isPositionOrCaptureOp(op: unknown): boolean {
  return Array.isArray(op) ? op.every(isPositionOrCaptureSingle) : isPositionOrCaptureSingle(op);
}

function isSplitOp(op: unknown): boolean {
  return !Array.isArray(op) && typeof op === "object" && op !== null && (op as { op?: unknown }).op === "splitStretched";
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    (typeof value === "object" || typeof value === "function") &&
    value !== null &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

/** The methods of `scene.repair` and `scene.sculpt` that change no mesh they are given. */
const READING_METHODS = new Set([
  "analyze",
  "selectFacesScreen",
  "selectFacesInSphere",
  "selectByCreaseAngle",
  "selectConnectedShell",
  "selectSmallFaceIslands",
  "growFaceSelection",
  "shrinkFaceSelection",
  "fillSelectionHoles",
  "smoothSelectionBoundary",
  "faceSelectionToVertexMask",
  "vertexMaskToFaceSelection",
  "extractSelectedFaces",
  "verticesInSphere",
  "getDyntopo",
]);

type AnyMethod = (...args: unknown[]) => unknown;

/**
 * Puts the methods of a callable domain (`scene.repair.weld`, ...) on the
 * function standing in for it; `wrap` gets those that change a mesh.
 */
function carryMethods(domain: object, standIn: object, wrap: (name: string, orig: AnyMethod) => AnyMethod): void {
  for (const [name, value] of Object.entries(domain)) {
    const changes = typeof value === "function" && !READING_METHODS.has(name);
    Object.defineProperty(standIn, name, {
      value: changes ? wrap(name, value as AnyMethod) : value,
      configurable: true,
      enumerable: true,
      writable: true,
    });
  }
}

function hookMethod(
  target: object,
  key: string,
  makeWrapper: (orig: AnyMethod) => AnyMethod,
  wrapMethod: (name: string, orig: AnyMethod) => AnyMethod,
): (() => void) | null {
  const rec = target as Record<string, unknown>;
  const fn = rec[key];
  if (typeof fn !== "function") {
    return null;
  }
  const orig = fn as AnyMethod;
  const existed = Object.prototype.hasOwnProperty.call(target, key);
  const prevDesc = Object.getOwnPropertyDescriptor(target, key);
  const wrapper = makeWrapper(orig);
  carryMethods(orig, wrapper, wrapMethod);
  try {
    Object.defineProperty(target, key, {
      value: wrapper,
      configurable: true,
      writable: true,
      enumerable: prevDesc?.enumerable ?? false,
    });
  } catch {
    return null;
  }
  return () => {
    const curDesc = Object.getOwnPropertyDescriptor(target, key);
    if (curDesc?.value !== wrapper) {
      return;
    }
    if (existed && prevDesc !== undefined) {
      Object.defineProperty(target, key, prevDesc);
    } else {
      Reflect.deleteProperty(target, key);
    }
  };
}

export interface MaskHookCallbacks {
  noteTopologyMutation: (mesh?: MeshHandle) => void;
  bumpTopo: (mesh: MeshHandle) => void;
  bumpGlobalTopo: () => void;
  onStartAsyncHistory: () => void;
  onFinishAsyncHistory: () => void;
  clearHistoryIfDone: () => void;
}

export function attachMaskMutationHooks(
  scene: MaskLiveScene,
  store: MaskLiveStore | null,
  cb: MaskHookCallbacks,
  cleanups: (() => void)[],
): void {
  const wrapGlobalMutation = (target: object, trackAsyncStatus: boolean) => (orig: AnyMethod): AnyMethod =>
    function (this: unknown, ...args: unknown[]): unknown {
      if (trackAsyncStatus) {
        cb.onStartAsyncHistory();
      }
      cb.noteTopologyMutation();
      try {
        const result = orig.apply(this ?? target, args);
        if (trackAsyncStatus) {
          cb.onFinishAsyncHistory();
        }
        if (isPromiseLike(result)) {
          void Promise.resolve(result).then(
            () => cb.noteTopologyMutation(),
            () => cb.noteTopologyMutation(),
          );
        }
        return result;
      } catch (err) {
        if (trackAsyncStatus) {
          cb.onFinishAsyncHistory();
        }
        throw err;
      }
    };

  const wrapMeshMutation = (target: object) => (orig: AnyMethod): AnyMethod =>
    function (this: unknown, ...args: unknown[]): unknown {
      const mesh = args[0] as MeshHandle | undefined;
      cb.noteTopologyMutation(mesh);
      const result = orig.apply(this ?? target, args);
      if (isPromiseLike(result)) {
        void Promise.resolve(result).then(
          () => cb.noteTopologyMutation(mesh),
          () => cb.noteTopologyMutation(mesh),
        );
      }
      return result;
    };

  const wrapRepairOrSculpt = (target: object) => (orig: AnyMethod): AnyMethod =>
    function (this: unknown, ...args: unknown[]): unknown {
      const mesh = args[0] as MeshHandle | undefined;
      const op = args[1];
      if (isPositionOrCaptureOp(op) || isSplitOp(op)) {
        if (mesh !== undefined) cb.bumpTopo(mesh);
        else cb.bumpGlobalTopo();
        const result = orig.apply(this ?? target, args);
        if (isPromiseLike(result)) {
          void Promise.resolve(result).then(
            () => (mesh !== undefined ? cb.bumpTopo(mesh) : cb.bumpGlobalTopo()),
            () => {},
          );
        }
        return result;
      }
      cb.noteTopologyMutation(mesh);
      const result = orig.apply(this ?? target, args);
      if (isPromiseLike(result)) {
        void Promise.resolve(result).then(
          () => cb.noteTopologyMutation(mesh),
          () => cb.noteTopologyMutation(mesh),
        );
      }
      return result;
    };

  const addHook = (target: object | null, key: string, wrap: (orig: AnyMethod) => AnyMethod) => {
    if (target === null) return;
    // A join takes a second mesh out of the scene.
    const wrapMethod = (name: string, orig: AnyMethod) =>
      name === "join" ? wrapGlobalMutation(target, false)(orig) : wrapMeshMutation(target)(orig);
    const unhook = hookMethod(target, key, wrap, wrapMethod);
    if (unhook !== null) cleanups.push(unhook);
  };

  for (const key of ["undo", "redo", "cancelStep", "join"]) {
    addHook(scene, key, wrapGlobalMutation(scene, false));
  }
  for (const key of [
    "compact",
    "edit",
    "removeMesh",
    "fillHoleContinuity",
    "fillAllHolesContinuity",
    "bridgePartialArcs",
    "applyDyntopo",
    "dyntopoDab",
  ]) {
    addHook(scene, key, wrapMeshMutation(scene));
  }
  addHook(scene, "repair", wrapRepairOrSculpt(scene));
  addHook(scene, "sculpt", wrapRepairOrSculpt(scene));

  if (typeof scene.onStatus === "function") {
    cleanups.push(scene.onStatus(cb.clearHistoryIfDone));
  }
  if (store !== null) {
    addHook(store, "undo", wrapGlobalMutation(store, true));
    addHook(store, "redo", wrapGlobalMutation(store, true));
    addHook(store, "edit", wrapMeshMutation(store));
    addHook(store, "removeMesh", wrapMeshMutation(store));
    addHook(store, "repair", wrapRepairOrSculpt(store));
    addHook(store, "sculpt", wrapRepairOrSculpt(store));
    if (typeof store.subscribe === "function") {
      cleanups.push(store.subscribe(cb.clearHistoryIfDone));
    }
  }
}
