// Pure 2D contour nesting, outline cleanup, region extrusion, closure check, and vertex welding
// shared between text mesh generation (`features/mesh-edit`) and polyline extrusion (`features/polylines`).
// Zero Three.js dependency: callers inject their 2D polygon+holes triangulator.

/** Flat closed polyline contour: `[x0, y0, x1, y1, ...]`. */
export type Contour = number[];

/** A filled 2D region: counter-clockwise outer contour and clockwise holes. */
export interface TextRegion {
  outer: Contour;
  holes: Contour[];
}

/** One glyph (or extruded curve group) laid out in 2D. */
export interface LaidOutGlyph {
  char: string;
  contours: Contour[];
}

/** A string or contour set laid out in 2D with missing glyph characters and bounds. */
export interface TextLayout {
  glyphs: LaidOutGlyph[];
  /** Characters drawn as `?` because the font has no glyph for them, each once. */
  missing: string[];
  /** The box of every outline point: `[minX, minY, maxX, maxY]`, centred on the origin. */
  box: [number, number, number, number];
}

/** Extruded, welded, closed solid mesh returned by `extrudeLayout`. */
export interface TextMesh {
  positions: Float32Array;
  indices: Uint32Array;
  missing: string[];
  skipped: string[];
  size: [number, number, number];
}

/** 2D polygon+holes triangulator returning `[a, b, c]` triangle index triples over `[...outer, ...holes.flat()]`. */
export type Triangulate2DFn = (outer: Contour, holes: readonly Contour[]) => number[][];

/** `c` without repeated points (the closing one too) or points exactly in line with their neighbours. */
export function cleanContour(c: Contour): Contour {
  let pts: number[] = [];
  for (let i = 0; i < c.length; i += 2) {
    const n = pts.length;
    if (n === 0 || pts[n - 2] !== c[i] || pts[n - 1] !== c[i + 1]) {
      pts.push(c[i], c[i + 1]);
    }
  }
  while (pts.length >= 4 && pts[0] === pts[pts.length - 2] && pts[1] === pts[pts.length - 1]) {
    pts.length -= 2;
  }
  for (let changed = true; changed && pts.length >= 6; ) {
    changed = false;
    const kept: number[] = [];
    const m = pts.length / 2;
    for (let i = 0; i < m; i++) {
      const p = (i + m - 1) % m;
      const q = (i + 1) % m;
      const ax = pts[2 * p];
      const ay = pts[2 * p + 1];
      const bx = pts[2 * i];
      const by = pts[2 * i + 1];
      const cx = pts[2 * q];
      const cy = pts[2 * q + 1];
      if ((by - ay) * (cx - bx) - (bx - ax) * (cy - by) === 0) {
        changed = true;
        for (let j = i + 1; j < m; j++) {
          kept.push(pts[2 * j], pts[2 * j + 1]);
        }
        break;
      }
      kept.push(bx, by);
    }
    pts = kept;
  }
  return pts;
}

/** The signed area of a closed polyline (positive counter-clockwise). */
export function signedArea(c: Contour): number {
  let a = 0;
  const n = c.length;
  for (let i = 0; i < n; i += 2) {
    const j = (i + 2) % n;
    a += c[i] * c[j + 1] - c[j] * c[i + 1];
  }
  return a / 2;
}

function inside(c: Contour, x: number, y: number): boolean {
  let hit = false;
  const n = c.length;
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
    const yi = c[i + 1];
    const yj = c[j + 1];
    if (yi > y !== yj > y && x < ((c[j] - c[i]) * (y - yi)) / (yj - yi) + c[i]) {
      hit = !hit;
    }
  }
  return hit;
}

function contourInside(a: Contour, b: Contour): boolean {
  const m = a.length / 2;
  let votes = 0;
  for (let k = 0; k < 3; k++) {
    const i = Math.floor((k * m) / 3);
    if (inside(b, a[2 * i], a[2 * i + 1])) {
      votes++;
    }
  }
  return votes >= 2;
}

function reverseContour(c: Contour): Contour {
  const out: Contour = new Array<number>(c.length);
  const m = c.length / 2;
  for (let i = 0; i < m; i++) {
    out[2 * i] = c[2 * (m - 1 - i)];
    out[2 * i + 1] = c[2 * (m - 1 - i) + 1];
  }
  return out;
}

/**
 * The filled regions of one glyph's contours, by nesting: a contour inside
 * an even number of others is an outer one, inside an odd number a hole of
 * the smallest outer one around it.
 */
export function glyphRegions(contours: readonly Contour[]): TextRegion[] {
  const n = contours.length;
  const area = contours.map((c) => Math.abs(signedArea(c)));
  const within: number[][] = contours.map(() => []);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (i !== j && area[j] > area[i] && contourInside(contours[i], contours[j])) {
        within[i].push(j);
      }
    }
  }
  const depth = within.map((w) => w.length);
  const regions = new Map<number, TextRegion>();
  const oriented = (c: Contour, ccw: boolean): Contour => (signedArea(c) > 0 === ccw ? c : reverseContour(c));
  for (let i = 0; i < n; i++) {
    if (depth[i] % 2 === 0) {
      regions.set(i, { outer: oriented(contours[i], true), holes: [] });
    }
  }
  for (let i = 0; i < n; i++) {
    if (depth[i] % 2 === 1) {
      let parent = -1;
      for (const j of within[i]) {
        if (depth[j] === depth[i] - 1 && (parent < 0 || area[j] < area[parent])) {
          parent = j;
        }
      }
      regions.get(parent)?.holes.push(oriented(contours[i], false));
    }
  }
  return [...regions.values()];
}

function cross2(p: readonly number[], a: number, b: number, c: number): number {
  return (p[2 * b] - p[2 * a]) * (p[2 * c + 1] - p[2 * a + 1]) - (p[2 * b + 1] - p[2 * a + 1]) * (p[2 * c] - p[2 * a]);
}

function onSegment(pts: readonly number[], p: number, q: number, v: number): boolean {
  const dx = pts[2 * q] - pts[2 * p];
  const dy = pts[2 * q + 1] - pts[2 * p + 1];
  const vx = pts[2 * v] - pts[2 * p];
  const vy = pts[2 * v + 1] - pts[2 * p + 1];
  const len2 = dx * dx + dy * dy;
  const t = vx * dx + vy * dy;
  return Math.abs(dx * vy - dy * vx) <= 1e-9 * len2 && t > 0 && t < len2;
}

/**
 * Puts back outline points the triangulation left out: while an outline
 * edge is missing, the triangle edge running straight over one of its ends
 * is split there. True when every outline edge is then present.
 */
export function repairOutline(pts: readonly number[], tris: number[][], ringEdges: readonly [number, number][]): boolean {
  const n = pts.length / 2;
  const key = (a: number, b: number) => a * n + b;
  for (let guard = 0; guard <= ringEdges.length; guard++) {
    const have = new Set<number>();
    for (const [a, b, c] of tris) {
      have.add(key(a, b));
      have.add(key(b, c));
      have.add(key(c, a));
    }
    const gap = ringEdges.find(([u, w]) => !have.has(key(u, w)));
    if (gap === undefined) {
      return true;
    }
    let split = false;
    for (let t = 0; t < tris.length && !split; t++) {
      for (let e = 0; e < 3 && !split; e++) {
        const p = tris[t][e];
        const q = tris[t][(e + 1) % 3];
        const r = tris[t][(e + 2) % 3];
        for (const v of gap) {
          if (v !== p && v !== q && onSegment(pts, p, q, v)) {
            tris[t] = [p, v, r];
            tris.push([v, q, r]);
            split = true;
            break;
          }
        }
      }
    }
    if (!split) {
      return false;
    }
  }
  return false;
}

/** Triangulates and repairs `region` using an injected 2D ear-clipping triangulator. */
export function triangulateRegionWith(region: TextRegion, triangulate2D: Triangulate2DFn): number[][] | null {
  const rings = [region.outer, ...region.holes];
  const pts: number[] = [];
  const ringEdges: [number, number][] = [];
  for (const ring of rings) {
    const start = pts.length / 2;
    const m = ring.length / 2;
    for (let i = 0; i < m; i++) {
      ringEdges.push([start + i, start + ((i + 1) % m)]);
    }
    for (const v of ring) {
      pts.push(v);
    }
  }
  const tris = triangulate2D(region.outer, region.holes);
  let total = 0;
  for (const [a, b, c] of tris) {
    total += cross2(pts, a, b, c);
  }
  if (total < 0) {
    for (const t of tris) {
      [t[1], t[2]] = [t[2], t[1]];
    }
  }
  return repairOutline(pts, tris, ringEdges) ? tris : null;
}

/**
 * Whether `indices` close up: every edge is used once each way (so every
 * edge has two triangles, wound consistently).
 */
export function isClosed(indices: ArrayLike<number>): boolean {
  let top = 0;
  for (let i = 0; i < indices.length; i++) {
    top = Math.max(top, indices[i]);
  }
  const n = top + 1;
  const count = new Map<number, number>();
  for (let t = 0; t < indices.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const k = indices[t + e] * n + indices[t + ((e + 1) % 3)];
      count.set(k, (count.get(k) ?? 0) + 1);
    }
  }
  for (const [k, c] of count) {
    const a = Math.floor(k / n);
    const b = k - a * n;
    if (c !== 1 || count.get(b * n + a) !== 1) {
      return false;
    }
  }
  return true;
}

/** `positions` and `indices` with equal positions sharing one vertex, collapsed triangles dropped. */
export function weld(positions: readonly number[], indices: readonly number[]): { positions: Float32Array; indices: Uint32Array } {
  const f32 = Float32Array.from(positions, (v) => v + 0);
  const bits = new Uint32Array(f32.buffer);
  const vertexCount = f32.length / 3;
  const buckets = new Map<number, number[]>();
  const remap = new Uint32Array(vertexCount);
  const out: number[] = [];
  const firstOf: number[] = [];
  for (let v = 0; v < vertexCount; v++) {
    const x = bits[3 * v];
    const y = bits[3 * v + 1];
    const z = bits[3 * v + 2];
    const h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) >>> 0;
    let bucket = buckets.get(h);
    if (bucket === undefined) {
      bucket = [];
      buckets.set(h, bucket);
    }
    let id = -1;
    for (const cand of bucket) {
      const w = firstOf[cand];
      if (bits[3 * w] === x && bits[3 * w + 1] === y && bits[3 * w + 2] === z) {
        id = cand;
        break;
      }
    }
    if (id < 0) {
      id = firstOf.length;
      firstOf.push(v);
      bucket.push(id);
      out.push(f32[3 * v], f32[3 * v + 1], f32[3 * v + 2]);
    }
    remap[v] = id;
  }
  const tris: number[] = [];
  for (let t = 0; t < indices.length; t += 3) {
    const a = remap[indices[t]];
    const b = remap[indices[t + 1]];
    const c = remap[indices[t + 2]];
    if (a !== b && b !== c && c !== a) {
      tris.push(a, b, c);
    }
  }
  return { positions: Float32Array.from(out), indices: Uint32Array.from(tris) };
}

/**
 * The closed mesh of `layout` extruded by `depth`: each glyph's regions
 * capped above and below and walled between, z from `z0` to `z0 + depth`,
 * then welded (equal positions share a vertex; triangles a weld collapses
 * are dropped).
 */
export function extrudeLayoutWith(
  layout: TextLayout,
  depth: number,
  z0: number,
  triangulate2D: Triangulate2DFn,
): TextMesh {
  const positions: number[] = [];
  const indices: number[] = [];
  const skipped: string[] = [];
  const z1 = Math.fround(z0 + depth);
  const zb = Math.fround(z0);
  for (const glyph of layout.glyphs) {
    const startV = positions.length;
    const startT = indices.length;
    let ok = true;
    for (const region of glyphRegions(glyph.contours)) {
      const tris = triangulateRegionWith(region, triangulate2D);
      if (tris === null) {
        ok = false;
        break;
      }
      const rings = [region.outer, ...region.holes];
      const base = positions.length / 3;
      let count = 0;
      for (const ring of rings) {
        count += ring.length / 2;
      }
      const bottom = (i: number) => base + i;
      const top = (i: number) => base + count + i;
      for (const z of [zb, z1]) {
        for (const ring of rings) {
          for (let i = 0; i < ring.length; i += 2) {
            positions.push(ring[i], ring[i + 1], z);
          }
        }
      }
      for (const [a, b, c] of tris) {
        indices.push(top(a), top(b), top(c), bottom(a), bottom(c), bottom(b));
      }
      let start = 0;
      for (const ring of rings) {
        const m = ring.length / 2;
        for (let i = 0; i < m; i++) {
          const u = start + i;
          const w = start + ((i + 1) % m);
          indices.push(bottom(u), bottom(w), top(w), bottom(u), top(w), top(u));
        }
        start += m;
      }
    }
    if (!ok || !isClosed(indices.slice(startT))) {
      positions.length = startV;
      indices.length = startT;
      if (!skipped.includes(glyph.char)) {
        skipped.push(glyph.char);
      }
    }
  }
  const welded = weld(positions, indices);
  const [minX, minY, maxX, maxY] = layout.box;
  return {
    ...welded,
    missing: layout.missing,
    skipped,
    size: [maxX - minX, maxY - minY, layout.glyphs.length > 0 ? depth : 0],
  };
}
