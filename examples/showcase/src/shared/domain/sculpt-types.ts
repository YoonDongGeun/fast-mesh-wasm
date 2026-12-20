// Pure sculpt brush and mask domain types shared across state and sculpt features.
import type { MeshHandle } from "fast-mesh-wasm";
import type { SculptFilterSettings, SculptMethods, SculptSymmetrySettings } from "../ux/settings";

export type SculptOpName = "inflate" | "smooth" | "relax" | "grab" | "flatten" | "crease" | "clay" | "twist";

/** The toolbox's brush picker (the viewport paints its strokes). */
export type SculptTool =
  | "inflate"
  | "deflate"
  | "smooth"
  | "grab"
  | "flatten"
  | "scrape"
  | "fill"
  | "crease"
  | "pinch"
  | "clay"
  | "clayStrips"
  | "twist";

/** A sculpt brush armed on a mesh (`EditorTools.sculpt`). */
export interface SculptBrush {
  mesh: MeshHandle;
  tool?: SculptTool;
  op: SculptOpName;
  radius: number;
  strength: number;
  falloff: "linear" | "smooth";
  cycles: number;
  /** The grab drag vector in local coordinates (the grab tool only). */
  direction: [number, number, number];
  methods?: SculptMethods;
  grabPoisson?: number;
  filter?: SculptFilterSettings;
  symmetry?: SculptSymmetrySettings;
}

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
  /** `positions().length / 3` when painted. */
  slots: number;
  /**
   * The slots in `vertices` no one painted: splits between masked vertices,
   * kept as painted so `maskRadius` / `clear` / overlay can stay faithful.
   */
  inherited?: ReadonlySet<number>;
}
