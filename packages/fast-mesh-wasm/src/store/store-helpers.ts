// History event types, internal store entry structures, and pure dependency /
// colour-rule helpers used by `SceneStore`.
import { FastMeshError } from "../core.js";
import type {
  AutoRepairRequest,
  ColorRule,
  EditOp,
  FieldHandle,
  MeshHandle,
  RepairOp,
  SculptOp,
  SectionHandle,
  SignMode,
} from "../scene.js";
import { sectionAspects } from "../worker/protocol.js";
import type {
  Combined,
  ContactGroup,
  DisplayState,
  DistanceColoring,
  MeshState,
  SectionParts,
  SectionState,
} from "./snapshot.js";

/** A change to a section's declarative parts. */
export type SectionPatch = Partial<SectionParts>;

/** Optional caller-supplied metadata describing a history step. */
export interface HistoryStepMeta {
  readonly label?: string;
  readonly detail?: string;
  /** When `true`, suppress `{ type: "commit" }` if the engine dropped an empty step. */
  readonly skipEmpty?: boolean;
}

/** An undoable mutation recorded through {@link SceneStore}. */
export type HistoryOperation =
  | { readonly kind: "addMesh"; readonly mesh: MeshHandle; readonly meta?: HistoryStepMeta }
  | { readonly kind: "removeMesh"; readonly mesh: MeshHandle; readonly meta?: HistoryStepMeta }
  | { readonly kind: "setPlacement"; readonly mesh: MeshHandle; readonly meta?: HistoryStepMeta }
  | { readonly kind: "drag"; readonly mesh: MeshHandle; readonly meta?: HistoryStepMeta }
  | { readonly kind: "edit"; readonly mesh: MeshHandle; readonly ops: readonly EditOp[]; readonly meta?: HistoryStepMeta }
  | {
      readonly kind: "repair";
      readonly mesh: MeshHandle;
      readonly op: RepairOp | readonly RepairOp[] | AutoRepairRequest;
      readonly meta?: HistoryStepMeta;
    }
  | {
      readonly kind: "sculpt";
      readonly mesh: MeshHandle;
      readonly op: SculptOp | readonly SculptOp[];
      readonly meta?: HistoryStepMeta;
    }
  | { readonly kind: "entry"; readonly mesh?: MeshHandle; readonly meta?: HistoryStepMeta };

/** An event emitted by {@link SceneStore.onHistory}. */
export type HistoryEvent =
  | {
      readonly type: "commit";
      readonly operations: readonly HistoryOperation[];
      readonly meta?: HistoryStepMeta;
    }
  | { readonly type: "undo" }
  | { readonly type: "redo" }
  | { readonly type: "cancel" }
  | { readonly type: "clear" };

/** Listener called with each history lifecycle event on a {@link SceneStore}. */
export type HistoryListener = (event: HistoryEvent) => void;

/** Copies and freezes non-empty step metadata, or returns `undefined`. */
export function normalizeMeta(meta?: HistoryStepMeta): HistoryStepMeta | undefined {
  if (meta === undefined) {
    return undefined;
  }
  const out: { label?: string; detail?: string } = {};
  if (meta.label !== undefined) {
    out.label = meta.label;
  }
  if (meta.detail !== undefined) {
    out.detail = meta.detail;
  }
  return out.label === undefined && out.detail === undefined ? undefined : Object.freeze(out);
}

/**
 * The distance field the store owns for a mesh's colouring, keyed by
 * `(to, maxDistance, sign)`, `to` taken as a set: kept while the colouring is
 * off, reused when it comes back with the same key, replaced when the key
 * changes.
 */
export interface OwnedField {
  handle: FieldHandle;
  /** Its id in status keys (`field:<id>`). */
  id: number;
  /** Its targets, by ascending id (the order they were given to the scene). */
  to: readonly MeshHandle[];
  /** The ids of `to` in status keys (`undefined` for a mesh the scene no longer knows). */
  toIds: readonly (number | undefined)[];
  maxDistance: number;
  sign: SignMode;
}

/**
 * `c` without `mesh` among its targets when it has others (the scene keeps
 * such a field without the mesh); otherwise `c` itself.
 */
export function withoutTarget(c: DistanceColoring | null, mesh: MeshHandle): DistanceColoring | null {
  if (c === null || !Array.isArray(c.distanceTo) || c.distanceTo.length < 2 || !c.distanceTo.includes(mesh)) {
    return c;
  }
  const to = (c.distanceTo as readonly MeshHandle[]).filter((m) => m !== mesh);
  return Object.freeze({ ...c, distanceTo: Object.freeze(to) });
}

/** A contact group with the colouring it gave each member (frozen; `null` for none). */
export interface GroupEntry {
  group: ContactGroup;
  given: Map<MeshHandle, DistanceColoring | null>;
}

/** The members of `g` that `m` is paired with, in member order. */
export function partnersOf(g: ContactGroup, m: MeshHandle): MeshHandle[] {
  return g.meshes.filter(
    (p) =>
      p !== m &&
      (g.pairs === undefined ||
        g.pairs === "all" ||
        g.pairs.some(([a, b]) => (a === m && b === p) || (a === p && b === m))),
  );
}

const COLORMAPS = ["turbo", "viridis", "coolwarm", "grayscale"];
const SIGNS = ["auto", "pseudonormal", "winding"];

/** Checks a contact group's colouring up front (the checks the scene would make at the flush). */
export function checkGroupColoring(c: unknown): void {
  if (typeof c !== "object" || c === null) {
    throw invalid("a contact group needs a coloring");
  }
  const { maxDistance, range, map, sign } = c as Partial<DistanceColoring>;
  if (typeof maxDistance !== "number" || !(maxDistance >= 0)) {
    throw invalid("coloring.maxDistance must be a number, zero or greater (Infinity allowed)");
  }
  if (
    !Array.isArray(range) ||
    range.length !== 2 ||
    !range.every((x) => typeof x === "number" && Number.isFinite(x)) ||
    !(range[0] < range[1])
  ) {
    throw invalid("coloring.range must be [lo, hi], finite, with lo < hi");
  }
  const stops = typeof map === "object" && map !== null ? (map as { stops?: unknown }).stops : undefined;
  if (!(typeof map === "string" && COLORMAPS.includes(map)) && !Array.isArray(stops)) {
    throw invalid("coloring.map must be a built-in colormap or { stops }");
  }
  if (sign !== undefined && !SIGNS.includes(sign)) {
    throw invalid('coloring.sign must be "auto", "pseudonormal" or "winding"');
  }
}

/** A request sent to the scene and not yet applied: applied once its key's status reaches `rev`. */
export interface InFlight<T> {
  value: T;
  rev: number;
}

/** A mesh the store tracks. */
export interface MeshEntry {
  handle: MeshHandle;
  /** Its id in status keys, kept: a removed mesh's id cannot be asked for. */
  id: number;
  /** Applied (frozen). */
  display: DisplayState;
  /** Last requested by the app (frozen). */
  desired: DisplayState;
  /**
   * The colouring the app last asked for (frozen): `desired` has it without
   * the targets that are out of the scene, and gets them back with them.
   */
  asked: DistanceColoring | null;
  /** The colouring last sent to the scene (frozen), or `null`. */
  sent: DistanceColoring | null;
  /** The colouring sent and not yet applied. */
  inflight?: InFlight<DistanceColoring | null>;
  field?: OwnedField;
  /** The status keys its state was last derived from (`history` aside), as indexed. */
  keys?: readonly string[];
}

/** The aspects of a section the store sets one by one. */
export const ASPECTS = ["plane", "meshes", "fill"] as const;
export type Aspect = (typeof ASPECTS)[number];

/** A section the store tracks. */
export interface SectionEntry {
  handle: SectionHandle;
  id: number;
  /** Applied (frozen). */
  applied: SectionParts;
  /** Last requested by the app (frozen). */
  desired: SectionParts;
  /** The meshes the app last asked for: `desired` has those in the scene. */
  asked: readonly MeshHandle[];
  /** Last sent to the scene (frozen). */
  sent: SectionParts;
  /** Aspects sent and not yet applied. */
  inflight: { [A in Aspect]?: InFlight<SectionParts[A]> };
  /** The meshes last sent may have failed: the next flush sends them again. */
  retry?: boolean;
  /** The status keys its state was last derived from (`history` aside), as indexed. */
  keys?: readonly string[];
}

/**
 * The aspect suffixes of a section's `set` keys (`section:<id>:<aspects>`),
 * made by the client's own `sectionAspects` over every combination of the
 * three aspects (the empty one gives `none`).
 */
export const ASPECT_KEYS: readonly string[] = [0, 1, 2, 3, 4, 5, 6, 7].map(
  (bits) =>
    sectionAspects({
      plane: bits & 1 ? { origin: [0, 0, 0], normal: [0, 0, 1] } : undefined,
      meshes: bits & 2 ? [] : undefined,
      fill: bits & 4 ? false : undefined,
    }).join("+") || "none",
);

export function invalid(message: string): FastMeshError {
  return new FastMeshError("INVALID_ARGUMENT", message);
}

/** The scene's colour rule for a declarative colouring by `field` (only the fields set). */
export function colorRule(field: FieldHandle, c: DistanceColoring): ColorRule {
  const rule: ColorRule = { field, map: c.map, range: c.range };
  if (c.below !== undefined) {
    rule.below = c.below;
  }
  if (c.above !== undefined) {
    rule.above = c.above;
  }
  if (c.center !== undefined) {
    rule.center = c.center;
  }
  if (c.base !== undefined) {
    rule.base = c.base;
  }
  if (c.nan !== undefined) {
    rule.nan = c.nan;
  }
  return rule;
}


/** Adds `entry` under each of `keys` in `deps`. */
export function addDeps<E>(deps: Map<string, Set<E>>, entry: E, keys: readonly string[]): void {
  for (const k of keys) {
    let set = deps.get(k);
    if (set === undefined) {
      set = new Set();
      deps.set(k, set);
    }
    set.add(entry);
  }
}

/** Removes `entry` from under each of `keys` in `deps`. */
export function dropDeps<E>(deps: Map<string, Set<E>>, entry: E, keys: readonly string[]): void {
  for (const k of keys) {
    const set = deps.get(k);
    if (set !== undefined && set.delete(entry) && set.size === 0) {
      deps.delete(k);
    }
  }
}

/** The first state in `"error"`, as a status, or `undefined`. */
export function firstError(states: Iterable<MeshState | SectionState>): Combined | undefined {
  for (const state of states) {
    if (state.status === "error") {
      return { status: "error", error: state.error };
    }
  }
  return undefined;
}

/** Whether two key lists are equal, in order. */
export function sameKeys(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((k, i) => k === b[i]);
}

