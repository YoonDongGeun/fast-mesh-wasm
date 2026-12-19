// Pure state records, request coalescing/sorting/coverage, pose math,
// range merging, and live-geometry compaction helpers for `WorkerScene`.
import type { Bounds, Vec3 } from "../api.js";
import type { Range } from "../changes.js";
import { FastMeshError, type FastMeshErrorCode } from "../core.js";
import type { FieldHandle, MeshHandle, SectionHandle } from "../handles.js";
import type {
  ColorRule,
  DistanceFieldDesc,
  FieldStatus,
  MeshChange,
  SectionPlane,
  SectionResult,
} from "../scene.js";
import type { WorkerLike } from "./client.js";
import {
  type ClientId,
  type CurvatureFieldDescWire,
  type ErrorWire,
  type FieldDescWire,
  type FieldKindWire,
  isLastWins,
  keyOf,
  type Request,
  supersedes,
  type ThicknessFieldDescWire,
} from "./protocol.js";

/** Elements per slot of each buffer. */
export const STRIDE = { positions: 3, normals: 3, colors: 4, values: 1, uvs: 2, indices: 3 } as const;
export type BufferName = keyof typeof STRIDE;
export const BUFFERS = Object.keys(STRIDE) as BufferName[];
export const MAKE = {
  positions: (b: ArrayBuffer | number) => new Float32Array(b as ArrayBuffer),
  normals: (b: ArrayBuffer | number) => new Float32Array(b as ArrayBuffer),
  colors: (b: ArrayBuffer | number) => new Uint8Array(b as ArrayBuffer),
  values: (b: ArrayBuffer | number) => new Float32Array(b as ArrayBuffer),
  uvs: (b: ArrayBuffer | number) => new Float32Array(b as ArrayBuffer),
  indices: (b: ArrayBuffer | number) => new Uint32Array(b as ArrayBuffer),
};

export const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** A Worker giving back batches after its thread pool failed (see `WorkerScene`'s handoff). */
export interface Handoff {
  old: WorkerLike;
  /** Batches sent to it not given back yet. */
  remaining: number;
  /** Batches sent since, held to keep the order. */
  held: { batch: Request[]; transfer: Transferable[] }[];
}

/** The buffers a batch transfers: those of its mesh adds. */
export function transferOf(batch: Request[]): Transferable[] {
  const transfer: Transferable[] = [];
  for (const req of batch) {
    if (req.kind === "addMesh") {
      transfer.push(req.positions, req.indices);
      if (req.uvs !== undefined) {
        transfer.push(req.uvs);
      }
    } else if (req.kind === "addHeightfield") {
      transfer.push(req.field.heights.buffer);
    }
  }
  return transfer;
}

/** The most failed requests kept for `restart()`. */
export const FAILED_LOG_LIMIT = 10_000;

/** A placement with its column-major `matrix4`. */
export interface Pose {
  rotation: number[];
  translation: Vec3;
  scale: Vec3;
  matrix4: Float64Array;
}

/**
 * `placement · translate(origin)`, column-major, as `Scene.matrix4`: the
 * rotation columns carry the scale and the last column is
 * `rotation · (scale · origin) + translation`, in the same operation order
 * as the engine, so the mirrors stay bit-identical to it.
 */
export function poseOf(rotation: number[], translation: Vec3, origin: Vec3, scale: Vec3): Pose {
  const r = rotation;
  const o = origin;
  const s = scale;
  const m = new Float64Array(16);
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 3; col++) {
      m[4 * col + row] = s[col] * r[3 * row + col];
    }
    m[12 + row] =
      r[3 * row] * (s[0] * o[0]) + r[3 * row + 1] * (s[1] * o[1]) + r[3 * row + 2] * (s[2] * o[2]) + translation[row];
  }
  m[15] = 1;
  return { rotation, translation, scale, matrix4: m };
}

export function samePose(a: Pose, b: Pose): boolean {
  return (
    a.matrix4.every((v, k) => v === b.matrix4[k]) &&
    a.translation.every((v, k) => v === b.translation[k]) &&
    a.scale.every((v, k) => v === b.scale[k])
  );
}

/** A placement input's scale as a `Vec3`: `[1, 1, 1]` when omitted, as the engine defaults it. */
export function scaleOf(scale: Readonly<Vec3> | undefined): Vec3 {
  if (scale === undefined) {
    return [1, 1, 1];
  }
  if (scale.length !== 3) {
    throw invalid("scale must be 3 numbers");
  }
  return [scale[0], scale[1], scale[2]];
}

/**
 * The engine's default origin, the bounding-box centre, or `undefined` when
 * the positions are malformed (the engine then reports the error).
 */
export function boxCentre(p: Float32Array | Float64Array): Vec3 | undefined {
  if (p.length % 3 !== 0) {
    return undefined;
  }
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < p.length; k++) {
    const v = p[k];
    if (!Number.isFinite(v)) {
      return undefined;
    }
    const axis = k % 3;
    min[axis] = Math.min(min[axis], v);
    max[axis] = Math.max(max[axis], v);
  }
  if (p.length === 0) {
    return [0, 0, 0];
  }
  return [(min[0] + max[0]) * 0.5, (min[1] + max[1]) * 0.5, (min[2] + max[2]) * 0.5];
}

/** Ascending, merged union of two range lists; `"all"` wins. */
export function mergeRanges(a: Range[] | "all", b: Range[] | "all"): Range[] | "all" {
  if (a === "all" || b === "all") {
    return "all";
  }
  if (a.length === 0) {
    return b;
  }
  if (b.length === 0) {
    return a;
  }
  const sorted = [...a, ...b].sort((x, y) => x[0] - y[0]);
  const out: [number, number][] = [];
  for (const [start, count] of sorted) {
    const last = out[out.length - 1];
    if (last !== undefined && start <= last[0] + last[1]) {
      last[1] = Math.max(last[1], start + count - last[0]);
    } else {
      out.push([start, count]);
    }
  }
  return out;
}

export function union<T>(a: T[], b: T[]): T[] {
  return b.every((x) => a.includes(x)) ? a : [...a, ...b.filter((x) => !a.includes(x))];
}

/**
 * Drops each last-wins request that a later queued request with the same key
 * supersedes, as the engine does: never edits, adds, removals or history.
 */
export function coalesce(queue: Request[]): Request[] {
  return queue.filter((req, k) => {
    if (!isLastWins(req)) {
      return true;
    }
    const key = keyOf(req);
    for (let j = k + 1; j < queue.length; j++) {
      if (keyOf(queue[j]) === key) {
        return !supersedes(queue[j], req);
      }
    }
    return true;
  });
}

export function invalid(message: string): FastMeshError {
  return new FastMeshError("INVALID_ARGUMENT", message);
}

export function fromWire(e: ErrorWire): FastMeshError {
  return new FastMeshError(e.code as FastMeshErrorCode, e.message);
}

/** A mesh as mirrored on the main thread. */
export interface MeshState {
  id: ClientId;
  handle: MeshHandle;
  origin: Vec3;
  positions: Float32Array;
  normals: Float32Array | null;
  colors: Uint8Array | null;
  /** The values behind the colours: mirrored over the colours' ranges. */
  values: Float32Array | null;
  /** The UVs, for a mesh with them. */
  uvs: Float32Array | null;
  indices: Uint32Array;
  /** Mirrored local-render bounds, or `undefined` if none were ever sent. */
  bounds: Bounds | null | undefined;
  /** The placement as the engine last reported it. */
  pose: Pose;
  /**
   * The optimistic pose of a drag, shown instead of `pose` until the result
   * of revision `localUntil` (the drag's end or cancel) is processed.
   */
  local: Pose | undefined;
  localUntil: number;
  /**
   * The latest `setPlacement` not yet processed (until the result of
   * revision `requestedUntil`): a drag starts from it.
   */
  requested: Pose | undefined;
  requestedUntil: number;
  /**
   * `removeMesh` was called, or the engine removed it (the undo of its add,
   * the redo of its removal): calls on it give `UNKNOWN_MESH`.
   */
  removed: boolean;
  /** The revision of the `removeMesh` request (0: none): an older result says nothing about it. */
  removedRev: number;
  /** Removed undoably: undo or redo can bring it back, so its state is kept. */
  parked: boolean;
  /** Its removal was delivered: the mirrors are gone too. */
  gone: boolean;
  /** The colouring last requested (kept for a restart). */
  coloring: ColorRule | null;
  /**
   * The colouring the mirrors show: the requested one once the batch that
   * applied it is in (`coloring(mesh)` returns it).
   */
  shown: ColorRule | null;
  /** What `shown` was when the mesh was parked: shown again when it is back. */
  parkedRule: ColorRule | null;
  /** Colouring requests not applied yet, by revision. */
  pendingRules: Map<number, ColorRule | null>;
  /** The engine has the mesh, as of the latest result (its mirrors are its data). */
  live: boolean;
  /** Normals were asked for at the add. */
  normalsOn: boolean;
  /**
   * The add request until a result reports the mesh added; a restart can
   * replay it as long as it was never posted (`sent`: its buffers then went
   * to the Worker).
   */
  add: AddRequest | undefined;
  sent: boolean;
}

export type AddRequest = Extract<Request, { kind: "addMesh" }>;

export interface FieldState {
  id: ClientId;
  handle: FieldHandle;
  fieldKind: FieldKindWire;
  desc: FieldDescWire | ThicknessFieldDescWire | CurvatureFieldDescWire;
  removed: boolean;
}

export interface SectionState {
  id: ClientId;
  handle: SectionHandle;
  plane: SectionPlane;
  /** The meshes cut, as last requested. */
  meshes: MeshState[];
  fill: boolean;
  removed: boolean;
  /** The latest result per mesh client id. */
  results: Map<ClientId, SectionResult>;
}

export interface Pending {
  resolve(value: unknown): void;
  reject(error: unknown): void;
}

/** How a restart treats a request that never applied (see `sortOf`). */
export interface Sorted {
  kind: "add" | "removal" | "declarative" | "lost";
  key: string | undefined;
  rev: number;
  /** For a declarative request: the keys its outcome depends on. */
  covers: string[];
}

export function sortOf(req: Request): Sorted {
  const key = keyOf(req);
  const base = { key, rev: req.rev, covers: [] as string[] };
  if (req.kind === "addMesh") {
    return { ...base, kind: "add" };
  }
  if (req.kind === "removeMesh" || ((req.kind === "field" || req.kind === "section") && req.op === "remove")) {
    return { ...base, kind: "removal" };
  }
  if (
    req.kind === "setPlacement" ||
    req.kind === "drag" ||
    req.kind === "coloring" ||
    req.kind === "field" ||
    req.kind === "section" ||
    // The init message has the latest budget.
    req.kind === "historyBudget"
  ) {
    return { ...base, kind: "declarative", covers: coversOf(req) };
  }
  return { ...base, kind: "lost" };
}

/** Keys a restart settles with its replay's result, each with the keys it depends on. */
export interface Settle {
  rev: number;
  keys: Map<string, string[]>;
}

/**
 * The keys a declarative request's outcome depends on after a restart: the
 * mesh or section the replay re-creates for it.
 */
export function coversOf(req: Request): string[] {
  switch (req.kind) {
    case "setPlacement":
    case "drag":
    case "coloring":
      return [`mesh:${req.id}`];
    case "section":
      return [`section:${req.section}`];
    case "field":
      return req.desc === undefined
        ? []
        : "to" in req.desc
          ? [`mesh:${req.desc.on}`, ...req.desc.to.map((m) => `mesh:${m}`)]
          : [`mesh:${req.desc.on}`];
    default:
      return [];
  }
}


/**
 * A deep copy of a caller's request input (edit ops, repair ops), taken at
 * call time so later changes to it do not leak into the request.
 */
export function copyInput<T>(value: T, what: string): T {
  try {
    return structuredClone(value);
  } catch (e) {
    throw invalid(`${what} could not be copied (${e instanceof Error ? e.message : String(e)})`);
  }
}

/** Copies an array-like input; anything else is `INVALID_ARGUMENT`, as `Scene` reports bad input. */
export function copyArray<T>(value: unknown, what: string, copy: (x: unknown) => T): T {
  if (typeof value !== "object" || value === null || typeof (value as { length?: unknown }).length !== "number") {
    throw invalid(`${what} must be an array or typed array of numbers`);
  }
  try {
    return copy(value);
  } catch (e) {
    throw invalid(`${what} could not be read as numbers (${e instanceof Error ? e.message : String(e)})`);
  }
}

/**
 * A mesh's live geometry from its mirrors, compacted: the live triangles (a
 * removed one reads `0, 0, 0`) in slot order, over the vertices they use in
 * slot order, as world positions before placement (local plus origin, in
 * `f64`, so the engine gets the same `f32` local positions back).
 */
export function cloneBounds(b: Bounds | null): Bounds | null {
  if (b === null) {
    return null;
  }
  return {
    min: [b.min[0], b.min[1], b.min[2]],
    max: [b.max[0], b.max[1], b.max[2]],
    center: [b.center[0], b.center[1], b.center[2]],
    size: [b.size[0], b.size[1], b.size[2]],
  };
}

export function liveGeometry(st: MeshState): { positions: Float64Array; indices: Uint32Array; uvs: Float32Array | null } {
  const idx = st.indices;
  const p = st.positions;
  const slots = p.length / 3;
  const index = new Int32Array(slots).fill(-1);
  let triangles = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t];
    const b = idx[t + 1];
    const c = idx[t + 2];
    if ((a === 0 && b === 0 && c === 0) || a >= slots || b >= slots || c >= slots) {
      continue;
    }
    index[a] = index[b] = index[c] = 0;
    triangles++;
  }
  let vertices = 0;
  for (let v = 0; v < slots; v++) {
    if (index[v] === 0) {
      index[v] = vertices++;
    }
  }
  const positions = new Float64Array(3 * vertices);
  const uvs = st.uvs === null ? null : new Float32Array(2 * vertices);
  const [ox, oy, oz] = st.origin;
  for (let v = 0; v < slots; v++) {
    const k = index[v];
    if (k >= 0) {
      positions[3 * k] = p[3 * v] + ox;
      positions[3 * k + 1] = p[3 * v + 1] + oy;
      positions[3 * k + 2] = p[3 * v + 2] + oz;
      if (uvs !== null && st.uvs !== null) {
        uvs[2 * k] = st.uvs[2 * v];
        uvs[2 * k + 1] = st.uvs[2 * v + 1];
      }
    }
  }
  const indices = new Uint32Array(3 * triangles);
  let at = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t];
    const b = idx[t + 1];
    const c = idx[t + 2];
    if ((a === 0 && b === 0 && c === 0) || a >= slots || b >= slots || c >= slots) {
      continue;
    }
    indices[at++] = index[a];
    indices[at++] = index[b];
    indices[at++] = index[c];
  }
  return { positions, indices, uvs };
}

/** Merges a later record into an earlier one of the same mesh. */
export function merge(a: MeshChange, b: MeshChange): MeshChange {
  if (b.removed) {
    return { ...b, added: false };
  }
  if (b.added) {
    return {
      ...b,
      // Out and back within the frame: whoever still shows it starts over.
      ...(a.removed ? { placementChanged: true, capacityChanged: true } : {}),
      fieldsChanged: union(a.fieldsChanged, b.fieldsChanged),
      sectionsChanged: union(a.sectionsChanged, b.sectionsChanged),
    };
  }
  if (a.removed) {
    return b;
  }
  return {
    mesh: a.mesh,
    added: a.added,
    removed: false,
    placementChanged: a.placementChanged || b.placementChanged,
    capacityChanged: a.capacityChanged || b.capacityChanged,
    positions: mergeRanges(a.positions, b.positions),
    normals: mergeRanges(a.normals, b.normals),
    colors: mergeRanges(a.colors, b.colors),
    indices: mergeRanges(a.indices, b.indices),
    ...(a.uvs === undefined && b.uvs === undefined ? {} : { uvs: mergeRanges(a.uvs ?? [], b.uvs ?? []) }),
    fieldsChanged: union(a.fieldsChanged, b.fieldsChanged),
    sectionsChanged: union(a.sectionsChanged, b.sectionsChanged),
  };
}

/**
 * A copy of a valid plane; throws `INVALID_ARGUMENT` (as `Scene` and the
 * engine do) for a malformed, non-finite or zero-normal plane, so a mirrored
 * plane is never invalid.
 */
export function checkPlane(plane: SectionPlane): SectionPlane {
  if (plane?.origin?.length !== 3 || plane.normal?.length !== 3) {
    throw invalid("plane needs a 3-number origin and normal");
  }
  const origin: Vec3 = [plane.origin[0], plane.origin[1], plane.origin[2]];
  const normal: Vec3 = [plane.normal[0], plane.normal[1], plane.normal[2]];
  if (![...origin, ...normal].every((v) => typeof v === "number" && Number.isFinite(v))) {
    throw invalid("plane origin and normal must be finite");
  }
  if (normal[0] === 0 && normal[1] === 0 && normal[2] === 0) {
    throw invalid("plane normal must not be zero");
  }
  return { origin, normal };
}

export function collisionPairKey(a: ClientId, b: ClientId): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

/**
 * A checked plane with its normal normalised. Scaled by its largest
 * component first, so a huge finite normal (whose length overflows) or a
 * tiny one (whose length underflows) still normalises.
 */
export function normalised(plane: SectionPlane): SectionPlane {
  const m = Math.max(Math.abs(plane.normal[0]), Math.abs(plane.normal[1]), Math.abs(plane.normal[2]));
  const n = [plane.normal[0] / m, plane.normal[1] / m, plane.normal[2] / m];
  const len = Math.hypot(n[0], n[1], n[2]);
  return { origin: plane.origin, normal: [n[0] / len, n[1] / len, n[2] / len] };
}

