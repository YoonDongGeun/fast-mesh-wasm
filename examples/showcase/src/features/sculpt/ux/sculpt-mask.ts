// ---- Sculpt mask (#130) ----
//
// A painted protected region the deform brushes leave in place: the mask
// stores the painted vertex slots, and every dab carries the ones it can
// reach to the engine, which holds them byte-identical while the free
// vertices move (see `viewport/mask-protect.ts`).
//
// The storage contract answers #130's question against #106's selection
// contract. A selection snapshot pins the mesh's content stamp, so the
// engine throws `STALE_SELECTION` after any edit — including the stroke's
// own position-only dabs, which would kill a mask mid-stroke. The showcase
// mask therefore pins the vertex ids instead of the stamp: ids are stable
// across position-only edits (inflate/relax/grab move vertices without
// touching slots), so the mask survives the strokes it protects. It fails
// loudly — `checkMask` throws `STALE_SELECTION`, the same code — as soon as
// the ids stop naming live vertices: a masked slot out of range, or no
// longer used by a live triangle (a collapse, compact, weld or isolate took
// it). Surviving cases re-verify cheaply: splits add slots but keep the old
// vertices alive, so a split stroke's mask carries over (the new vertices
// land unmasked, unless they split a masked edge: those join the mask, see
// `inherited`); undo/redo restores the buffers, and the mask with them
// when its ids are live again. The documented hole: a merge or compact can
// remap ids while keeping them live, silently re-pointing the mask —
// reselect after structural repairs, as with #106 selections.
import type { FastMeshErrorCode, MeshHandle } from "fast-mesh-wasm";

/**
 * A painted protected region on one mesh: the masked vertex slots,
 * ascending, and the vertex slot count when painted (a topology edit that
 * grows or compacts the slots re-verifies against this).
 */
export interface SculptMask {
  /** The mesh the slots belong to. */
  mesh: MeshHandle;
  /** The masked vertex slots, ascending. */
  vertices: Uint32Array;
  /** `positions().length / 3` when painted; see the contract above. */
  slots: number;
  /**
   * The slots in `vertices` no one painted: splits between masked vertices,
   * held like them. An undo takes them with the split and a redo brings them
   * back, so one dying says nothing about the mask: it is skipped, not stale.
   */
  inherited?: ReadonlySet<number>;
}

/**
 * Whether the mask still names live vertices of `mesh` over its current
 * buffers: every masked slot in range and used by a live triangle. Removed
 * slots read `0, 0, 0`, so triples of three zeros are skipped — mirroring the
 * engine's `buildTopology`, where a genuine all-zero triangle is degenerate
 * (zero area) and losing it is harmless. One pass over the triangles, then one
 * over the mask: painting calls this per dab. The stroke start and
 * paint/invert paths call `checkMask` to fail loudly instead.
 */
export function maskUsable(
  mask: Pick<SculptMask, "vertices" | "slots" | "inherited">,
  indices: ArrayLike<number>,
  slots: number,
): boolean {
  // A slots mismatch (splits grew the mesh, a compact shrank it) never
  // fails on its own: the ids may still name the same vertices (splits only
  // add), so liveness below decides. An empty mask protects nothing.
  if (mask.vertices.length === 0) {
    return true;
  }
  const used = new Uint8Array(slots);
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const a = indices[t];
    const b = indices[t + 1];
    const c = indices[t + 2];
    if (a === 0 && b === 0 && c === 0) {
      continue;
    }
    if (a < slots) {
      used[a] = 1;
    }
    if (b < slots) {
      used[b] = 1;
    }
    if (c < slots) {
      used[c] = 1;
    }
  }
  for (let k = 0; k < mask.vertices.length; k++) {
    const id = mask.vertices[k];
    if ((!Number.isInteger(id) || id < 0 || id >= slots || used[id] === 0) && mask.inherited?.has(id) !== true) {
      return false;
    }
  }
  return true;
}

/**
 * What {@link checkMask} throws: the showcase twin of the engine's
 * `FastMeshError`, carrying the same machine-readable `code`
 * (`"INVALID_ARGUMENT"` for the wrong mesh, `"STALE_SELECTION"` once a
 * topology edit takes a masked vertex). A local class — not the engine's —
 * so this pure module stays importable without the wasm build (like every
 * other headless-tested showcase module); catch sites treat both by `code`.
 */
export class MaskError extends Error {
  /** What went wrong; the same codes the engine reports stale selections with. */
  readonly code: FastMeshErrorCode;

  constructor(code: FastMeshErrorCode, message: string) {
    super(message);
    this.name = "MaskError";
    this.code = code;
  }
}

/**
 * Fails loudly when `mask` is not for `mesh` or no longer usable over its
 * current buffers: `INVALID_ARGUMENT` for the wrong mesh (like the
 * engine's `checkSelection`), `STALE_SELECTION` once a topology edit took a
 * masked vertex (repaint it). Callers clear the stored mask on the throw.
 */
export function checkMask(
  mask: SculptMask,
  mesh: MeshHandle,
  indices: ArrayLike<number>,
  slots: number,
): void {
  if (mask === null || typeof mask !== "object" || mask.mesh !== mesh) {
    throw new MaskError("INVALID_ARGUMENT", "the mask is not for this mesh");
  }
  if (!maskUsable(mask, indices, slots)) {
    throw new MaskError("STALE_SELECTION", "the mask predates the mesh's latest topology edit; repaint it");
  }
}

/**
 * The sphere-brush paint: every live vertex within `radius` of `center`
 * (squared distances, `<=`, like the engine's `brushPick`), ascending. Dead
 * slots and out-of-range ids never paint.
 */
export function paintMaskIds(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
  slots: number,
  center: readonly [number, number, number],
  radius: number,
): Uint32Array {
  const used = new Uint8Array(slots);
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const a = indices[t];
    const b = indices[t + 1];
    const c = indices[t + 2];
    if (a === 0 && b === 0 && c === 0) {
      continue;
    }
    if (a >= 0 && a < slots) {
      used[a] = 1;
    }
    if (b >= 0 && b < slots) {
      used[b] = 1;
    }
    if (c >= 0 && c < slots) {
      used[c] = 1;
    }
  }
  const r2 = radius * radius;
  const out: number[] = [];
  for (let v = 0; v < slots; v++) {
    if (used[v] === 0) {
      continue;
    }
    const dx = positions[v * 3] - center[0];
    const dy = positions[v * 3 + 1] - center[1];
    const dz = positions[v * 3 + 2] - center[2];
    if (dx * dx + dy * dy + dz * dz <= r2) {
      out.push(v);
    }
  }
  return Uint32Array.from(out);
}

/** The sorted union of two ascending id lists (paint accumulates through this). */
export function unionMaskIds(a: ArrayLike<number>, b: ArrayLike<number>): Uint32Array {
  const out: number[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const x = a[i];
    const y = b[j];
    if (x === y) {
      out.push(x);
      i++;
      j++;
    } else if (x < y) {
      out.push(x);
      i++;
    } else {
      out.push(y);
      j++;
    }
  }
  while (i < a.length) {
    out.push(a[i++]);
  }
  while (j < b.length) {
    out.push(b[j++]);
  }
  return Uint32Array.from(out);
}

/**
 * Inverts a mask over the mesh's current buffers: every live vertex outside
 * it, ascending. The engine's `selectInvert` needs a live selection; this
 * takes the same universe without one, so invert works freshly painted.
 */
export function invertMaskIds(
  masked: ArrayLike<number>,
  indices: ArrayLike<number>,
  slots: number,
): Uint32Array {
  const used = new Uint8Array(slots);
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const a = indices[t];
    const b = indices[t + 1];
    const c = indices[t + 2];
    if (a === 0 && b === 0 && c === 0) {
      continue;
    }
    if (a >= 0 && a < slots) {
      used[a] = 1;
    }
    if (b >= 0 && b < slots) {
      used[b] = 1;
    }
    if (c >= 0 && c < slots) {
      used[c] = 1;
    }
  }
  const inSet = new Set<number>();
  for (let k = 0; k < masked.length; k++) {
    inSet.add(masked[k]);
  }
  const out: number[] = [];
  for (let v = 0; v < slots; v++) {
    if (used[v] === 1 && !inSet.has(v)) {
      out.push(v);
    }
  }
  return Uint32Array.from(out);
}
