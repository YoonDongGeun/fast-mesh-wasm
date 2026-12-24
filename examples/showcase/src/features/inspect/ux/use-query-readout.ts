// What the measure panel says of the vertex that was asked for (#110).
import type { Scene } from "fast-mesh-wasm";
import { useScene } from "fast-mesh-wasm/react";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { useEffect, useState } from "react";
import { useDocument } from "../../../editor-core/react";
import type { InspectQuery } from "../tools/inspect-tool";
import { readMeasure } from "./inspect-tools";

/** The value shown last, for the test hook. */
export const queryProbe: { value: number | null } = { value: null };

/**
 * The vertex's value on whatever colours its mesh (`null` without a coloring),
 * and the mesh's area and volume, read again for each vertex.
 */
export function useQueryReadout(
  scene: Scene | WorkerScene,
  query: InspectQuery | null,
): { value: number | null; measure: { area: number; volume: number | null } | null } {
  const store = useScene();
  const overlay = useDocument((s) => s.surfaceFieldValues);
  const [value, setValue] = useState<number | null>(null);
  const [measure, setMeasure] = useState<{ area: number; volume: number | null } | null>(null);
  useEffect(() => {
    if (query === null) {
      setValue(null);
      setMeasure(null);
      return;
    }
    let alive = true;
    if (overlay !== null && overlay.mesh === query.mesh) {
      const own = overlay.values[query.slot];
      setValue(own !== undefined && Number.isFinite(own) ? own : null);
    } else {
      store
        .fetchColoringValues(query.mesh)
        .then((values) => alive && setValue(values?.[query.slot] ?? null))
        .catch(() => alive && setValue(null));
    }
    void readMeasure(scene, query.mesh).then((m) => alive && setMeasure(m));
    return () => {
      alive = false;
    };
  }, [store, scene, query, overlay]);
  useEffect(() => {
    queryProbe.value = value;
  }, [value]);
  return { value, measure };
}
