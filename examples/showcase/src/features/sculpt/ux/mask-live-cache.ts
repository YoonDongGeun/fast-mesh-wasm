// Incremental live-vertex cache updated from dirty triangle ranges and split triples.

export interface MaskLiveCache {
  slots: number;
  live: Uint8Array;
}

/** Materializes triangle-used vertex liveness once when no incremental cache exists. */
export function buildMaskLiveCache(indices: ArrayLike<number>, slots: number): MaskLiveCache {
  const live = new Uint8Array(slots);
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const a = indices[t];
    const b = indices[t + 1];
    const c = indices[t + 2];
    if (a === 0 && b === 0 && c === 0) {
      continue;
    }
    if (a >= 0 && a < slots) {
      live[a] = 1;
    }
    if (b >= 0 && b < slots) {
      live[b] = 1;
    }
    if (c >= 0 && c < slots) {
      live[c] = 1;
    }
  }
  return { slots, live };
}

/**
 * Updates `cache` incrementally over dirty triangle `[start, count]` ranges in
 * `O(dirty_ranges)`. Returns `null` when slots shrank or any dirty triangle is
 * a zeroed `(0, 0, 0)` removal slot that may have killed a vertex.
 */
export function updateMaskLiveFromRanges(
  cache: MaskLiveCache,
  indices: ArrayLike<number>,
  slots: number,
  ranges: readonly (readonly [number, number])[],
): MaskLiveCache | null {
  if (slots < cache.slots) {
    return null;
  }
  const triLimit = Math.floor(indices.length / 3);
  for (const [start, count] of ranges) {
    if (!Number.isInteger(start) || !Number.isInteger(count) || start < 0 || count < 0 || start + count > triLimit) {
      return null;
    }
    const end = start + count;
    for (let t = start; t < end; t++) {
      const i = 3 * t;
      const a = indices[i];
      const b = indices[i + 1];
      const c = indices[i + 2];
      if (
        (a === 0 && b === 0 && c === 0) ||
        !Number.isInteger(a) ||
        a < 0 ||
        a >= slots ||
        !Number.isInteger(b) ||
        b < 0 ||
        b >= slots ||
        !Number.isInteger(c) ||
        c < 0 ||
        c >= slots
      ) {
        return null;
      }
    }
  }
  let live = cache.live;
  if (slots > cache.slots) {
    live = new Uint8Array(slots);
    live.set(cache.live);
  }
  for (const [start, count] of ranges) {
    const end = start + count;
    for (let t = start; t < end; t++) {
      const i = 3 * t;
      live[indices[i]] = 1;
      live[indices[i + 1]] = 1;
      live[indices[i + 2]] = 1;
    }
  }
  return { slots, live };
}

/**
 * Updates `cache` in `O(splits)` across `splitStretched` capacity growth:
 * edge splits never kill existing live vertices and only append live midpoint
 * slots `[new, a, b]`.
 */
export function updateMaskLiveFromSplits(
  cache: MaskLiveCache,
  slots: number,
  splitTriples?: ArrayLike<number>,
): MaskLiveCache {
  const target = Math.max(cache.slots, slots);
  let live = cache.live;
  if (target > cache.slots) {
    live = new Uint8Array(target);
    live.set(cache.live);
    live.fill(1, cache.slots, target);
  }
  if (splitTriples !== undefined) {
    for (let k = 0; k < splitTriples.length; k++) {
      const id = splitTriples[k];
      if (id >= 0 && id < target) {
        live[id] = 1;
      }
    }
  }
  return { slots: target, live };
}

/** Builds a bitset marking `vertices` valid in `[0, slots)`. */
export function buildTrustedLiveBitset(vertices: ArrayLike<number>, slots: number): Uint8Array {
  const live = new Uint8Array(slots);
  for (let k = 0; k < vertices.length; k++) {
    const id = vertices[k];
    if (id >= 0 && id < slots) {
      live[id] = 1;
    }
  }
  return live;
}

/** Returns `false` if any non-inherited entry in `vertices` is dead or out of bounds. */
export function areMaskVerticesLive(
  vertices: ArrayLike<number>,
  live: Uint8Array,
  inherited?: ReadonlySet<number>,
): boolean {
  for (let k = 0; k < vertices.length; k++) {
    const id = vertices[k];
    if ((id < 0 || id >= live.length || live[id] === 0) && inherited?.has(id) !== true) {
      return false;
    }
  }
  return true;
}
