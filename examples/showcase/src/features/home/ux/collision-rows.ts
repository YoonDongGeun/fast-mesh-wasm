// The collision summary as the rows of a file (#127).
import type { MeshHandle } from "fast-mesh-wasm";
import type { Item } from "../../../editor-core/document/types";
import type { GroupReadouts, Readouts } from "../../../editor-core/state/readouts";
import type { CollisionCsvRow } from "../../../io/report";

/**
 * The pair mode's single row (under the pair as picked now) and the group
 * mode's row for each pair, by name. Empty until a readout has landed.
 */
export function buildCollisionRows(
  items: readonly Item[],
  pair: { a: MeshHandle | null; b: MeshHandle | null },
  collision: { readouts: Readouts | null },
  group: { readouts: GroupReadouts | null },
): CollisionCsvRow[] {
  const nameOf = (m: MeshHandle): string => items.find((i) => i.mesh === m)?.name ?? "?";
  const rows: CollisionCsvRow[] = [];
  const r = collision.readouts;
  if (r !== null && pair.a !== null && pair.b !== null) {
    rows.push({
      a: nameOf(pair.a),
      b: nameOf(pair.b),
      gap: r.gap,
      intersects: r.intersects,
      depth: r.penetration?.depth ?? null,
    });
  }
  const g = group.readouts;
  if (g !== null) {
    for (const p of g.pairs) {
      rows.push({ a: nameOf(p.a), b: nameOf(p.b), gap: p.gap, intersects: p.intersects, depth: p.depth });
    }
  }
  return rows;
}
