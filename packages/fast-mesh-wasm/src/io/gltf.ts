// glTF 2.0 and Draco mesh importers: binary .glb, JSON .gltf, and standalone .drc.
import type { Attribute, Decoder, DecoderModule, Mesh } from "draco3d";

/**
 * An imported glTF mesh: one scene mesh per glTF (node, primitive). The
 * node's world placement is baked into `positions` (world coordinates, like
 * the exporters write with the default `applyPlacement`) and also returned
 * as `placement` (column-major, like `scene.matrix4`).
 *
 * Only uncompressed buffers are read. `KHR_draco_mesh_compression`
 * primitives throw (decode them with {@link importGLTFAsync}), as do sparse
 * accessors, except a sparse `TEXCOORD_0`, which is skipped like any other
 * unsupported UVs: see {@link ImportedMesh.uvsSkipped}. External (non-embedded) `.bin` buffers load through
 * {@link importGLTFAsync}'s `resolveBuffer`. Animations, skins, materials
 * beyond per-vertex colors and `TEXCOORD_1` and up are skipped: the documented
 * subset.
 */
export interface ImportedMesh {
  /** The node name, else the mesh name, else `"mesh"` (deduplicated). */
  name: string;
  /** World positions: 3 f64 per vertex, node placements baked in. */
  positions: Float64Array;
  /** 3 vertex ids per triangle. */
  indices: Uint32Array;
  /** The node's world matrix: 16 numbers, column-major. */
  placement: Float64Array;
  /** RGBA bytes per vertex from `COLOR_0`, or `null` without colors. */
  colors: Uint8Array | null;
  /**
   * 2 floats per vertex from `TEXCOORD_0` (`scene.addMesh`'s `uvs`), or `null`
   * without UVs. In glTF's convention: `v` points down from the image's top.
   *
   * Read as glTF defines it: float as stored, and normalized `u8`/`u16` mapped
   * to `[0, 1]`. An asset declaring `KHR_mesh_quantization` may also use `i8`
   * and `i16`, normalized to `[-1, 1]`, and any of the integer types without
   * `normalized`, whose values stay as stored. Such values usually rely on a
   * `KHR_texture_transform` on the material to scale them, which is not read.
   */
  uvs: Float32Array | null;
  /**
   * Why a present `TEXCOORD_0` was left out, so `uvs` is `null` while the
   * geometry still imports: a sparse accessor, or a component type glTF does
   * not allow for it. Absent when nothing was skipped. Malformed UVs (a wrong
   * count or accessor type, non-finite values) throw instead.
   */
  uvsSkipped?: string;
  /** Optional vertex normals (3 floats per vertex), when supplied by the format (e.g. PLY, OBJ). */
  normals?: Float32Array | null;
}

/**
 * Reads a glTF 2.0 asset: a binary `.glb`, or a `.gltf` JSON whose buffers
 * are embedded base64 data URIs. Every triangle primitive of every mesh
 * instanced by the default scene becomes one mesh (node transforms composed
 * down the hierarchy, so placements are preserved); other primitive modes
 * throw, except `TRIANGLE_STRIP` and `TRIANGLE_FAN`, which are expanded.
 *
 * @throws When the container is malformed, a buffer is external (load it
 * with {@link importGLTFAsync} and a `resolveBuffer` callback), a primitive
 * is Draco-compressed (decode it with {@link importGLTFAsync}) or not a
 * triangle mesh, or the file holds no triangle meshes.
 */
export function importGLTF(bytes: Uint8Array | ArrayBuffer): ImportedMesh[] {
  const raw = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const { json, bin } = splitContainer(raw);
  const doc = checkedDocument(json);
  const buffers = resolveBuffers(doc, bin);
  const usedNames = new Map<string, number>();
  const parts = collectPrimitiveSpecs(doc).map((spec) =>
    readPrimitive(doc, buffers, spec.node, spec.mesh, spec.primitive, spec.world, usedNames),
  );
  // Primitives with no triangles (empty index lists) contribute nothing.
  const kept = parts.filter((p) => p.indices.length > 0);
  if (kept.length === 0) {
    throw new Error("glTF: the file has no triangle meshes");
  }
  return kept;
}

/** A glTF primitive with its ancestry resolved: the mesh and node that own it and its world matrix. */
interface PrimitiveSpec {
  node: GltfNode;
  mesh: { name?: string; primitives: GltfPrimitive[] };
  primitive: GltfPrimitive;
  /** The node's world matrix: 16 numbers, column-major. */
  world: Float64Array;
}

/**
 * Walks the default scene's node hierarchy once, resolving every instanced
 * primitive with the world matrix its node placements compose. Shared by the
 * sync and async importers, so both see the same nodes in the same order and
 * fail on the same malformed hierarchies.
 */
function collectPrimitiveSpecs(doc: GltfDocument): PrimitiveSpec[] {
  const roots = rootNodes(doc);
  const specs: PrimitiveSpec[] = [];
  const identity = Float64Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const trail = new Set<number>();
  const visit = (nodeIndex: number, parent: Float64Array): void => {
    const nodes = doc.nodes ?? [];
    const node = nodes[nodeIndex];
    if (node === undefined) {
      throw new Error(`glTF: node ${nodeIndex} is missing`);
    }
    if (trail.has(nodeIndex)) {
      throw new Error(`glTF: the node hierarchy cycles through node ${nodeIndex}`);
    }
    trail.add(nodeIndex);
    try {
      const world = multiplyAffine(parent, localMatrix(node, nodeIndex));
      if (node.mesh !== undefined) {
        const mesh = doc.meshes?.[node.mesh];
        if (mesh === undefined) {
          throw new Error(`glTF: node ${nodeIndex} points at missing mesh ${node.mesh}`);
        }
        for (const primitive of mesh.primitives) {
          specs.push({ node, mesh, primitive, world });
        }
      }
      for (const child of node.children ?? []) {
        if (!Number.isInteger(child) || child < 0 || child >= nodes.length) {
          throw new Error(`glTF: node ${nodeIndex} has child ${child} past its ${nodes.length} nodes`);
        }
        visit(child, world);
      }
    } finally {
      trail.delete(nodeIndex);
    }
  };
  for (const root of roots) {
    visit(root, identity);
  }
  return specs;
}

/**
 * A Draco-decoded triangle mesh: 3 f64 positions per vertex and 3 Uint32
 * vertex ids per triangle, ready for `scene.addMesh`.
 */
export interface DecodedDracoMesh {
  /** 3 f64 per vertex. */
  positions: Float64Array;
  /** 3 vertex ids per triangle. */
  indices: Uint32Array;
  /** 2 floats per vertex from the texture-coordinate attribute, or `null` without one. */
  uvs: Float32Array | null;
}

/**
 * Supplies an external glTF buffer's bytes, by its `uri` as declared
 * (`"model.bin"`, a relative path, an absolute URL: passed through
 * verbatim). Called at most once per external buffer, in buffer order.
 *
 * The importer never fetches: this callback is the only way external bytes
 * enter (fetch / FileReader / fs on the caller's side). Cap sizes here —
 * reject URIs outside the asset's directory and buffers past a byte budget
 * before returning them; oversized or hostile buffers otherwise land in
 * memory unchecked.
 */
export type GltfBufferResolver = (
  uri: string,
) => Uint8Array | ArrayBuffer | Promise<Uint8Array | ArrayBuffer>;

/** Options of {@link decodeDraco} and {@link importGLTFAsync}. */
export interface DracoDecodeOptions {
  /**
   * A ready draco3d decoder module, as `createDecoderModule` resolves. When
   * omitted, one is created from the `draco3d` package and shared across
   * calls. Pass one in to reuse a module (or to supply the `.wasm` in an
   * environment the default lookup cannot reach, like a bundled Worker).
   */
  decoderModule?: unknown;
  /**
   * The decoder `.wasm` bytes, forwarded to `createDecoderModule` when the
   * shared module is created. Bundlers cannot always locate draco3d's own
   * `.wasm` next to its glue (Vite workers, inlined builds): fetch the
   * decoder asset (a `?url` import of `draco3d/draco_decoder.wasm`) and pass
   * its bytes here. Ignored when `decoderModule` is given.
   */
  wasmBinary?: Uint8Array | ArrayBuffer;
}

/** Options of {@link importGLTFAsync}: Draco decoding plus external buffers. */
export interface GltfImportOptions extends DracoDecodeOptions {
  /**
   * Loads external (non-embedded) `.bin` buffers, by URI. Without one, an
   * external buffer throws. Embedded data URIs and the GLB body chunk never
   * consult it.
   */
  resolveBuffer?: GltfBufferResolver;
}

/**
 * Decodes a standalone Draco file (`.drc`): a compressed triangle mesh. Only
 * triangle meshes decode; point clouds throw.
 *
 * The draco3d decoder (WASM) initializes on first use; its module is shared
 * across calls. Needs the `draco3d` package installed unless `options`
 * supplies the module or its `.wasm`.
 *
 * @throws When the bytes are not a Draco triangle mesh.
 */
export async function decodeDraco(
  bytes: Uint8Array | ArrayBuffer,
  options?: DracoDecodeOptions,
): Promise<DecodedDracoMesh> {
  const raw = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const module = await decoderOf(options);
  return decodeDracoMesh(module, raw, "Draco");
}

/**
 * Reads a glTF 2.0 asset like {@link importGLTF}: `KHR_draco_mesh_compression`
 * primitives decode through the draco3d decoder (WASM), and external
 * (non-embedded) `.bin` buffers load through `options.resolveBuffer`. A Draco
 * primitive's positions and faces come from its compressed buffer view
 * (attribute ids from the extension); its node placement still bakes into
 * world positions and its `TEXCOORD_0` UVs, while colors read as `null` (compressed attributes beyond
 * POSITION are not mapped).
 *
 * Primitives without the extension decode synchronously in place, so assets
 * without Draco never initialize the decoder.
 *
 * @throws When the container is malformed, a buffer is external without a
 * `resolveBuffer` (or its bytes cannot be resolved), a Draco primitive fails
 * to decode, a primitive is not a triangle mesh, or the file holds no
 * triangle meshes.
 */
export async function importGLTFAsync(
  bytes: Uint8Array | ArrayBuffer,
  options?: GltfImportOptions,
): Promise<ImportedMesh[]> {
  const raw = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const { json, bin } = splitContainer(raw);
  const doc = checkedDocument(json);
  const buffers = await resolveBuffersAsync(doc, bin, options?.resolveBuffer);
  const specs = collectPrimitiveSpecs(doc);
  const usedNames = new Map<string, number>();
  let shared: DecoderModule | null = null;
  const decoderOfOptions = async (): Promise<DecoderModule> => {
    if (shared === null) {
      shared = await decoderOf(options);
    }
    return shared;
  };
  const parts: ImportedMesh[] = [];
  for (const spec of specs) {
    if (spec.primitive.extensions?.["KHR_draco_mesh_compression"] === undefined) {
      parts.push(readPrimitive(doc, buffers, spec.node, spec.mesh, spec.primitive, spec.world, usedNames));
    } else {
      parts.push(await readPrimitiveDraco(doc, buffers, spec, usedNames, decoderOfOptions));
    }
  }
  // Primitives with no triangles (empty index lists) contribute nothing.
  const kept = parts.filter((p) => p.indices.length > 0);
  if (kept.length === 0) {
    throw new Error("glTF: the file has no triangle meshes");
  }
  return kept;
}

/** The shared draco3d decoder module: `options`'s, or a lazily created one. */
async function decoderOf(options?: DracoDecodeOptions): Promise<DecoderModule> {
  if (options?.decoderModule !== undefined) {
    const module = options.decoderModule as DecoderModule;
    if (typeof module?.Decoder !== "function" || typeof module?.DecoderBuffer !== "function") {
      throw new Error("Draco: the decoder module is not a draco3d decoder module (from createDecoderModule)");
    }
    return module;
  }
  if (options?.wasmBinary === undefined && sharedDecoderModule !== null) {
    return sharedDecoderModule;
  }
  const created = await createDecoderModule(options?.wasmBinary);
  if (options?.wasmBinary === undefined) {
    sharedDecoderModule = created;
  }
  return created;
}

/** The process-wide decoder module, created on the first default decode. */
let sharedDecoderModule: DecoderModule | null = null;

/**
 * Creates a draco3d decoder module, optionally seeded with the `.wasm` bytes.
 * Imported lazily so bundles that never touch Draco never load the decoder.
 */
async function createDecoderModule(wasmBinary?: Uint8Array | ArrayBuffer): Promise<DecoderModule> {
  let create: (options?: Record<string, unknown>) => Promise<DecoderModule>;
  try {
    ({ createDecoderModule: create } = await import("draco3d"));
  } catch {
    throw new Error("Draco: decoding needs the draco3d package (npm install draco3d), or pass a decoder module");
  }
  const init: Record<string, unknown> = {};
  if (wasmBinary !== undefined) {
    init["wasmBinary"] = wasmBinary;
  }
  return create(init);
}

/**
 * Decodes Draco-compressed bytes into positions and faces. `what` prefixes
 * every error (`"Draco"` for files, `glTF: "name"` for primitives). Reads
 * POSITION by type, or the extension's attribute id when one is given (the
 * ids the encoder wrote need not match the decoder's lookup), and likewise the
 * UVs: by type when `uvId` is undefined (a file), by id for a primitive that
 * maps them, not at all for `null`.
 */
function decodeDracoMesh(
  module: DecoderModule,
  bytes: Uint8Array,
  what: string,
  positionId?: number,
  uvId?: number | null,
): DecodedDracoMesh {
  const decoder = new module.Decoder();
  const buffer = new module.DecoderBuffer();
  // The decoder reads an Int8Array view: 1-byte elements, so any offset aligns.
  const view = new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  try {
    let geometryType: number;
    try {
      buffer.Init(view, view.length);
      geometryType = decoder.GetEncodedGeometryType(buffer) as number;
    } catch {
      throw new Error(`${what}: the bytes are not Draco-compressed geometry`);
    }
    if (geometryType !== (module.TRIANGULAR_MESH as number)) {
      throw new Error(`${what}: only Draco triangle meshes decode (not point clouds)`);
    }
    const mesh = new module.Mesh();
    try {
      const status = decoder.DecodeBufferToMesh(buffer, mesh);
      if (!status.ok()) {
        throw new Error(`${what}: Draco decode failed (${status.error_msg()})`);
      }
      const vertices = mesh.num_points();
      const attribute =
        positionId === undefined
          ? decoder.GetAttribute(mesh, checkedPositionId(decoder, mesh, module, what))
          : checkedUniqueAttribute(decoder, mesh, positionId, what);
      const positions = new Float64Array(3 * vertices);
      const floats = new module.DracoFloat32Array();
      try {
        decoder.GetAttributeFloatForAllPoints(mesh, attribute, floats);
        for (let v = 0; v < vertices; v++) {
          positions[3 * v] = floats.GetValue(3 * v);
          positions[3 * v + 1] = floats.GetValue(3 * v + 1);
          positions[3 * v + 2] = floats.GetValue(3 * v + 2);
        }
      } finally {
        module.destroy(floats);
      }
      let uvAttribute: Attribute | undefined;
      if (typeof uvId === "number") {
        uvAttribute = checkedUniqueAttribute(decoder, mesh, uvId, what, "TEXCOORD_0");
      } else if (uvId === undefined) {
        const id = decoder.GetAttributeId(mesh, module.TEX_COORD);
        uvAttribute = id < 0 ? undefined : decoder.GetAttribute(mesh, id);
      }
      let uvs: Float32Array | null = null;
      if (uvAttribute !== undefined) {
        if (uvAttribute.num_components() !== 2) {
          throw new Error(`${what}: the Draco UV attribute has ${uvAttribute.num_components()} components (2 expected)`);
        }
        uvs = new Float32Array(2 * vertices);
        const values = new module.DracoFloat32Array();
        try {
          decoder.GetAttributeFloatForAllPoints(mesh, uvAttribute, values);
          for (let i = 0; i < uvs.length; i++) {
            uvs[i] = values.GetValue(i);
          }
        } finally {
          module.destroy(values);
        }
      }
      const faces = mesh.num_faces();
      const indices = new Uint32Array(3 * faces);
      const face = new module.DracoInt32Array();
      try {
        for (let f = 0; f < faces; f++) {
          decoder.GetFaceFromMesh(mesh, f, face);
          indices[3 * f] = face.GetValue(0);
          indices[3 * f + 1] = face.GetValue(1);
          indices[3 * f + 2] = face.GetValue(2);
        }
      } finally {
        module.destroy(face);
      }
      return { positions, indices, uvs };
    } finally {
      module.destroy(mesh);
    }
  } finally {
    module.destroy(buffer);
    module.destroy(decoder);
  }
}

/** POSITION by decoder lookup (standalone `.drc`): throws without one. */
function checkedPositionId(decoder: Decoder, mesh: Mesh, module: DecoderModule, what: string): number {
  const id = decoder.GetAttributeId(mesh, module.POSITION);
  if (id < 0) {
    throw new Error(`${what}: the Draco mesh has no POSITION attribute`);
  }
  return id;
}

/** POSITION by the KHR extension's attribute id: throws on a dangling one. */
function checkedUniqueAttribute(
  decoder: Decoder,
  mesh: Mesh,
  id: number,
  what: string,
  name = "POSITION",
): Attribute {
  const attribute = decoder.GetAttributeByUniqueId(mesh, id);
  if (attribute === undefined || attribute === null) {
    throw new Error(`${what} points at missing Draco ${name} attribute ${id}`);
  }
  return attribute;
}

/** Reads one Draco-compressed primitive: the extension's buffer view decoded, placement baked. */
async function readPrimitiveDraco(
  doc: GltfDocument,
  buffers: Uint8Array[],
  spec: PrimitiveSpec,
  usedNames: Map<string, number>,
  decoderOfOptions: () => Promise<DecoderModule>,
): Promise<ImportedMesh> {
  const name = dedupName(spec.node, spec.mesh, usedNames);
  const what = `glTF: "${name}"`;
  const extension = spec.primitive.extensions?.["KHR_draco_mesh_compression"] as
    | { bufferView?: unknown; attributes?: unknown }
    | undefined;
  const viewIndex = extension?.bufferView;
  const attributes = extension?.attributes;
  if (
    typeof extension !== "object" ||
    extension === null ||
    !Number.isInteger(viewIndex) ||
    typeof attributes !== "object" ||
    attributes === null
  ) {
    throw new Error(`${what} has a bad KHR_draco_mesh_compression extension (a buffer view and attributes)`);
  }
  if ((spec.primitive.mode ?? 4) !== 4) {
    throw new Error(
      `${what} has primitive mode ${spec.primitive.mode} (only TRIANGLES Draco primitives are supported)`,
    );
  }
  const bufferView = doc.bufferViews?.[viewIndex as number];
  if (bufferView === undefined) {
    throw new Error(`${what} points at missing buffer view ${viewIndex}`);
  }
  const buffer = buffers[bufferView.buffer ?? 0];
  if (buffer === undefined) {
    throw new Error(`${what} points at missing buffer ${bufferView.buffer ?? 0}`);
  }
  const base = bufferView.byteOffset ?? 0;
  const end = base + (bufferView.byteLength ?? buffer.length - base);
  if (!(base >= 0) || end > buffer.length) {
    throw new Error(`${what} Draco buffer view runs past the end of its buffer`);
  }
  const module = await decoderOfOptions();
  // POSITION rides the extension's attribute ids (the ids the encoder wrote
  // need not match the decoder's own lookup); only POSITION maps, like the
  // sync path only POSITION feeds positions.
  const positionAttr = (attributes as Record<string, unknown>)["POSITION"];
  let positionId: number | undefined;
  if (positionAttr !== undefined) {
    if (!Number.isInteger(positionAttr) || (positionAttr as number) < 0) {
      throw new Error(`${what} has a bad KHR_draco_mesh_compression POSITION attribute id`);
    }
    positionId = positionAttr as number;
  }
  const uvAttr = (attributes as Record<string, unknown>)["TEXCOORD_0"];
  if (uvAttr !== undefined && (!Number.isInteger(uvAttr) || (uvAttr as number) < 0)) {
    throw new Error(`${what} has a bad KHR_draco_mesh_compression TEXCOORD_0 attribute id`);
  }
  const decoded = decodeDracoMesh(
    module,
    buffer.subarray(base, end),
    what,
    positionId,
    uvAttr === undefined ? null : (uvAttr as number),
  );
  // The node placement, baked: world positions, like the exporters write.
  const { positions, indices } = decoded;
  // UVs left out of the bitstream may still ride a plain accessor.
  const plainUvs = spec.primitive.attributes["TEXCOORD_0"];
  const uvs =
    decoded.uvs !== null
      ? { uvs: decoded.uvs }
      : typeof plainUvs === "number" &&
          (doc.accessors?.[plainUvs]?.bufferView !== undefined || doc.accessors?.[plainUvs]?.sparse !== undefined)
        ? readUvsUnlessSkipped(doc, buffers, plainUvs, positions.length / 3, name)
        : NO_UVS;
  const world = spec.world;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i];
    const y = positions[i + 1];
    const z = positions[i + 2];
    positions[i] = world[0] * x + world[4] * y + world[8] * z + world[12];
    positions[i + 1] = world[1] * x + world[5] * y + world[9] * z + world[13];
    positions[i + 2] = world[2] * x + world[6] * y + world[10] * z + world[14];
  }
  return { name, positions, indices, placement: world.slice(), colors: null, ...uvs };
}

/** The asset JSON, checked to be an object before the importers read it. */
function checkedDocument(json: unknown): GltfDocument {
  const doc = json as GltfDocument;
  if (typeof doc !== "object" || doc === null || Array.isArray(doc)) {
    throw new Error("glTF: the asset is not a JSON object");
  }
  return doc;
}

interface GltfDocument {
  scene?: number;
  scenes?: { nodes?: number[] }[];
  nodes?: GltfNode[];
  meshes?: { name?: string; primitives: GltfPrimitive[] }[];
  accessors?: GltfAccessor[];
  bufferViews?: GltfBufferView[];
  buffers?: { byteLength: number; uri?: string }[];
  extensionsUsed?: string[];
  extensionsRequired?: string[];
}

interface GltfNode {
  name?: string;
  mesh?: number;
  children?: number[];
  matrix?: number[];
  translation?: number[];
  rotation?: number[];
  scale?: number[];
}

interface GltfPrimitive {
  attributes: Record<string, number>;
  indices?: number;
  mode?: number;
  extensions?: Record<string, unknown>;
}

interface GltfAccessor {
  bufferView?: number;
  byteOffset?: number;
  componentType: number;
  count: number;
  type: string;
  normalized?: boolean;
  sparse?: unknown;
}

interface GltfBufferView {
  buffer?: number;
  byteOffset?: number;
  byteLength?: number;
  byteStride?: number;
}

/** Splits the input into the asset JSON and the GLB body chunk (if any). */
function splitContainer(raw: Uint8Array): { json: unknown; bin: Uint8Array | null } {
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  if (raw.length >= 12 && view.getUint32(0, true) === 0x46546c67) {
    const version = view.getUint32(4, true);
    if (version !== 2) {
      throw new Error(`glTF: unsupported GLB version ${version} (only 2.0)`);
    }
    const length = view.getUint32(8, true);
    if (length > raw.length) {
      throw new Error("glTF: the GLB length runs past the end of the file");
    }
    let json: Uint8Array | null = null;
    let bin: Uint8Array | null = null;
    let at = 12;
    while (at + 8 <= length) {
      const chunkLength = view.getUint32(at, true);
      const chunkType = view.getUint32(at + 4, true);
      const start = at + 8;
      const end = start + chunkLength;
      if (end > raw.length) {
        throw new Error("glTF: a GLB chunk runs past the end of the file");
      }
      if (chunkType === 0x4e4f534a) {
        json = raw.subarray(start, end);
      } else if (chunkType === 0x004e4942) {
        bin = raw.subarray(start, end);
      }
      at = end;
    }
    if (json === null) {
      throw new Error("glTF: the GLB has no JSON chunk");
    }
    return { json: parseAssetJson(json), bin };
  }
  return { json: parseAssetJson(raw), bin: null };
}

function parseAssetJson(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch (error) {
    throw new Error(`glTF: the asset JSON does not parse (${error instanceof Error ? error.message : String(error)})`);
  }
}

/** Resolves every declared buffer to bytes: the GLB body chunk or embedded base64 data URIs. */
function resolveBuffers(doc: GltfDocument, bin: Uint8Array | null): Uint8Array[] {
  const declared = doc.buffers ?? [];
  if (bin !== null) {
    if (declared.length === 0) {
      return [bin];
    }
    return declared.map((b, i) => {
      if (i === 0 && b.uri === undefined) {
        return bin.subarray(0, Math.min(b.byteLength, bin.length));
      }
      if (b.uri === undefined) {
        throw new Error(`glTF: buffer ${i} has no URI and is not the GLB body (only the first GLB buffer may omit its URI)`);
      }
      return decodeDataUri(b.uri, i);
    });
  }
  if (declared.length === 0) {
    // No buffers declared: files without accessors (no meshes, or scenes
    // alone) report "no triangle meshes" below; anything referencing buffer
    // 0 fails at the accessor with a missing-buffer error.
    return [];
  }
  return declared.map((b, i) => {
    if (b.uri === undefined) {
      throw new Error(
        `glTF: buffer ${i} is external (only embedded base64 buffers are supported; load it with importGLTFAsync and a resolveBuffer callback)`,
      );
    }
    return decodeDataUri(b.uri, i);
  });
}

/**
 * Resolves every declared buffer to bytes like {@link resolveBuffers}, and
 * additionally loads external (non-embedded) `.bin` buffers through
 * `resolveBuffer`. Embedded data URIs and the GLB body chunk decode inline,
 * exactly as the sync path does; the importer itself never fetches.
 */
async function resolveBuffersAsync(
  doc: GltfDocument,
  bin: Uint8Array | null,
  resolveBuffer?: GltfBufferResolver,
): Promise<Uint8Array[]> {
  const declared = doc.buffers ?? [];
  if (bin !== null && declared.length === 0) {
    return [bin];
  }
  if (bin === null && declared.length === 0) {
    // No buffers declared: files without accessors (no meshes, or scenes
    // alone) report "no triangle meshes" below; anything referencing buffer
    // 0 fails at the accessor with a missing-buffer error.
    return [];
  }
  const out: Uint8Array[] = [];
  for (const [i, b] of declared.entries()) {
    if (bin !== null && i === 0 && b.uri === undefined) {
      out.push(bin.subarray(0, Math.min(b.byteLength, bin.length)));
    } else if (b.uri === undefined) {
      throw new Error(`glTF: buffer ${i} has no URI and is not the GLB body (only the first GLB buffer may omit its URI)`);
    } else if (b.uri.startsWith("data:")) {
      out.push(decodeDataUri(b.uri, i));
    } else {
      out.push(await resolveExternal(b.uri, i, resolveBuffer));
    }
  }
  return out;
}

/**
 * Loads one external buffer through the caller's resolver. Throws without a
 * resolver, wraps a resolver failure with the buffer's index and URI, and
 * rejects anything but bytes.
 */
async function resolveExternal(
  uri: string,
  index: number,
  resolveBuffer?: GltfBufferResolver,
): Promise<Uint8Array> {
  const what = `glTF: buffer ${index} ("${shortUri(uri)}")`;
  if (resolveBuffer === undefined) {
    throw new Error(`${what} is external; pass a resolveBuffer callback to load it`);
  }
  let bytes: Uint8Array | ArrayBuffer;
  try {
    bytes = await resolveBuffer(uri);
  } catch (error) {
    throw new Error(`${what} could not be resolved (${error instanceof Error ? error.message : String(error)})`);
  }
  if (bytes instanceof Uint8Array) {
    return bytes;
  }
  if (bytes instanceof ArrayBuffer) {
    return new Uint8Array(bytes);
  }
  throw new Error(`${what} resolved to no bytes (the resolveBuffer callback must return a Uint8Array or ArrayBuffer)`);
}

/** A URI shortened for error messages: hostile files can declare megabytes of URI. */
function shortUri(uri: string): string {
  return uri.length > 120 ? `${uri.slice(0, 117)}...` : uri;
}

function decodeDataUri(uri: string, buffer: number): Uint8Array {
  const marker = ";base64,";
  const at = uri.indexOf(marker);
  if (!uri.startsWith("data:") || at === -1) {
    throw new Error(
      `glTF: buffer ${buffer} is external (only embedded base64 buffers are supported; load it with importGLTFAsync and a resolveBuffer callback)`,
    );
  }
  return decodeBase64(uri.slice(at + marker.length), buffer);
}

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function decodeBase64(text: string, buffer: number): Uint8Array {
  const fail = (): Error => new Error(`glTF: buffer ${buffer} is not valid base64`);
  const clean = text.replace(/\s/g, "");
  if (clean.length % 4 !== 0) {
    throw fail();
  }
  let padding = 0;
  if (clean.endsWith("==")) {
    padding = 2;
  } else if (clean.endsWith("=")) {
    padding = 1;
  }
  const out = new Uint8Array((clean.length / 4) * 3 - padding);
  let at = 0;
  for (let i = 0; i < clean.length; i += 4) {
    let n = 0;
    let pad = 0;
    for (let k = 0; k < 4; k++) {
      const c = clean[i + k];
      if (c === "=") {
        if (i + 4 !== clean.length || k < 2) {
          throw fail();
        }
        pad++;
        n <<= 6;
      } else {
        const v = BASE64.indexOf(c);
        if (v === -1 || pad > 0) {
          throw fail();
        }
        n = (n << 6) | v;
      }
    }
    out[at++] = (n >>> 16) & 0xff;
    if (pad < 2) {
      out[at++] = (n >>> 8) & 0xff;
    }
    if (pad < 1) {
      out[at++] = n & 0xff;
    }
  }
  return out;
}

/** The root node indices: the default scene's, or every unparented node without scenes. */
function rootNodes(doc: GltfDocument): number[] {
  const nodes = doc.nodes ?? [];
  const scenes = doc.scenes ?? [];
  if (scenes.length > 0) {
    const index = doc.scene ?? 0;
    const scene = scenes[index];
    if (scene === undefined) {
      throw new Error(`glTF: scene ${index} is missing (the file has ${scenes.length})`);
    }
    const roots = scene.nodes ?? [];
    for (const root of roots) {
      if (!Number.isInteger(root) || root < 0 || root >= nodes.length) {
        throw new Error(`glTF: scene ${index} points at missing node ${root}`);
      }
    }
    return roots;
  }
  const parented = new Set<number>();
  for (const node of nodes) {
    for (const child of node.children ?? []) {
      parented.add(child);
    }
  }
  return nodes.map((_, i) => i).filter((i) => !parented.has(i));
}

/** The node's local matrix (column-major): `matrix`, else TRS composed. */
function localMatrix(node: GltfNode, nodeIndex: number): Float64Array {
  const what = `node ${nodeIndex}${node.name !== undefined ? ` "${node.name}"` : ""}`;
  if (node.matrix !== undefined) {
    if (node.matrix.length !== 16 || node.matrix.some((x) => !Number.isFinite(x))) {
      throw new Error(`glTF: ${what} has a bad matrix (16 finite numbers)`);
    }
    return Float64Array.from(node.matrix);
  }
  const t = node.translation ?? [0, 0, 0];
  const r = node.rotation ?? [0, 0, 0, 1];
  const s = node.scale ?? [1, 1, 1];
  if (t.length !== 3 || r.length !== 4 || s.length !== 3 || [...t, ...r, ...s].some((x) => !Number.isFinite(x))) {
    throw new Error(`glTF: ${what} has a bad TRS transform`);
  }
  const len = Math.hypot(r[0], r[1], r[2], r[3]);
  if (!(len > 1e-30)) {
    throw new Error(`glTF: ${what} has a zero rotation quaternion`);
  }
  const x = r[0] / len;
  const y = r[1] / len;
  const z = r[2] / len;
  const w = r[3] / len;
  // Row-major rotation from the unit quaternion, scaled into column-major.
  const r00 = 1 - 2 * (y * y + z * z);
  const r01 = 2 * (x * y - z * w);
  const r02 = 2 * (x * z + y * w);
  const r10 = 2 * (x * y + z * w);
  const r11 = 1 - 2 * (x * x + z * z);
  const r12 = 2 * (y * z - x * w);
  const r20 = 2 * (x * z - y * w);
  const r21 = 2 * (y * z + x * w);
  const r22 = 1 - 2 * (x * x + y * y);
  return Float64Array.from([
    r00 * s[0], r10 * s[0], r20 * s[0], 0,
    r01 * s[1], r11 * s[1], r21 * s[1], 0,
    r02 * s[2], r12 * s[2], r22 * s[2], 0,
    t[0], t[1], t[2], 1,
  ]);
}

/** Column-major product of two affine matrices. */
function multiplyAffine(a: Float64Array, b: Float64Array): Float64Array {
  const out = new Float64Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

const COMPONENT_SIZE: Record<number, number> = {
  5120: 1, // byte
  5121: 1, // unsigned byte
  5122: 2, // short
  5123: 2, // unsigned short
  5125: 4, // unsigned int
  5126: 4, // float
};

const TYPE_COMPONENTS: Record<string, number> = {
  SCALAR: 1,
  VEC2: 2,
  VEC3: 3,
  VEC4: 4,
};

interface AccessorData {
  buffer: Uint8Array;
  view: DataView;
  base: number;
  count: number;
  componentType: number;
  components: number;
  size: number;
  stride: number;
}

/** Resolves an accessor to its buffer bytes, honoring view/element offsets and interleaved strides. */
function accessorData(doc: GltfDocument, buffers: Uint8Array[], index: number, what: string): AccessorData {
  const accessor = doc.accessors?.[index];
  if (accessor === undefined) {
    throw new Error(`glTF: the ${what} accessor ${index} is missing`);
  }
  const size = COMPONENT_SIZE[accessor.componentType];
  if (size === undefined) {
    throw new Error(`glTF: the ${what} accessor has component type ${accessor.componentType}`);
  }
  const components = TYPE_COMPONENTS[accessor.type];
  if (components === undefined) {
    throw new Error(`glTF: the ${what} accessor has type "${accessor.type}"`);
  }
  if (!Number.isInteger(accessor.count) || accessor.count < 0) {
    throw new Error(`glTF: the ${what} accessor has count ${accessor.count}`);
  }
  if (accessor.sparse !== undefined) {
    throw new Error(`glTF: sparse accessors are not supported (${what})`);
  }
  if (accessor.bufferView === undefined) {
    // No buffer view: every element is zero.
    return {
      buffer: new Uint8Array(0),
      view: new DataView(new ArrayBuffer(0)),
      base: 0,
      count: accessor.count,
      componentType: accessor.componentType,
      components,
      size,
      stride: components * size,
    };
  }
  const bufferView = doc.bufferViews?.[accessor.bufferView];
  if (bufferView === undefined) {
    throw new Error(`glTF: the ${what} buffer view ${accessor.bufferView} is missing`);
  }
  const buffer = buffers[bufferView.buffer ?? 0];
  if (buffer === undefined) {
    throw new Error(`glTF: the ${what} buffer ${bufferView.buffer ?? 0} is missing`);
  }
  const base = (bufferView.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const stride = bufferView.byteStride ?? components * size;
  if (!(stride >= components * size)) {
    throw new Error(`glTF: the ${what} stride ${stride} is narrower than its elements`);
  }
  if (accessor.count > 0) {
    const end = base + (accessor.count - 1) * stride + components * size;
    if (!(base >= 0) || end > buffer.length) {
      throw new Error(`glTF: the ${what} accessor runs past the end of its buffer`);
    }
  }
  return {
    buffer,
    view: new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength),
    base,
    count: accessor.count,
    componentType: accessor.componentType,
    components,
    size,
    stride,
  };
}

function readFloat(data: AccessorData, element: number, component: number): number {
  return data.view.getFloat32(data.base + element * data.stride + component * data.size, true);
}

function readPrimitive(
  doc: GltfDocument,
  buffers: Uint8Array[],
  node: GltfNode,
  mesh: { name?: string; primitives: GltfPrimitive[] },
  primitive: GltfPrimitive,
  world: Float64Array,
  usedNames: Map<string, number>,
): ImportedMesh {
  const name = dedupName(node, mesh, usedNames);
  if (primitive.extensions?.["KHR_draco_mesh_compression"] !== undefined) {
    throw new Error(`glTF: "${name}" uses KHR_draco_mesh_compression (decode it with importGLTFAsync)`);
  }
  if (typeof primitive.attributes["POSITION"] !== "number") {
    throw new Error(`glTF: "${name}" has a primitive without POSITION`);
  }
  const positions = readPositions(doc, buffers, primitive.attributes["POSITION"], name);
  const indices = readPrimitiveIndices(doc, buffers, primitive, positions.length / 3, name);
  // The node placement, baked: world positions, like the exporters write.
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i];
    const y = positions[i + 1];
    const z = positions[i + 2];
    positions[i] = world[0] * x + world[4] * y + world[8] * z + world[12];
    positions[i + 1] = world[1] * x + world[5] * y + world[9] * z + world[13];
    positions[i + 2] = world[2] * x + world[6] * y + world[10] * z + world[14];
  }
  const colors =
    typeof primitive.attributes["COLOR_0"] === "number"
      ? readColors(doc, buffers, primitive.attributes["COLOR_0"], positions.length / 3, name)
      : null;
  const uvs =
    typeof primitive.attributes["TEXCOORD_0"] === "number"
      ? readUvsUnlessSkipped(doc, buffers, primitive.attributes["TEXCOORD_0"], positions.length / 3, name)
      : NO_UVS;
  return { name, positions, indices, placement: world.slice(), colors, ...uvs };
}

/** The deduplicated mesh name: the node name, else the mesh name, else `"mesh"`. */
function dedupName(
  node: GltfNode,
  mesh: { name?: string; primitives: GltfPrimitive[] },
  usedNames: Map<string, number>,
): string {
  const base = node.name ?? mesh.name ?? "mesh";
  const seen = usedNames.get(base) ?? 0;
  usedNames.set(base, seen + 1);
  return seen === 0 ? base : `${base} (${seen + 1})`;
}

function readPositions(doc: GltfDocument, buffers: Uint8Array[], index: number, name: string): Float64Array {
  const data = accessorData(doc, buffers, index, "POSITION");
  if (data.components !== 3 || data.componentType !== 5126) {
    throw new Error(`glTF: "${name}" has POSITION with ${data.components} ${data.size}-byte components (VEC3 float)`);
  }
  const out = new Float64Array(3 * data.count);
  for (let i = 0; i < data.count; i++) {
    out[3 * i] = readFloat(data, i, 0);
    out[3 * i + 1] = readFloat(data, i, 1);
    out[3 * i + 2] = readFloat(data, i, 2);
    if (!Number.isFinite(out[3 * i]) || !Number.isFinite(out[3 * i + 1]) || !Number.isFinite(out[3 * i + 2])) {
      throw new Error(`glTF: "${name}" has a non-finite position`);
    }
  }
  return out;
}

function readPrimitiveIndices(
  doc: GltfDocument,
  buffers: Uint8Array[],
  primitive: GltfPrimitive,
  vertices: number,
  name: string,
): Uint32Array {
  const mode = primitive.mode ?? 4;
  let corners: Uint32Array;
  if (primitive.indices === undefined) {
    corners = Uint32Array.from({ length: accessorCount(doc, primitive, name) }, (_, i) => i);
  } else {
    const data = accessorData(doc, buffers, primitive.indices, "index");
    if (data.components !== 1 || (data.componentType !== 5121 && data.componentType !== 5123 && data.componentType !== 5125)) {
      throw new Error(`glTF: "${name}" has non-scalar 8/16/32-bit unsigned indices`);
    }
    corners = new Uint32Array(data.count);
    for (let i = 0; i < data.count; i++) {
      const at = data.base + i * data.stride;
      corners[i] =
        data.componentType === 5121
          ? data.view.getUint8(at)
          : data.componentType === 5123
            ? data.view.getUint16(at, true)
            : data.view.getUint32(at, true);
    }
  }
  for (const c of corners) {
    if (c >= vertices) {
      throw new Error(`glTF: "${name}" indexes vertex ${c} past its ${vertices} vertices`);
    }
  }
  if (mode === 4) {
    if (corners.length % 3 !== 0) {
      throw new Error(`glTF: "${name}" has ${corners.length} TRIANGLES corners (a multiple of 3)`);
    }
    return corners;
  }
  if (mode !== 5 && mode !== 6) {
    throw new Error(
      `glTF: "${name}" has primitive mode ${mode} (only TRIANGLES, TRIANGLE_STRIP and TRIANGLE_FAN are supported)`,
    );
  }
  if (corners.length < 3) {
    return new Uint32Array(0);
  }
  if (mode === 5) {
    // Triangle strip: alternate the winding so neighbours face the same way.
    const out = new Uint32Array((corners.length - 2) * 3);
    for (let i = 0; i + 2 < corners.length; i++) {
      if (i % 2 === 0) {
        out.set([corners[i], corners[i + 1], corners[i + 2]], 3 * i);
      } else {
        out.set([corners[i], corners[i + 2], corners[i + 1]], 3 * i);
      }
    }
    return out;
  }
  if (mode === 6) {
    const out = new Uint32Array((corners.length - 2) * 3);
    for (let i = 0; i + 2 < corners.length; i++) {
      out.set([corners[0], corners[i + 1], corners[i + 2]], 3 * i);
    }
    return out;
  }
  throw new Error(`glTF: unreachable primitive mode ${mode}`);
}

/** The corner count of a non-indexed primitive: its POSITION count. */
function accessorCount(doc: GltfDocument, primitive: GltfPrimitive, name: string): number {
  const accessor = doc.accessors?.[primitive.attributes["POSITION"]];
  if (accessor === undefined) {
    throw new Error(`glTF: "${name}" has a primitive without POSITION`);
  }
  return accessor.count;
}

/** The `uvs` and `uvsSkipped` fields of a primitive without `TEXCOORD_0`. */
const NO_UVS: Pick<ImportedMesh, "uvs" | "uvsSkipped"> = { uvs: null };

/**
 * Why glTF's `TEXCOORD_0` accessor `index` cannot be read, or `null` when it
 * can. Core glTF 2.0 allows float and normalized `u8`/`u16`;
 * `KHR_mesh_quantization` adds `i8`/`i16` and the integer types without
 * `normalized`. A missing accessor, or one of the wrong shape, is malformed
 * rather than unsupported: {@link readUvs} throws on it.
 */
function uvSkipReason(doc: GltfDocument, index: number): string | null {
  const accessor = doc.accessors?.[index];
  if (accessor === undefined) {
    return null;
  }
  if (accessor.sparse !== undefined) {
    return "TEXCOORD_0 is a sparse accessor, which is not supported";
  }
  const { componentType: type, normalized } = accessor;
  if (type === 5126 || ((type === 5121 || type === 5123) && normalized === true)) {
    return null;
  }
  if (type !== 5120 && type !== 5121 && type !== 5122 && type !== 5123) {
    return `TEXCOORD_0 has component type ${type}, which glTF does not allow for it`;
  }
  if (doc.extensionsUsed?.includes(QUANTIZATION) || doc.extensionsRequired?.includes(QUANTIZATION)) {
    return null;
  }
  const form = `${normalized === true ? "normalized" : "non-normalized"} ${COMPONENT_NAME[type]}`;
  return `TEXCOORD_0 is ${form}, which glTF allows only with ${QUANTIZATION}`;
}

const QUANTIZATION = "KHR_mesh_quantization";
const COMPONENT_NAME: Record<number, string> = { 5120: "i8", 5121: "u8", 5122: "i16", 5123: "u16" };

/** {@link readUvs}, or no UVs and the reason when the accessor is unsupported. */
function readUvsUnlessSkipped(
  doc: GltfDocument,
  buffers: Uint8Array[],
  index: number,
  vertices: number,
  name: string,
): Pick<ImportedMesh, "uvs" | "uvsSkipped"> {
  const uvsSkipped = uvSkipReason(doc, index);
  return uvsSkipped === null ? { uvs: readUvs(doc, buffers, index, vertices, name) } : { uvs: null, uvsSkipped };
}

function readUvs(
  doc: GltfDocument,
  buffers: Uint8Array[],
  index: number,
  vertices: number,
  name: string,
): Float32Array {
  const data = accessorData(doc, buffers, index, "TEXCOORD_0");
  if (data.components !== 2) {
    throw new Error(`glTF: "${name}" has TEXCOORD_0 with ${data.components} ${data.size}-byte components (VEC2 expected)`);
  }
  if (data.count !== vertices) {
    throw new Error(`glTF: "${name}" has ${data.count} UVs for ${vertices} vertices`);
  }
  const out = new Float32Array(2 * vertices);
  if (data.buffer.length === 0) {
    return out; // No buffer view: every element is zero.
  }
  const normalized = doc.accessors?.[index]?.normalized === true;
  for (let i = 0; i < vertices; i++) {
    for (let c = 0; c < 2; c++) {
      const at = data.base + i * data.stride + c * data.size;
      const v = uvComponent(data, at, normalized);
      if (!Number.isFinite(v)) {
        throw new Error(`glTF: "${name}" has a non-finite UV at vertex ${i}`);
      }
      out[2 * i + c] = v;
    }
  }
  return out;
}

/** One UV component at byte `at`, by glTF's accessor equations: float as stored, integers as stored or normalized. */
function uvComponent(data: AccessorData, at: number, normalized: boolean): number {
  switch (data.componentType) {
    case 5120: {
      const c = data.view.getInt8(at);
      return normalized ? Math.max(c / 127, -1) : c;
    }
    case 5121: {
      const c = data.view.getUint8(at);
      return normalized ? c / 255 : c;
    }
    case 5122: {
      const c = data.view.getInt16(at, true);
      return normalized ? Math.max(c / 32767, -1) : c;
    }
    case 5123: {
      const c = data.view.getUint16(at, true);
      return normalized ? c / 65535 : c;
    }
    default:
      return data.view.getFloat32(at, true);
  }
}

function readColors(
  doc: GltfDocument,
  buffers: Uint8Array[],
  index: number,
  vertices: number,
  name: string,
): Uint8Array {
  const data = accessorData(doc, buffers, index, "COLOR_0");
  if (
    (data.components !== 3 && data.components !== 4) ||
    (data.componentType !== 5121 && data.componentType !== 5126)
  ) {
    throw new Error(`glTF: "${name}" has COLOR_0 with ${data.components} ${data.size}-byte components (u8 or float VEC3/VEC4)`);
  }
  if (data.count !== vertices) {
    throw new Error(`glTF: "${name}" has ${data.count} colors for ${vertices} vertices`);
  }
  if (data.size === 1 && data.components === 4) {
    // RGBA bytes, packed or strided: copy whole quads.
    const out = new Uint8Array(4 * vertices);
    for (let i = 0; i < vertices; i++) {
      const at = data.base + i * data.stride;
      out[4 * i] = data.view.getUint8(at);
      out[4 * i + 1] = data.view.getUint8(at + 1);
      out[4 * i + 2] = data.view.getUint8(at + 2);
      out[4 * i + 3] = data.view.getUint8(at + 3);
    }
    return out;
  }
  const out = new Uint8Array(4 * vertices);
  for (let i = 0; i < vertices; i++) {
    for (let c = 0; c < 4; c++) {
      let v: number;
      if (c < data.components) {
        const at = data.base + i * data.stride + c * data.size;
        v = data.size === 1 ? data.view.getUint8(at) / 255 : data.view.getFloat32(at, true);
      } else {
        v = 1; // A VEC3 color is opaque.
      }
      out[4 * i + c] = Math.round(Math.min(1, Math.max(0, v)) * 255);
    }
  }
  return out;
}
