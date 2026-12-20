// The collision panel's heatmap settings: the sliders' scale from the meshes
// coloured, their values from the app state clamped to contactHeatmap's
// limits, and the heatmap both modes colour with.
import type { MeshHandle } from "fast-mesh-wasm";
import { contactHeatmap, type DistanceColoring } from "fast-mesh-wasm/store";
import { useMemo } from "react";
import type { Item } from "../../../editor-core/document/types";
import { useEditor, useView } from "../../../editor-core/react";
import type { HeatmapParams } from "../../../editor-core/state/types";
import { heatmapLimits, meshScale } from "./collision-math";

export type Heatmap = Omit<DistanceColoring, "distanceTo">;

export interface HeatmapSettings {
  readonly scale: number;
  readonly step: number;
  readonly depth: number;
  readonly gap: number;
  readonly tolerance: number;
  readonly toleranceMax: number;
  readonly fast: boolean;
  readonly softness: number;
  readonly heat: Heatmap;
  readonly set: (patch: Partial<HeatmapParams>) => void;
}

/**
 * The heatmap settings for the meshes `shown`. The values are in mm, whatever
 * the display unit: changing that moves no value, so no colouring (only the
 * sliders convert). `set` writes a slider's value with the others as clamped.
 */
export function useHeatmapSettings(
  items: readonly Item[],
  shown: readonly (MeshHandle | null)[],
): HeatmapSettings {
  const { view } = useEditor();
  const scale = meshScale(items, shown);
  // `null` until a slider moves: the defaults then follow the scale.
  // In the view state (persisted: last-used), not local: the status bar's
  // reset restores them with the rest of the display settings.
  const params = useView((s) => s.heatmapParams);
  const fast = useView((s) => s.heatmapFast);
  const softness = useView((s) => s.edgeSoftness);
  const { step, depth, gap, tolerance, toleranceMax } = heatmapLimits(params, scale);
  const set = (patch: Partial<HeatmapParams>) => view.setHeatmapParams({ depth, gap, tolerance, ...patch });

  const heat = useMemo(
    () => contactHeatmap({ depth, gap, tolerance, exactDepth: !fast }),
    [depth, gap, tolerance, fast],
  );
  return { scale, step, depth, gap, tolerance, toleranceMax, fast, softness, heat, set };
}
