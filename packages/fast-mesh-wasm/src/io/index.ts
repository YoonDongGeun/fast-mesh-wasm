// Mesh exporters and the glTF importer: the session's meshes out to STL, OBJ,
// PLY and glTF, and glTF 2.0 assets (binary `.glb` or JSON `.gltf` with
// embedded buffers) back in as one mesh per (node, primitive).
// Pure TypeScript over a {@link SceneLike}: they read `scene.views(mesh)`
// (positions, indices, normals, colors, UVs), so meshes edited, repaired or
// colored in the session export as they are. No WebAssembly, no Worker
// wiring: `store.scene` is a `SceneLike` with synchronous views for both
// local and Worker scenes.
//
// Every exporter returns fresh bytes (`Uint8Array`; ASCII formats UTF-8
// encoded), compacting dead slots away: only the vertices the live
// triangles use are written. A triangle slot reading `0, 0, 0` is dead (a
// genuinely degenerate live `(0, 0, 0)` triangle exports the same way, as
// in the three.js adapter).
//
// The writers are streaming-friendly for 1M+ triangles: binary formats go
// into one preallocated buffer in a single pass, ASCII ones accumulate
// per-triangle chunks joined once.
import type { MeshHandle } from "../handles.js";
import type { SceneLike } from "../scene-like.js";
import type { EncoderModule, Mesh, MeshBuilder } from "draco3d";

/** Shared by every exporter: whether local render coordinates are mapped to the world. */
export interface ExportOptions {
  /**
   * Map the mesh through `scene.matrix4(mesh)` (placement and origin) before
   * writing, so the file holds world coordinates. Defaults to `true`; pass
   * `false` for the local render coordinates in `views(mesh).positions()`.
   * Normals follow through the inverse-transpose rotation.
   *
   * Every format is written from `f32` positions: far from the world origin
   * world ones are rounded to its steps there (0.008 at 1e5). The local ones
   * are as precise as the mesh wherever it is; place the file by
   * `scene.matrix4(mesh)`.
   */
  applyPlacement?: boolean;
}

/** Options of {@link exportSTL}. */
export interface StlExportOptions extends ExportOptions {
  /**
   * Write binary STL (one 50-byte record per triangle). Defaults to `true`;
   * `false` writes ASCII STL (`solid name ... endsolid name`).
   */
  binary?: boolean;
  /** The `solid` name (ASCII) and 80-byte header text (binary). Defaults to `"mesh"`. */
  name?: string;
}

/** Options of {@link exportOBJ}. */
export interface ObjExportOptions extends ExportOptions {
  /** The `o` object name. Defaults to `"mesh"`. */
  name?: string;
  /** Append `r g b` 0..1 vertex colors on `v` lines when present. Defaults to `true`. */
  vertexColors?: boolean;
}

/** Options of {@link exportPLY}. */
export interface PlyExportOptions extends ExportOptions {
  /**
   * Write binary little-endian PLY (`binary_little_endian 1.0`). Defaults to
   * `true`; `false` writes ASCII (`ascii`) PLY.
   */
  binary?: boolean;
}

/** Options of {@link exportGLTF}. */
export interface GltfExportOptions extends ExportOptions {
  /**
   * Write a binary `.glb` (JSON + BIN chunks). Defaults to `true`; `false`
   * writes a `.gltf` JSON whose buffer is an embedded base64 data URI, so the
   * result stays a single value either way.
   */
  binary?: boolean;
  /** The glTF asset's `generator` string. Defaults to `"fast-mesh-wasm"`. */
  generator?: string;
  /** The mesh and node names. Defaults to `"mesh"`. */
  name?: string;
  /**
   * Compress the primitive with Draco (`KHR_draco_mesh_compression`) instead
   * of raw buffer views. Defaults to `false`; with `true` the call is async
   * (a `Promise<Uint8Array>`), encoding through the draco3d encoder (WASM),
   * which lazy-loads like the decoder. Reads back through
   * {@link importGLTFAsync}.
   */
  draco?: boolean;
  /**
   * The Draco encoder settings (quantization, compression level, face-order
   * preservation, encoder module). Only read when `draco` is `true`; the
   * attributes themselves always come from the mesh.
   */
  dracoOptions?: DracoCompressionOptions;
}

/** Compacted mesh data: only what live triangles use, placement applied. */
interface Snapshot {
  /** 3 floats per vertex. */
  positions: Float32Array;
  /** 3 floats per vertex, or `null` without usable normals. */
  normals: Float32Array | null;
  /** 4 bytes (RGBA) per vertex, or `null` without usable colors. */
  colors: Uint8Array | null;
  /** 2 floats per vertex, or `null` without UVs. */
  uvs: Float32Array | null;
  /** 3 compacted vertex ids per live triangle. */
  indices: Uint32Array;
  /** Live triangles. */
  triangles: number;
}

/**
 * Reads the mesh's views, copies them (views borrow wasm memory and die on
 * the next scene call), drops dead slots and optionally applies the
 * placement. Throws when the handle is unknown, like `views` does.
 */
function snapshot(scene: SceneLike, mesh: MeshHandle, options?: ExportOptions): Snapshot {
  const views = scene.views(mesh);
  // Copy first: a later `matrix4` call is read-only on `Scene`, but other
  // `SceneLike` hosts are free to move buffers on any call.
  const positions = views.positions().slice();
  const indices = views.indices().slice();
  const rawNormals = views.normals();
  const rawColors = views.colors();
  const rawUvs = views.uvs?.() ?? null;
  const vertexSlots = positions.length / 3;
  const triangleSlots = indices.length / 3;
  // `Scene` normals can lag the slots on `"lazy"`/`"manual"` meshes until
  // `update()`: only use a full-length buffer.
  const normals =
    rawNormals !== null && rawNormals !== undefined && rawNormals.length >= positions.length
      ? rawNormals.slice()
      : null;
  const colors =
    rawColors !== null && rawColors !== undefined && rawColors.length >= (4 / 3) * positions.length
      ? rawColors.slice()
      : null;
  const uvs = rawUvs !== null && rawUvs.length >= (2 / 3) * positions.length ? rawUvs.slice() : null;

  // Live triangles, compacting vertices to the ones they use. Dead slots
  // read `0, 0, 0`; the remap drops unreferenced (dead) vertex slots.
  const remap = new Int32Array(vertexSlots).fill(-1);
  const kept = new Uint32Array(indices.length);
  let triangles = 0;
  let vertices = 0;
  for (let t = 0; t < triangleSlots; t++) {
    const a = indices[3 * t];
    const b = indices[3 * t + 1];
    const c = indices[3 * t + 2];
    if (a === 0 && b === 0 && c === 0) {
      continue;
    }
    for (const v of [a, b, c]) {
      if (v >= vertexSlots) {
        throw new Error(`fast-mesh-wasm/io: triangle ${t} indexes missing vertex ${v}`);
      }
      if (remap[v] === -1) {
        remap[v] = vertices++;
      }
    }
    kept[3 * triangles] = remap[a];
    kept[3 * triangles + 1] = remap[b];
    kept[3 * triangles + 2] = remap[c];
    triangles++;
  }
  const outPositions = new Float32Array(3 * vertices);
  const outNormals = normals !== null ? new Float32Array(3 * vertices) : null;
  const outColors = colors !== null ? new Uint8Array(4 * vertices) : null;
  const outUvs = uvs !== null ? new Float32Array(2 * vertices) : null;
  for (let v = 0; v < vertexSlots; v++) {
    const to = remap[v];
    if (to === -1) {
      continue;
    }
    outPositions[3 * to] = positions[3 * v];
    outPositions[3 * to + 1] = positions[3 * v + 1];
    outPositions[3 * to + 2] = positions[3 * v + 2];
    if (outNormals !== null && normals !== null) {
      outNormals[3 * to] = normals[3 * v];
      outNormals[3 * to + 1] = normals[3 * v + 1];
      outNormals[3 * to + 2] = normals[3 * v + 2];
    }
    if (outColors !== null && colors !== null) {
      outColors[4 * to] = colors[4 * v];
      outColors[4 * to + 1] = colors[4 * v + 1];
      outColors[4 * to + 2] = colors[4 * v + 2];
      outColors[4 * to + 3] = colors[4 * v + 3];
    }
    if (outUvs !== null && uvs !== null) {
      outUvs[2 * to] = uvs[2 * v];
      outUvs[2 * to + 1] = uvs[2 * v + 1];
    }
  }

  if (options?.applyPlacement !== false) {
    applyMatrix(scene.matrix4(mesh), outPositions, outNormals);
  }
  return {
    positions: outPositions,
    normals: outNormals,
    colors: outColors,
    uvs: outUvs,
    indices: kept.subarray(0, 3 * triangles),
    triangles,
  };
}

/**
 * Maps positions through the column-major world matrix and normals through
 * its inverse-transpose (renormalized), in place.
 */
function applyMatrix(m: ArrayLike<number>, positions: Float32Array, normals: Float32Array | null): void {
  const m00 = m[0];
  const m01 = m[1];
  const m02 = m[2];
  const m10 = m[4];
  const m11 = m[5];
  const m12 = m[6];
  const m20 = m[8];
  const m21 = m[9];
  const m22 = m[10];
  const tx = m[12];
  const ty = m[13];
  const tz = m[14];
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i];
    const y = positions[i + 1];
    const z = positions[i + 2];
    positions[i] = m00 * x + m10 * y + m20 * z + tx;
    positions[i + 1] = m01 * x + m11 * y + m21 * z + ty;
    positions[i + 2] = m02 * x + m12 * y + m22 * z + tz;
  }
  if (normals === null) {
    return;
  }
  // Inverse-transpose of the 3x3, so non-uniform placements keep normals
  // perpendicular. Falls back to the untransformed normal when singular.
  const a00 = m11 * m22 - m12 * m21;
  const a01 = m12 * m20 - m10 * m22;
  const a02 = m10 * m21 - m11 * m20;
  const det = m00 * a00 + m01 * a01 + m02 * a02;
  if (!(Math.abs(det) > 1e-30)) {
    return;
  }
  const s = 1 / det;
  // The cofactors over the determinant, column-major like `m` (n01 is the
  // second row of the first column).
  const n00 = a00 * s;
  const n10 = (m02 * m21 - m01 * m22) * s;
  const n20 = (m01 * m12 - m02 * m11) * s;
  const n01 = a01 * s;
  const n11 = (m00 * m22 - m02 * m20) * s;
  const n21 = (m02 * m10 - m00 * m12) * s;
  const n02 = a02 * s;
  const n12 = (m01 * m20 - m00 * m21) * s;
  const n22 = (m00 * m11 - m01 * m10) * s;
  for (let i = 0; i < normals.length; i += 3) {
    const x = normals[i];
    const y = normals[i + 1];
    const z = normals[i + 2];
    const rx = n00 * x + n10 * y + n20 * z;
    const ry = n01 * x + n11 * y + n21 * z;
    const rz = n02 * x + n12 * y + n22 * z;
    const len = Math.hypot(rx, ry, rz);
    if (len > 1e-30) {
      normals[i] = rx / len;
      normals[i + 1] = ry / len;
      normals[i + 2] = rz / len;
    }
  }
}

/** The geometric normal of triangle `t`, or zeros when degenerate. */
function facetNormal(positions: Float32Array, indices: ArrayLike<number>, t: number, out: Float32Array): void {
  const a = 3 * indices[3 * t];
  const b = 3 * indices[3 * t + 1];
  const c = 3 * indices[3 * t + 2];
  const ux = positions[b] - positions[a];
  const uy = positions[b + 1] - positions[a + 1];
  const uz = positions[b + 2] - positions[a + 2];
  const vx = positions[c] - positions[a];
  const vy = positions[c + 1] - positions[a + 1];
  const vz = positions[c + 2] - positions[a + 2];
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz);
  out[0] = len > 0 ? nx / len : 0;
  out[1] = len > 0 ? ny / len : 0;
  out[2] = len > 0 ? nz / len : 0;
}

/**
 * Binary STL: an 80-byte header, the triangle count, then 50 bytes per
 * triangle (normal, three corners as f32, a zero attribute word).
 */
export function exportSTL(scene: SceneLike, mesh: MeshHandle, options?: StlExportOptions): Uint8Array {
  const snap = snapshot(scene, mesh, options);
  if (options?.binary === false) {
    return new TextEncoder().encode(exportSTLAscii(snap, options?.name ?? "mesh"));
  }
  const bytes = new Uint8Array(84 + 50 * snap.triangles);
  const header = `exported by fast-mesh-wasm${options?.name !== undefined ? ` (${options.name})` : ""}`;
  bytes.set(new TextEncoder().encode(header).subarray(0, 80), 0);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  view.setUint32(80, snap.triangles, true);
  const n = new Float32Array(3);
  const useNormals = snap.normals !== null;
  for (let t = 0; t < snap.triangles; t++) {
    if (useNormals) {
      // Per-vertex normals collapse to the facet average, renormalized.
      const nx =
        (snap.normals as Float32Array)[3 * snap.indices[3 * t]] +
        (snap.normals as Float32Array)[3 * snap.indices[3 * t + 1]] +
        (snap.normals as Float32Array)[3 * snap.indices[3 * t + 2]];
      const ny =
        (snap.normals as Float32Array)[3 * snap.indices[3 * t] + 1] +
        (snap.normals as Float32Array)[3 * snap.indices[3 * t + 1] + 1] +
        (snap.normals as Float32Array)[3 * snap.indices[3 * t + 2] + 1];
      const nz =
        (snap.normals as Float32Array)[3 * snap.indices[3 * t] + 2] +
        (snap.normals as Float32Array)[3 * snap.indices[3 * t + 1] + 2] +
        (snap.normals as Float32Array)[3 * snap.indices[3 * t + 2] + 2];
      const len = Math.hypot(nx, ny, nz);
      n[0] = len > 0 ? nx / len : 0;
      n[1] = len > 0 ? ny / len : 0;
      n[2] = len > 0 ? nz / len : 0;
    } else {
      facetNormal(snap.positions, snap.indices, t, n);
    }
    let at = 84 + 50 * t;
    view.setFloat32(at, n[0], true);
    view.setFloat32(at + 4, n[1], true);
    view.setFloat32(at + 8, n[2], true);
    at += 12;
    for (let k = 0; k < 3; k++) {
      const v = 3 * snap.indices[3 * t + k];
      view.setFloat32(at, snap.positions[v], true);
      view.setFloat32(at + 4, snap.positions[v + 1], true);
      view.setFloat32(at + 8, snap.positions[v + 2], true);
      at += 12;
    }
    view.setUint16(at, 0, true);
  }
  return bytes;
}

function exportSTLAscii(snap: Snapshot, name: string): string {
  const parts: string[] = [`solid ${name}\n`];
  const n = new Float32Array(3);
  for (let t = 0; t < snap.triangles; t++) {
    facetNormal(snap.positions, snap.indices, t, n);
    parts.push(`facet normal ${n[0]} ${n[1]} ${n[2]}\n outer loop\n`);
    for (let k = 0; k < 3; k++) {
      const v = 3 * snap.indices[3 * t + k];
      parts.push(`  vertex ${snap.positions[v]} ${snap.positions[v + 1]} ${snap.positions[v + 2]}\n`);
    }
    parts.push(" endloop\nendfacet\n");
  }
  parts.push(`endsolid ${name}\n`);
  return parts.join("");
}

/**
 * Wavefront OBJ: `v` positions (with `r g b` 0..1 suffixes where the mesh
 * is colored, a widely read extension), `vn` normals where present, and
 * `f` faces (`v//vn` with normals, else `v`). 1-based.
 */
export function exportOBJ(scene: SceneLike, mesh: MeshHandle, options?: ObjExportOptions): Uint8Array {
  const snap = snapshot(scene, mesh, options);
  const name = options?.name ?? "mesh";
  const vertices = snap.positions.length / 3;
  const useColors = snap.colors !== null && options?.vertexColors !== false;
  const parts: string[] = [`o ${name}\n`];
  for (let v = 0; v < vertices; v++) {
    if (useColors && snap.colors !== null) {
      const r = (snap.colors[4 * v] / 255).toPrecision(8);
      const g = (snap.colors[4 * v + 1] / 255).toPrecision(8);
      const b = (snap.colors[4 * v + 2] / 255).toPrecision(8);
      parts.push(`v ${snap.positions[3 * v]} ${snap.positions[3 * v + 1]} ${snap.positions[3 * v + 2]} ${r} ${g} ${b}\n`);
    } else {
      parts.push(`v ${snap.positions[3 * v]} ${snap.positions[3 * v + 1]} ${snap.positions[3 * v + 2]}\n`);
    }
  }
  const useNormals = snap.normals !== null;
  if (useNormals) {
    for (let v = 0; v < vertices; v++) {
      parts.push(
        `vn ${(snap.normals as Float32Array)[3 * v]} ${(snap.normals as Float32Array)[3 * v + 1]} ${(snap.normals as Float32Array)[3 * v + 2]}\n`,
      );
    }
  }
  for (let t = 0; t < snap.triangles; t++) {
    const a = snap.indices[3 * t] + 1;
    const b = snap.indices[3 * t + 1] + 1;
    const c = snap.indices[3 * t + 2] + 1;
    parts.push(useNormals ? `f ${a}//${a} ${b}//${b} ${c}//${c}\n` : `f ${a} ${b} ${c}\n`);
  }
  return new TextEncoder().encode(parts.join(""));
}

/**
 * Stanford PLY: `x y z` floats, `nx ny nz` where normals exist, `red green
 * blue alpha` uchar where colors exist, and `vertex_indices` faces.
 */
export function exportPLY(scene: SceneLike, mesh: MeshHandle, options?: PlyExportOptions): Uint8Array {
  const snap = snapshot(scene, mesh, options);
  const vertices = snap.positions.length / 3;
  const useNormals = snap.normals !== null;
  const useColors = snap.colors !== null;
  const useUvs = snap.uvs !== null;
  const header = [
    "ply",
    `format ${options?.binary === false ? "ascii 1.0" : "binary_little_endian 1.0"}`,
    `element vertex ${vertices}`,
    "property float x",
    "property float y",
    "property float z",
    ...(useNormals ? ["property float nx", "property float ny", "property float nz"] : []),
    ...(useColors ? ["property uchar red", "property uchar green", "property uchar blue", "property uchar alpha"] : []),
    ...(useUvs ? ["property float s", "property float t"] : []),
    `element face ${snap.triangles}`,
    "property list uchar uint vertex_indices",
    "end_header",
    "",
  ].join("\n");
  if (options?.binary === false) {
    const parts = [header];
    for (let v = 0; v < vertices; v++) {
      let line = `${snap.positions[3 * v]} ${snap.positions[3 * v + 1]} ${snap.positions[3 * v + 2]}`;
      if (useNormals) {
        line += ` ${(snap.normals as Float32Array)[3 * v]} ${(snap.normals as Float32Array)[3 * v + 1]} ${(snap.normals as Float32Array)[3 * v + 2]}`;
      }
      if (useColors) {
        line += ` ${snap.colors?.[4 * v]} ${snap.colors?.[4 * v + 1]} ${snap.colors?.[4 * v + 2]} ${snap.colors?.[4 * v + 3]}`;
      }
      if (useUvs) {
        line += ` ${(snap.uvs as Float32Array)[2 * v]} ${(snap.uvs as Float32Array)[2 * v + 1]}`;
      }
      parts.push(`${line}\n`);
    }
    for (let t = 0; t < snap.triangles; t++) {
      parts.push(`3 ${snap.indices[3 * t]} ${snap.indices[3 * t + 1]} ${snap.indices[3 * t + 2]}\n`);
    }
    return new TextEncoder().encode(parts.join(""));
  }
  const head = new TextEncoder().encode(header);
  const floatsPerVertex = 3 + (useNormals ? 3 : 0) + (useUvs ? 2 : 0);
  const body = new Uint8Array(vertices * (4 * floatsPerVertex + (useColors ? 4 : 0)) + snap.triangles * 13);
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  let at = 0;
  for (let v = 0; v < vertices; v++) {
    view.setFloat32(at, snap.positions[3 * v], true);
    view.setFloat32(at + 4, snap.positions[3 * v + 1], true);
    view.setFloat32(at + 8, snap.positions[3 * v + 2], true);
    at += 12;
    if (useNormals) {
      view.setFloat32(at, (snap.normals as Float32Array)[3 * v], true);
      view.setFloat32(at + 4, (snap.normals as Float32Array)[3 * v + 1], true);
      view.setFloat32(at + 8, (snap.normals as Float32Array)[3 * v + 2], true);
      at += 12;
    }
    if (useColors) {
      body[at] = snap.colors?.[4 * v] ?? 0;
      body[at + 1] = snap.colors?.[4 * v + 1] ?? 0;
      body[at + 2] = snap.colors?.[4 * v + 2] ?? 0;
      body[at + 3] = snap.colors?.[4 * v + 3] ?? 0;
      at += 4;
    }
    if (useUvs) {
      view.setFloat32(at, (snap.uvs as Float32Array)[2 * v], true);
      view.setFloat32(at + 4, (snap.uvs as Float32Array)[2 * v + 1], true);
      at += 8;
    }
  }
  for (let t = 0; t < snap.triangles; t++) {
    view.setUint8(at, 3);
    view.setUint32(at + 1, snap.indices[3 * t], true);
    view.setUint32(at + 5, snap.indices[3 * t + 1], true);
    view.setUint32(at + 9, snap.indices[3 * t + 2], true);
    at += 13;
  }
  const out = new Uint8Array(head.length + body.length);
  out.set(head, 0);
  out.set(body, head.length);
  return out;
}

/**
 * glTF 2.0: one node, one mesh, one `TRIANGLES` primitive with `POSITION`
 * (plus `TEXCOORD_0` as float pairs where the mesh has UVs, `NORMAL` where present and `COLOR_0` as normalized RGBA bytes where
 * the mesh is colored). Binary (default) returns a `.glb`; `binary: false`
 * a `.gltf` JSON with the buffer embedded as a base64 data URI.
 *
 * Pass `draco: true` for `KHR_draco_mesh_compression` instead: the call
 * becomes async (a `Promise<Uint8Array>`), encoding through the draco3d
 * encoder (WASM), which lazy-loads like the decoder.
 */
export function exportGLTF(
  scene: SceneLike,
  mesh: MeshHandle,
  options?: GltfExportOptions & { draco?: false },
): Uint8Array;
/**
 * glTF 2.0 with `draco: true`: the same node, mesh and `TRIANGLES`
 * primitive, but the positions (plus normals, colors and UVs where present) ride
 * a Draco bitstream in one buffer view instead of raw buffer views. The
 * primitive's accessors describe the decoded shape (POSITION keeps its
 * min/max); `extensionsUsed`/`extensionsRequired` name the extension.
 *
 * The draco3d encoder (WASM) initializes on first use; its module is shared
 * across calls. Needs the `draco3d` package installed unless `dracoOptions`
 * supplies the module or its `.wasm`. Reads back through
 * {@link importGLTFAsync} (compressed attributes beyond POSITION stay
 * unmapped there); the sync {@link importGLTF} still throws on it.
 */
export function exportGLTF(
  scene: SceneLike,
  mesh: MeshHandle,
  options: GltfExportOptions & { draco: true },
): Promise<Uint8Array>;
export function exportGLTF(
  scene: SceneLike,
  mesh: MeshHandle,
  options?: GltfExportOptions,
): Uint8Array | Promise<Uint8Array>;
export function exportGLTF(
  scene: SceneLike,
  mesh: MeshHandle,
  options?: GltfExportOptions,
): Uint8Array | Promise<Uint8Array> {
  if (options?.draco === true) {
    return exportGLTFDraco(scene, mesh, options);
  }
  const snap = snapshot(scene, mesh, options);
  const name = options?.name ?? "mesh";
  const vertices = snap.positions.length / 3;
  const useNormals = snap.normals !== null;
  const useColors = snap.colors !== null;
  const useUvs = snap.uvs !== null;

  const positionBytes = new Uint8Array(snap.positions.buffer, snap.positions.byteOffset, snap.positions.byteLength);
  const normalBytes =
    snap.normals !== null
      ? new Uint8Array(snap.normals.buffer, snap.normals.byteOffset, snap.normals.byteLength)
      : null;

  // One BIN buffer: positions, normals, colors (RGBA bytes), UVs, indices.
  const chunks: Uint8Array[] = [positionBytes];
  if (normalBytes !== null) {
    chunks.push(normalBytes);
  }
  let colorBytes: Uint8Array | null = null;
  if (snap.colors !== null) {
    colorBytes = new Uint8Array(snap.colors.buffer, snap.colors.byteOffset, snap.colors.byteLength);
    chunks.push(colorBytes);
  }
  if (snap.uvs !== null) {
    chunks.push(new Uint8Array(snap.uvs.buffer, snap.uvs.byteOffset, snap.uvs.byteLength));
  }
  const indicesCopy = new Uint32Array(snap.indices);
  const indicesChunk = new Uint8Array(indicesCopy.buffer, indicesCopy.byteOffset, indicesCopy.byteLength);
  chunks.push(indicesChunk);

  let offset = 0;
  const bufferViews: { byteOffset: number; byteLength: number; target: number }[] = [];
  for (const chunk of chunks) {
    bufferViews.push({ byteOffset: offset, byteLength: chunk.length, target: 34962 });
    offset += chunk.length;
  }
  bufferViews[bufferViews.length - 1].target = 34963; // ELEMENT_ARRAY_BUFFER
  const binLength = offset;

  const { min, max } = positionBounds(snap.positions);

  let nextView = 1;
  const positionView = 0;
  const normalView = useNormals ? nextView++ : -1;
  const colorView = useColors ? nextView++ : -1;
  const uvView = useUvs ? nextView++ : -1;
  // The indices live in the last buffer view.
  const attributes: Record<string, number> = { POSITION: 0 };
  let accessorIndex = 1;
  if (useNormals) {
    attributes["NORMAL"] = accessorIndex++;
  }
  if (useColors) {
    attributes["COLOR_0"] = accessorIndex++;
  }
  if (useUvs) {
    attributes["TEXCOORD_0"] = accessorIndex++;
  }

  const accessors: unknown[] = [
    { bufferView: positionView, componentType: 5126, count: vertices, type: "VEC3", min, max },
  ];
  if (useNormals) {
    accessors.push({ bufferView: normalView, componentType: 5126, count: vertices, type: "VEC3" });
  }
  if (useColors) {
    accessors.push({ bufferView: colorView, componentType: 5121, count: vertices, type: "VEC4", normalized: true });
  }
  if (useUvs) {
    accessors.push({ bufferView: uvView, componentType: 5126, count: vertices, type: "VEC2" });
  }
  accessors.push({ bufferView: bufferViews.length - 1, componentType: 5125, count: snap.indices.length, type: "SCALAR" });

  const json = {
    asset: { version: "2.0", generator: options?.generator ?? "fast-mesh-wasm" },
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name }],
    meshes: [{ name, primitives: [{ attributes, indices: accessors.length - 1, mode: 4 }] }],
    accessors,
    bufferViews: bufferViews.map((b) => ({ buffer: 0, ...b })),
    buffers: [{ byteLength: binLength }],
  };

  return packGLTF(json, chunks, options?.binary !== false);
}

/** The POSITION min/max over compacted vertices (zeros without vertices). */
function positionBounds(positions: Float32Array): { min: [number, number, number]; max: [number, number, number] } {
  const min: [number, number, number] = [0, 0, 0];
  const max: [number, number, number] = [0, 0, 0];
  const vertices = positions.length / 3;
  if (vertices > 0) {
    min[0] = positions[0];
    min[1] = positions[1];
    min[2] = positions[2];
    max[0] = min[0];
    max[1] = min[1];
    max[2] = min[2];
    for (let v = 1; v < vertices; v++) {
      for (let c = 0; c < 3; c++) {
        const x = positions[3 * v + c];
        if (x < min[c]) {
          min[c] = x;
        }
        if (x > max[c]) {
          max[c] = x;
        }
      }
    }
  }
  return { min, max };
}

/**
 * Packs the asset JSON plus its buffer chunks into one value: a binary
 * `.glb`, or `.gltf` JSON with the buffer embedded as a base64 data URI.
 */
function packGLTF(
  json: { buffers: { byteLength: number; uri?: string }[] },
  chunks: Uint8Array[],
  binary: boolean,
): Uint8Array {
  const binLength = json.buffers[0].byteLength;
  if (!binary) {
    const bin = concat(chunks, binLength);
    json.buffers[0].uri = `data:application/octet-stream;base64,${toBase64(bin)}`;
    return new TextEncoder().encode(JSON.stringify(json));
  }
  // `.glb`: 12-byte header, a padded JSON chunk, a padded BIN chunk.
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonPadded = padLength(jsonBytes.length);
  const binPadded = (binLength + 3) & ~3;
  const total = 12 + 8 + jsonPadded + 8 + binPadded;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  view.setUint32(0, 0x46546c67, true); // "glTF"
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonPadded, true);
  view.setUint32(16, 0x4e4f534a, true); // "JSON"
  out.set(jsonBytes, 20);
  out.fill(0x20, 20 + jsonBytes.length, 20 + jsonPadded);
  const binAt = 20 + jsonPadded;
  view.setUint32(binAt, binPadded, true);
  view.setUint32(binAt + 4, 0x004e4942, true); // "BIN\0"
  let at = binAt + 8;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

function concat(chunks: Uint8Array[], total: number): Uint8Array {
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

function padLength(length: number): number {
  return (length + 3) & ~3;
}

function toBase64(bytes: Uint8Array): string {
  // Node/Bun have `Buffer`; browsers have `btoa`. Chunked so a 1M-triangle
  // buffer never blows the argument limit.
  const g = globalThis as { Buffer?: { from(b: Uint8Array): { toString(e: string): string } } };
  if (g.Buffer !== undefined) {
    return g.Buffer.from(bytes).toString("base64");
  }
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(text);
}

/** Per-attribute Draco quantization bits: fewer bits compress smaller, at coarser values. */
export interface DracoQuantizationBits {
  /** POSITION bits. Defaults to `14`. */
  position?: number;
  /** NORMAL bits. Defaults to `10`. */
  normal?: number;
  /** COLOR bits. Defaults to `8` (lossless for byte colors). */
  color?: number;
  /** TEX_COORD bits, over the UVs' range. Defaults to `16`. */
  uv?: number;
  /**
   * The same as {@link DracoQuantizationBits.uv}, which wins when both are set.
   *
   * @deprecated Use `uv`.
   */
  texCoord?: number;
}

/** The Draco encoder settings shared by {@link encodeDraco} and the `draco: true` {@link exportGLTF} path. */
export interface DracoCompressionOptions {
  /**
   * A ready draco3d encoder module, as `createEncoderModule` resolves. When
   * omitted, one is created from the `draco3d` package and shared across
   * calls. Pass one in to reuse a module (or to supply the `.wasm` in an
   * environment the default lookup cannot reach, like a bundled Worker).
   */
  encoderModule?: unknown;
  /**
   * The encoder `.wasm` bytes, forwarded to `createEncoderModule` when the
   * shared module is created. Bundlers cannot always locate draco3d's own
   * `.wasm` next to its glue (Vite workers, inlined builds): fetch the
   * encoder asset (a `?url` import of `draco3d/draco_encoder.wasm`) and pass
   * its bytes here. Ignored when `encoderModule` is given.
   */
  wasmBinary?: Uint8Array | ArrayBuffer;
  /** Per-attribute quantization bits (each an integer 1..30). */
  quantizationBits?: DracoQuantizationBits;
  /**
   * How hard the encoder squeezes: an integer 0..10, defaulting to `5`.
   * Higher levels encode slower into fewer bytes (the encode/decode speeds
   * run at `10 - level`); `0` is the fastest encode.
   */
  compressionLevel?: number;
  /**
   * Keep the decoded faces (and vertices) in input order via sequential
   * encoding. Defaults to `false`: the edgebreaker reorders faces while
   * compressing better. Either way the same triangles decode.
   */
  preserveFaceOrder?: boolean;
}

/** Options of {@link encodeDraco}: the encoder settings plus the extra attributes. */
export interface DracoEncodeOptions extends DracoCompressionOptions {
  /**
   * Per-vertex normals: 3 numbers per vertex, encoded as the NORMAL
   * attribute. Must match `positions` in length.
   */
  normals?: ArrayLike<number>;
  /**
   * Per-vertex colors: 4 bytes (RGBA) per vertex, encoded as a normalized
   * COLOR attribute. Each value must be an integer 0..255.
   */
  colors?: ArrayLike<number>;
  /** Texture coordinates: 2 finite numbers per vertex. */
  uvs?: ArrayLike<number>;
}

/**
 * Encodes a triangle mesh into standalone Draco bytes (a `.drc` file):
 * positions always, plus the `normals`/`colors`/`uvs` options when given.
 * Positions encode as 32-bit floats (wider inputs narrow).
 *
 * The draco3d encoder (WASM) initializes on first use; its module is shared
 * across calls. Needs the `draco3d` package installed unless `options`
 * supplies the module or its `.wasm`.
 *
 * Decodes through {@link decodeDraco} (positions, faces and UVs: normals and
 * colors need draco3d's own decoder).
 */
export async function encodeDraco(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
  options?: DracoEncodeOptions,
): Promise<Uint8Array> {
  const checkedPositions = checkedEncodePositions(positions);
  const checkedIndices = checkedEncodeIndices(indices, checkedPositions.length / 3);
  const checkedNormals = checkedEncodeNormals(options?.normals, checkedPositions.length);
  const checkedColors = checkedEncodeColors(options?.colors, checkedPositions.length / 3);
  const settings = encodeSettings(options);
  const module = await encoderOf(options);
  const checkedUvs = checkedEncodeUvs(options?.uvs, checkedPositions.length / 3);
  return encodeMeshDraco(module, checkedPositions, checkedIndices, checkedNormals, checkedColors, checkedUvs, settings)
    .bytes;
}

/**
 * glTF 2.0 with `draco: true`: one node, one mesh, one `TRIANGLES`
 * primitive whose attributes ride a Draco bitstream in a single buffer view.
 * The primitive's accessors describe the decoded shape (POSITION keeps its
 * min/max); the `KHR_draco_mesh_compression` extension maps them to the
 * bitstream's attribute ids.
 */
async function exportGLTFDraco(
  scene: SceneLike,
  mesh: MeshHandle,
  options?: GltfExportOptions,
): Promise<Uint8Array> {
  const snap = snapshot(scene, mesh, options);
  const name = options?.name ?? "mesh";
  const vertices = snap.positions.length / 3;
  const settings = encodeSettings(options?.dracoOptions);
  // The snapshot is already compacted; the checks retype it (f64 views
  // narrow to f32) and reject the unencodable (Draco needs triangles).
  const positions = checkedEncodePositions(snap.positions);
  const indices = checkedEncodeIndices(snap.indices, vertices);
  const normals = checkedEncodeNormals(snap.normals, positions.length);
  const colors = checkedEncodeColors(snap.colors, vertices);
  const uvs = checkedEncodeUvs(snap.uvs, vertices);
  const module = await encoderOf(options?.dracoOptions);
  const { bytes, positionId, normalId, colorId, uvId } = encodeMeshDraco(
    module,
    positions,
    indices,
    normals,
    colors,
    uvs,
    settings,
  );

  const { min, max } = positionBounds(snap.positions);
  const attributes: Record<string, number> = { POSITION: 0 };
  const accessors: unknown[] = [{ componentType: 5126, count: vertices, type: "VEC3", min, max }];
  const dracoAttributes: Record<string, number> = { POSITION: positionId };
  let accessorIndex = 1;
  if (normals !== null) {
    attributes["NORMAL"] = accessorIndex++;
    accessors.push({ componentType: 5126, count: vertices, type: "VEC3" });
    dracoAttributes["NORMAL"] = normalId as number;
  }
  if (colors !== null) {
    attributes["COLOR_0"] = accessorIndex++;
    accessors.push({ componentType: 5121, count: vertices, type: "VEC4", normalized: true });
    dracoAttributes["COLOR_0"] = colorId as number;
  }
  if (uvs !== null) {
    attributes["TEXCOORD_0"] = accessorIndex++;
    accessors.push({ componentType: 5126, count: vertices, type: "VEC2" });
    dracoAttributes["TEXCOORD_0"] = uvId as number;
  }
  accessors.push({ componentType: 5125, count: indices.length, type: "SCALAR" });

  const json = {
    asset: { version: "2.0", generator: options?.generator ?? "fast-mesh-wasm" },
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name }],
    meshes: [
      {
        name,
        primitives: [
          {
            attributes,
            indices: accessors.length - 1,
            mode: 4,
            extensions: { KHR_draco_mesh_compression: { bufferView: 0, attributes: dracoAttributes } },
          },
        ],
      },
    ],
    accessors,
    // The bitstream's buffer view carries no target: it is not a GPU buffer.
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: bytes.length }],
    buffers: [{ byteLength: bytes.length }],
    extensionsUsed: ["KHR_draco_mesh_compression"],
    extensionsRequired: ["KHR_draco_mesh_compression"],
  };
  return packGLTF(json, [bytes], options?.binary !== false);
}

/** The encoder knobs, validated with defaults filled in. */
interface ResolvedEncodeSettings {
  positionBits: number;
  normalBits: number;
  colorBits: number;
  uvBits: number;
  level: number;
  preserveFaceOrder: boolean;
}

/** Validates the quantization/level/order options before the module loads. */
function encodeSettings(options?: DracoCompressionOptions): ResolvedEncodeSettings {
  const bits = options?.quantizationBits;
  const level = options?.compressionLevel ?? 5;
  if (!Number.isInteger(level) || level < 0 || level > 10) {
    throw new Error(`Draco: the compression level must be an integer from 0 to 10 (got ${options?.compressionLevel})`);
  }
  return {
    positionBits: checkedQuantizationBits(bits?.position, "position", 14),
    normalBits: checkedQuantizationBits(bits?.normal, "normal", 10),
    colorBits: checkedQuantizationBits(bits?.color, "color", 8),
    uvBits: checkedQuantizationBits(bits?.uv, "uv", checkedQuantizationBits(bits?.texCoord, "texCoord", 16)),
    level,
    preserveFaceOrder: options?.preserveFaceOrder === true,
  };
}

/**
 * One attribute's quantization bits: the default without an override, else
 * an integer 1..30. Checked here because the encoder accepts any int.
 */
function checkedQuantizationBits(value: number | undefined, name: string, fallback: number): number {
  if (value === undefined) {
    return fallback;
  }
  if (!Number.isInteger(value) || value < 1 || value > 30) {
    throw new Error(`Draco: ${name} quantization bits must be an integer from 1 to 30 (got ${value})`);
  }
  return value;
}

/** Copies positions to f32, checking length (3 per vertex) and finiteness. */
function checkedEncodePositions(positions: ArrayLike<number>): Float32Array {
  if (positions.length === 0) {
    throw new Error("Draco: cannot encode a mesh with no vertices");
  }
  if (positions.length % 3 !== 0) {
    throw new Error(`Draco: positions need 3 numbers per vertex (got length ${positions.length})`);
  }
  const out = Float32Array.from(positions);
  for (let i = 0; i < out.length; i++) {
    if (!Number.isFinite(out[i])) {
      throw new Error(`Draco: position ${Math.floor(i / 3)} is not finite`);
    }
  }
  return out;
}

/** Copies indices to u32, checking length (3 per triangle) and range. */
function checkedEncodeIndices(indices: ArrayLike<number>, vertices: number): Uint32Array {
  if (indices.length === 0) {
    throw new Error("Draco: cannot encode a mesh with no triangles");
  }
  if (indices.length % 3 !== 0) {
    throw new Error(`Draco: indices need 3 corners per triangle (got length ${indices.length})`);
  }
  const out = new Uint32Array(indices.length);
  for (let t = 0; t < indices.length / 3; t++) {
    for (let k = 0; k < 3; k++) {
      const c = indices[3 * t + k];
      if (!Number.isInteger(c) || c < 0 || c >= vertices) {
        throw new Error(`Draco: triangle ${t} indexes missing vertex ${c}`);
      }
      out[3 * t + k] = c;
    }
  }
  return out;
}

/** Copies normals to f32 (`null` without), checking length and finiteness. */
function checkedEncodeNormals(
  normals: ArrayLike<number> | null | undefined,
  positionsLength: number,
): Float32Array | null {
  if (normals === null || normals === undefined) {
    return null;
  }
  if (normals.length !== positionsLength) {
    throw new Error(
      `Draco: normals need 3 numbers per vertex (got length ${normals.length} for ${positionsLength / 3} vertices)`,
    );
  }
  const out = Float32Array.from(normals);
  for (let i = 0; i < out.length; i++) {
    if (!Number.isFinite(out[i])) {
      throw new Error(`Draco: normal ${Math.floor(i / 3)} is not finite`);
    }
  }
  return out;
}

/** Copies colors to RGBA bytes (`null` without), checking length and byte range. */
function checkedEncodeColors(
  colors: ArrayLike<number> | null | undefined,
  vertices: number,
): Uint8Array | null {
  if (colors === null || colors === undefined) {
    return null;
  }
  if (colors.length !== 4 * vertices) {
    throw new Error(`Draco: colors need 4 bytes per vertex (got length ${colors.length} for ${vertices} vertices)`);
  }
  const out = new Uint8Array(4 * vertices);
  for (let i = 0; i < out.length; i++) {
    const c = colors[i];
    if (!Number.isInteger(c) || c < 0 || c > 255) {
      throw new Error(`Draco: colors[${i}] is not a byte 0..255 (got ${c})`);
    }
    out[i] = c;
  }
  return out;
}

/** Copies UVs to floats (`null` without), checking length and finiteness. */
function checkedEncodeUvs(uvs: ArrayLike<number> | null | undefined, vertices: number): Float32Array | null {
  if (uvs === null || uvs === undefined) {
    return null;
  }
  if (uvs.length !== 2 * vertices) {
    throw new Error(`Draco: uvs need 2 numbers per vertex (got length ${uvs.length} for ${vertices} vertices)`);
  }
  const out = Float32Array.from(uvs);
  for (let i = 0; i < out.length; i++) {
    if (!Number.isFinite(out[i])) {
      throw new Error(`Draco: uv ${Math.floor(i / 2)} is not finite`);
    }
  }
  return out;
}

/** draco3d@1.5's float-attribute mesh writer: `@types/draco3d@1.4` predates the `*ToMesh` names. */
interface DracoMeshBuilder {
  AddFloatAttributeToMesh(mesh: Mesh, attribute: number, count: number, size: number, values: Float32Array): number;
}

/** Encoded bytes plus the attribute ids the KHR extension maps. */
interface EncodedDracoMesh {
  bytes: Uint8Array;
  positionId: number;
  normalId: number | null;
  colorId: number | null;
  uvId: number | null;
}

/**
 * Builds the mesh (faces, POSITION, NORMAL/COLOR/TEX_COORD when present) and encodes
 * it with the resolved settings. Colors ride a normalized uint8 attribute,
 * like glTF's `COLOR_0`. Throws when the encoder reports failure.
 */
function encodeMeshDraco(
  module: EncoderModule,
  positions: Float32Array,
  indices: Uint32Array,
  normals: Float32Array | null,
  colors: Uint8Array | null,
  uvs: Float32Array | null,
  settings: ResolvedEncodeSettings,
): EncodedDracoMesh {
  const mesh = new module.Mesh();
  const builder = new module.MeshBuilder() as unknown as MeshBuilder & DracoMeshBuilder;
  try {
    builder.AddFacesToMesh(mesh, indices.length / 3, indices);
    const positionId = builder.AddFloatAttributeToMesh(mesh, module.POSITION, positions.length / 3, 3, positions);
    let normalId: number | null = null;
    let colorId: number | null = null;
    let uvId: number | null = null;
    if (normals !== null) {
      normalId = builder.AddFloatAttributeToMesh(mesh, module.NORMAL, normals.length / 3, 3, normals);
    }
    if (colors !== null) {
      colorId = builder.AddUInt8Attribute(mesh, module.COLOR, colors.length / 4, 4, colors);
      builder.SetNormalizedFlagForAttribute(mesh, colorId, true);
    }
    if (uvs !== null) {
      uvId = builder.AddFloatAttributeToMesh(mesh, module.TEX_COORD, uvs.length / 2, 2, uvs);
    }
    const encoder = new module.Encoder();
    try {
      encoder.SetSpeedOptions(10 - settings.level, 10 - settings.level);
      encoder.SetAttributeQuantization(module.POSITION, settings.positionBits);
      if (normals !== null) {
        encoder.SetAttributeQuantization(module.NORMAL, settings.normalBits);
      }
      if (colors !== null) {
        encoder.SetAttributeQuantization(module.COLOR, settings.colorBits);
      }
      if (uvs !== null) {
        encoder.SetAttributeQuantization(module.TEX_COORD, settings.uvBits);
      }
      encoder.SetEncodingMethod(
        settings.preserveFaceOrder ? module.MESH_SEQUENTIAL_ENCODING : module.MESH_EDGEBREAKER_ENCODING,
      );
      const out = new module.DracoInt8Array();
      try {
        const length = encoder.EncodeMeshToDracoBuffer(mesh, out);
        if (!(length > 0)) {
          throw new Error("Draco: encoding failed (the encoder returned no bytes)");
        }
        const bytes = new Uint8Array(length);
        for (let i = 0; i < length; i++) {
          bytes[i] = out.GetValue(i);
        }
        return { bytes, positionId, normalId, colorId, uvId };
      } finally {
        module.destroy(out);
      }
    } finally {
      module.destroy(encoder);
    }
  } finally {
    module.destroy(builder);
    module.destroy(mesh);
  }
}

/** The shared draco3d encoder module: `options`'s, or a lazily created one. */
async function encoderOf(options?: DracoCompressionOptions): Promise<EncoderModule> {
  if (options?.encoderModule !== undefined) {
    const module = options.encoderModule as EncoderModule;
    if (typeof module?.Encoder !== "function" || typeof module?.MeshBuilder !== "function") {
      throw new Error("Draco: the encoder module is not a draco3d encoder module (from createEncoderModule)");
    }
    return module;
  }
  if (options?.wasmBinary === undefined && sharedEncoderModule !== null) {
    return sharedEncoderModule;
  }
  const created = await createEncoderModule(options?.wasmBinary);
  if (options?.wasmBinary === undefined) {
    sharedEncoderModule = created;
  }
  return created;
}

/** The process-wide encoder module, created on the first default encode. */
let sharedEncoderModule: EncoderModule | null = null;

/**
 * Creates a draco3d encoder module, optionally seeded with the `.wasm` bytes.
 * Imported lazily so bundles that never touch Draco never load the encoder.
 */
async function createEncoderModule(wasmBinary?: Uint8Array | ArrayBuffer): Promise<EncoderModule> {
  let create: (options?: Record<string, unknown>) => Promise<EncoderModule>;
  try {
    ({ createEncoderModule: create } = await import("draco3d"));
  } catch {
    throw new Error("Draco: encoding needs the draco3d package (npm install draco3d), or pass an encoder module");
  }
  const init: Record<string, unknown> = {};
  if (wasmBinary !== undefined) {
    init["wasmBinary"] = wasmBinary;
  }
  return create(init);
}

export {
  importGLTF,
  decodeDraco,
  importGLTFAsync,
  type ImportedMesh,
  type DecodedDracoMesh,
  type GltfBufferResolver,
  type DracoDecodeOptions,
  type GltfImportOptions,
} from "./gltf.js";

export {
  crc32,
  readZip,
  writeZip,
  writeZipSync,
  validateZipEntryName,
  DEFAULT_MAX_ZIP_FILE_BYTES,
  DEFAULT_MAX_ZIP_ENTRIES,
  type ZipEntryInput,
  type ZipReadOptions,
  type ZipWriteOptions,
  type ZipEntry,
} from "./zip.js";

export {
  import3MF,
  export3MF,
  export3MFSync,
  type ThreeMfExportOptions,
  type ThreeMfImportOptions,
  type ThreeMfUnit,
} from "./threemf.js";

export { importPLY, type PlyImportOptions } from "./ply.js";

export { importSTL, type StlImportOptions } from "./stl.js";

export { importOBJ, type ObjImportOptions } from "./obj.js";

export {
  parseMeshStream,
  loadMeshStream,
  detectMeshFormat,
  type MeshFileFormat,
  type ImportOptions,
  type IoProgress,
  type MeshStreamSource,
  type MeshLoadTarget,
} from "./stream.js";

