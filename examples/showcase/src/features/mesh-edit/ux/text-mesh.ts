// Solid text (#260): a string laid out in the bundled font, each glyph's
// outline split into filled regions (an outer contour and the holes inside
// it: the counters of A, B, 8), each region's caps triangulated and its side
// walls built between them, as one closed, welded, outward-wound mesh. The
// text lies in the XY plane, reading along +X with +Y up, and is extruded
// along +Z.
//
// Lengths are millimetres: the letter height is a capital's (the height of
// H), the depth is the extrusion, and the letter spacing is added between
// neighbouring letters. Lines (split at newlines) are centred on each other,
// and the text's box on the origin.
//
// The caps are triangulated with three.js's ear clipping (`ShapeUtils`),
// which takes holes. Ear clipping may leave out a point that lies exactly
// on a straight run of the outline, which would leave a gap beside the
// wall; such points are first removed from the outline, and any left out
// later are put back by splitting the triangle across them. A glyph that
// still does not close is left out and reported, so the mesh always closes.
import { ShapeUtils, Vector2 } from "three";
import {
  cleanContour,
  type Contour,
  extrudeLayoutWith,
  glyphRegions,
  isClosed,
  type LaidOutGlyph,
  repairOutline,
  signedArea,
  type TextLayout,
  type TextMesh,
  type TextRegion,
  triangulateRegionWith,
  weld,
} from "../../../shared/domain/contour-extrude";
import { glyphContours, type TypefaceFont } from "./text-font";
import { type TextParams, textParamsProblem } from "./text-params";

export {
  glyphRegions,
  isClosed,
  type LaidOutGlyph,
  repairOutline,
  signedArea,
  type TextLayout,
  type TextMesh,
  type TextRegion,
  weld,
};
export { DEFAULT_TEXT_PARAMS, MAX_CURVE_SEGMENTS, MAX_TEXT_CHARS, type TextParams, textParamsProblem } from "./text-params";

function triangulate2DShape(outer: Contour, holes: readonly Contour[]): number[][] {
  const vec = (c: Contour) => {
    const out: Vector2[] = [];
    for (let i = 0; i < c.length; i += 2) {
      out.push(new Vector2(c[i], c[i + 1]));
    }
    return out;
  };
  return ShapeUtils.triangulateShape(vec(outer), holes.map(vec));
}

/** The height of a capital in font units: the top of H, or 70% of the ascender without one. */
export function capHeight(font: TypefaceFont): number {
  const h = font.glyphs.H;
  if (h !== undefined) {
    let top = -Infinity;
    for (const c of glyphContours(h, 1)) {
      for (let i = 1; i < c.length; i += 2) {
        top = Math.max(top, c[i]);
      }
    }
    if (top > 0) {
      return top;
    }
  }
  return 0.7 * font.ascender;
}

/** One glyph laid out: its character and its contours in millimetres (`f32` values, cleaned). */
export function layoutText(font: TypefaceFont, p: Pick<TextParams, "text" | "size" | "spacing" | "curveSegments">): TextLayout {
  const scale = p.size / capHeight(font);
  const lineAdvance = (font.lineHeight ?? font.ascender - font.descender) * scale;
  const missing = new Set<string>();
  const raw: { char: string; contours: Contour[] }[] = [];
  const lines = p.text.replace(/\r\n?/g, "\n").split("\n");
  lines.forEach((line, row) => {
    const placed: { char: string; contours: Contour[] }[] = [];
    let pen = 0;
    const chars = Array.from(line.replace(/\t/g, " "));
    chars.forEach((ch, k) => {
      let glyph = font.glyphs[ch];
      if (glyph === undefined) {
        missing.add(ch);
        glyph = font.glyphs["?"] ?? { ha: font.resolution / 2 };
      }
      const y0 = -row * lineAdvance;
      const contours = glyphContours(glyph, p.curveSegments).map((c) => {
        const out: Contour = new Array<number>(c.length);
        for (let i = 0; i < c.length; i += 2) {
          out[i] = pen + c[i] * scale;
          out[i + 1] = y0 + c[i + 1] * scale;
        }
        return out;
      });
      if (contours.length > 0) {
        placed.push({ char: ch, contours });
      }
      pen += glyph.ha * scale + (k < chars.length - 1 ? p.spacing : 0);
    });
    // Centre the line on x = 0 by its advance.
    const shift = -pen / 2;
    for (const g of placed) {
      for (const c of g.contours) {
        for (let i = 0; i < c.length; i += 2) {
          c[i] += shift;
        }
      }
    }
    raw.push(...placed);
  });
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const g of raw) {
    for (const c of g.contours) {
      for (let i = 0; i < c.length; i += 2) {
        minX = Math.min(minX, c[i]);
        maxX = Math.max(maxX, c[i]);
        minY = Math.min(minY, c[i + 1]);
        maxY = Math.max(maxY, c[i + 1]);
      }
    }
  }
  if (!(maxX >= minX)) {
    return { glyphs: [], missing: [...missing], box: [0, 0, 0, 0] };
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  // Centred, then rounded to f32 (what the mesh stores) before cleaning, so
  // that the triangulation sees the very points the mesh is made of.
  const glyphs: LaidOutGlyph[] = [];
  for (const g of raw) {
    const contours: Contour[] = [];
    for (const c of g.contours) {
      const moved: Contour = new Array<number>(c.length);
      for (let i = 0; i < c.length; i += 2) {
        moved[i] = Math.fround(c[i] - cx);
        moved[i + 1] = Math.fround(c[i + 1] - cy);
      }
      const clean = cleanContour(moved);
      if (clean.length >= 6 && signedArea(clean) !== 0) {
        contours.push(clean);
      }
    }
    if (contours.length > 0) {
      glyphs.push({ char: g.char, contours });
    }
  }
  return { glyphs, missing: [...missing], box: [minX - cx, minY - cy, maxX - cx, maxY - cy] };
}

/**
 * Counter-clockwise triangles filling `region`, numbering its points outer
 * first, then each hole: every outline edge is an edge of exactly one
 * triangle, in the outline's direction. `null` when that cannot be had.
 */
export function triangulateRegion(region: TextRegion): number[][] | null {
  return triangulateRegionWith(region, triangulate2DShape);
}

/**
 * The closed mesh of `layout` extruded by `depth`: each glyph's regions
 * capped above and below and walled between, z from `z0` to `z0 + depth`,
 * then welded (equal positions share a vertex; triangles a weld collapses
 * are dropped).
 */
export function extrudeLayout(layout: TextLayout, depth: number, z0 = 0): TextMesh {
  return extrudeLayoutWith(layout, depth, z0, triangulate2DShape);
}

/**
 * The closed mesh of `p` in `font`, its box centred on the origin in X and
 * Y; z from 0 to the depth, or centred too with `centreZ`.
 */
export function buildTextMesh(font: TypefaceFont, p: TextParams, options: { centreZ?: boolean } = {}): TextMesh {
  const layout = layoutText(font, p);
  return extrudeLayout(layout, p.depth, options.centreZ === true ? -p.depth / 2 : 0);
}

/**
 * `mesh` (closed) with every edge at most `maxLength` long as seen along Z,
 * for a stamp that is to follow a curve: Place Mesh moves each vertex along
 * the surface normal by what the curve asks at its X and Y, so a triangle
 * wide in X and Y cuts straight through the curve, while the edges up the
 * walls never need splitting. Longest edges are split first, at their
 * middle, in every triangle that has them, so the mesh stays closed and
 * wound the same way; a split makes only shorter edges, so this ends.
 */
export function refineAcross(
  mesh: { positions: Float32Array; indices: Uint32Array },
  maxLength: number,
): { positions: Float32Array; indices: Uint32Array } {
  if (!(maxLength > 0)) {
    throw new Error("the longest edge must be above zero");
  }
  const pos = Array.from(mesh.positions);
  const tris = Array.from(mesh.indices);
  const limit = maxLength * maxLength;
  const key = (a: number, b: number) => Math.min(a, b) * KEY_STRIDE + Math.max(a, b);
  const trianglesOf = new Map<number, number[]>();
  for (let t = 0; t < tris.length / 3; t++) {
    for (let e = 0; e < 3; e++) {
      const k = key(tris[3 * t + e], tris[3 * t + ((e + 1) % 3)]);
      const list = trianglesOf.get(k);
      if (list === undefined) {
        trianglesOf.set(k, [t]);
      } else {
        list.push(t);
      }
    }
  }
  // A binary heap of edges over the limit: longest first, ties by key.
  const heapKey: number[] = [];
  const heapLen: number[] = [];
  const before = (i: number, j: number) =>
    heapLen[i] > heapLen[j] || (heapLen[i] === heapLen[j] && heapKey[i] < heapKey[j]);
  const swap = (i: number, j: number) => {
    [heapKey[i], heapKey[j]] = [heapKey[j], heapKey[i]];
    [heapLen[i], heapLen[j]] = [heapLen[j], heapLen[i]];
  };
  const pushEdge = (k: number) => {
    const a = Math.floor(k / KEY_STRIDE);
    const b = k - a * KEY_STRIDE;
    const len2 = (pos[3 * a] - pos[3 * b]) ** 2 + (pos[3 * a + 1] - pos[3 * b + 1]) ** 2;
    if (len2 <= limit) {
      return;
    }
    heapKey.push(k);
    heapLen.push(len2);
    for (let i = heapKey.length - 1; i > 0; ) {
      const up = (i - 1) >> 1;
      if (!before(i, up)) {
        break;
      }
      swap(i, up);
      i = up;
    }
  };
  const popEdge = (): number => {
    const top = heapKey[0];
    const lastKey = heapKey.pop() as number;
    const lastLen = heapLen.pop() as number;
    if (heapKey.length > 0) {
      heapKey[0] = lastKey;
      heapLen[0] = lastLen;
      for (let i = 0; ; ) {
        const left = 2 * i + 1;
        let best = i;
        if (left < heapKey.length && before(left, best)) {
          best = left;
        }
        if (left + 1 < heapKey.length && before(left + 1, best)) {
          best = left + 1;
        }
        if (best === i) {
          break;
        }
        swap(i, best);
        i = best;
      }
    }
    return top;
  };
  for (const k of trianglesOf.keys()) {
    pushEdge(k);
  }
  while (heapKey.length > 0) {
    const k = popEdge();
    const on = trianglesOf.get(k);
    if (on === undefined) {
      continue;
    }
    trianglesOf.delete(k);
    const a = Math.floor(k / KEY_STRIDE);
    const b = k - a * KEY_STRIDE;
    const m = pos.length / 3;
    for (let c = 0; c < 3; c++) {
      pos.push(Math.fround((pos[3 * a + c] + pos[3 * b + c]) / 2));
    }
    const made = new Set<number>();
    for (const t of on) {
      // The triangle as (p, q, r), with the edge p-q.
      let e = 0;
      while (key(tris[3 * t + e], tris[3 * t + ((e + 1) % 3)]) !== k) {
        e++;
      }
      const p = tris[3 * t + e];
      const q = tris[3 * t + ((e + 1) % 3)];
      const r = tris[3 * t + ((e + 2) % 3)];
      const half = tris.length / 3;
      tris[3 * t] = p;
      tris[3 * t + 1] = m;
      tris[3 * t + 2] = r;
      tris.push(m, q, r);
      const qr = trianglesOf.get(key(q, r)) as number[];
      qr[qr.indexOf(t)] = half;
      for (const [u, w, own] of [
        [p, m, [t]],
        [m, q, [half]],
        [m, r, [t, half]],
      ] as const) {
        const kk = key(u, w);
        const list = trianglesOf.get(kk);
        if (list === undefined) {
          trianglesOf.set(kk, [...own]);
        } else {
          list.push(...own);
        }
        made.add(kk);
      }
    }
    for (const kk of made) {
      pushEdge(kk);
    }
  }
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(tris) };
}

/** Vertex numbers in an edge key: `min * KEY_STRIDE + max` stays exact below 2^26 vertices. */
const KEY_STRIDE = 2 ** 26;

/** How finely a text stamp that follows a curve is cut: this many edges to a letter's height. */
export const FOLLOW_EDGES_PER_LETTER = 8;

/**
 * The outline of `p` as line segments at z = 0 (`[x0, y0, 0, x1, y1, 0, ...]`
 * per segment), centred as the mesh, and the radius of its box: what the
 * viewport shows of a text stamp before it is placed.
 */
export function textOutlineSegments(font: TypefaceFont, p: TextParams): { segments: Float32Array; radius: number } {
  const layout = layoutText(font, p);
  const out: number[] = [];
  for (const g of layout.glyphs) {
    for (const c of g.contours) {
      for (let i = 0; i < c.length; i += 2) {
        const j = (i + 2) % c.length;
        out.push(c[i], c[i + 1], 0, c[j], c[j + 1], 0);
      }
    }
  }
  const [minX, minY, maxX, maxY] = layout.box;
  return { segments: Float32Array.from(out), radius: Math.hypot(maxX - minX, maxY - minY) / 2 };
}
