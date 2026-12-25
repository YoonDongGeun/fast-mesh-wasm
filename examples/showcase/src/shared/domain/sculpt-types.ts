// Pure sculpt brush and mask domain types shared across state and sculpt features.
import type { MeshHandle } from "fast-mesh-wasm";

/** The sculpt brushes, by the name of what each does. */
export type BrushId =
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
