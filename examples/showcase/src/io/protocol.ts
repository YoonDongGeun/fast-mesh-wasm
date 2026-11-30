// Messages between the page and the loader Worker (parser.worker.ts).
import type { ImportScale } from "../shared/ux/units";
import type { Vec3 } from "./mesh-data";
import type { PhantomKind } from "./phantom";
import type { SampleKind } from "./vtkjs";

export interface DecimateOnLoadOptions {
  threshold: number;
  target: number;
}

export type LoaderRequest =
  /**
   * Parse a file (read in the Worker: the page never touches its bytes).
   * `buffers` carries a `.gltf`/`.glb` asset's sibling `.bin` files from the
   * same drop batch, for its external buffers. `importScale` is applied once,
   * to the parsed positions (unset: the numbers stay as they are). Only mesh
   * files take one: a DICOM series states its spacing in mm.
   */
  | {
      kind: "file";
      id: number;
      file: File;
      buffers?: File[];
      importScale?: ImportScale;
      decimate?: DecimateOnLoadOptions;
    }
  /** Stack DICOM files into their series and mesh each isosurface (`threshold` null takes Otsu's). */
  | { kind: "dicom"; id: number; files: File[]; threshold: number | null; decimate?: DecimateOnLoadOptions }
  /** Mesh a procedural DICOM phantom through the same extraction pipeline. */
  | { kind: "phantom"; id: number; phantom: PhantomKind; decimate?: DecimateOnLoadOptions }
  /** Mesh a bundled sample CT through the same extraction pipeline. */
  | { kind: "sample"; id: number; sample: SampleKind; decimate?: DecimateOnLoadOptions }
  /** Extract an isosurface surface mesh from a retained volume into the shared scene. */
  | { kind: "extractIsosurface"; id: number; volumeId: string; threshold: number; name?: string; decimate?: DecimateOnLoadOptions }
  /** Fetch a retained source volume (page cache miss). */
  | { kind: "volume"; id: number; volumeId: string }
  /** Drop a retained source volume (fire-and-forget: no reply). */
  | { kind: "dropVolume"; volumeId: string }
  /** Generate the demo meshes (spec §6.8); `big` makes A and B about a million triangles each, a number about that many. */
  | { kind: "demo"; id: number; big: boolean | number; decimate?: DecimateOnLoadOptions }
  /** Drop the worker-side job `id`: its late reply is ignored page-side. */
  | { kind: "cancel"; id: number };

/** A mesh ready for `store.addMesh`; its arrays are transferred to the page. */
export interface LoadedMesh {
  name: string;
  positions: Float64Array;
  indices: Uint32Array;
  /** Its bounding box centre (the mesh origin, so the gizmo sits on it) and half diagonal. */
  center: Vec3;
  radius: number;
  /** The retained source volume's id (DICOM + phantoms), for the volume view. */
  volumeId: string | null;
  /** The suggested volume preset (a sample's descriptor hint), if any. */
  preset: string | null;
  /** The scale already applied to `positions`, if any: provenance, never re-applied. */
  importScale?: ImportScale;
  /** Set when the worker decimated this mesh on load. */
  decimated?: { from: number; to: number };
  /** Optional per-vertex sRGB colors (4 RGBA bytes per vertex), used by Duplicate. */
  colors?: Uint8Array;
  /** Optional per-vertex UVs (2 floats per vertex), used by Duplicate. */
  uvs?: Float32Array;
}

/** A retained source volume, fetched for the volume view (values transferred). */
export interface VolumePayload {
  volumeId: string;
  columns: number;
  rows: number;
  slices: number;
  spacing: [number, number, number];
  origin: [number, number, number];
  values: Float32Array;
  /** Procedural phantom SDF: map to pseudo-HU for the CT presets. */
  pseudoHu: boolean;
}

export type LoaderReply =
  | { kind: "parsing"; id: number }
  /** Coarse stage progress (the parsers run as single calls; see #64). */
  | { kind: "progress"; id: number; phase: "reading" | "parsing" | "decimating"; fraction: number }
  | { kind: "meshes"; id: number; meshes: LoadedMesh[] }
  | { kind: "volume"; id: number; volume: VolumePayload }
  | { kind: "error"; id: number; message: string };
