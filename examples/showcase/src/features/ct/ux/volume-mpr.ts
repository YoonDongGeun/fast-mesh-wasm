// The linked volume-view state (`EditorView.volumeMpr`): seeded when the Voxel
// editor shows a volume (or the mesh editor selects one), patched by the
// editor's controls, the viewport overlay and the slice views, so all of them
// stay linked. A patch for a volume no longer linked is dropped.
import { type Dispatch, type SetStateAction, useEffect, useMemo } from "react";
import { useStoreSlice } from "../../../editor-core/react";
import type { EditorView } from "../../../editor-core/state/editor-view";
import type { VolumeMpr } from "../../../editor-core/state/types";
import type { VolumePayload } from "../../../io/protocol";
import { displayValues } from "./volume-data";
import { dataRange } from "./volume-lut";
import { presetWindowLevel, WINDOW_PRESETS } from "./volume-presets";
import type { SliceAxis } from "./volume-slice";

/** Patches the linked state while it is `volumeId`'s. */
export function patchVolumeMpr(view: EditorView, volumeId: string, patch: Partial<Omit<VolumeMpr, "volumeId">>): void {
  const cur = view.getSnapshot().volumeMpr;
  if (cur !== null && cur.volumeId === volumeId) {
    view.setVolumeMpr({ ...cur, ...patch });
  }
}

/**
 * The linked state for `payload`: seeded with the middle slices, the first
 * window, `initialPreset` and the 3D tab, unless it is this volume's already.
 * `live` is the state while it is this volume's (`null` before the seed
 * lands); `display` and `range` are the volume's display values and their
 * range, which the window and level resolve against.
 */
export function useVolumeMpr(
  view: EditorView,
  payload: VolumePayload,
  volumeId: string,
  initialPreset: number,
): {
  live: VolumeMpr | null;
  display: Float32Array;
  range: [number, number];
  windowName: string;
  colorWindow: number;
  colorLevel: number;
  setPreset: (i: number) => void;
  setWindow: (i: number) => void;
  setSlices: Dispatch<SetStateAction<Record<SliceAxis, number>>>;
} {
  const mpr = useStoreSlice(view, (s) => s.volumeMpr);
  useEffect(() => {
    const existing = view.getSnapshot().volumeMpr;
    if (existing === null || existing.volumeId !== volumeId) {
      view.setVolumeMpr({
        volumeId,
        slices: {
          axial: Math.floor((payload.slices - 1) / 2),
          coronal: Math.floor((payload.rows - 1) / 2),
          sagittal: Math.floor((payload.columns - 1) / 2),
        },
        window: 0,
        inScene: true,
        preset: initialPreset,
        tab: "volume",
      });
    }
  }, [view, payload, volumeId, initialPreset]);
  const display = useMemo(() => displayValues(payload.values, payload.pseudoHu), [payload]);
  const range = useMemo(() => dataRange(display), [display]);
  const live = mpr !== null && mpr.volumeId === volumeId ? mpr : null;
  const preset = WINDOW_PRESETS[live?.window ?? 0];
  const { window: colorWindow, level: colorLevel } = presetWindowLevel(preset, range);
  const setSlices: Dispatch<SetStateAction<Record<SliceAxis, number>>> = (update) => {
    const cur = view.getSnapshot().volumeMpr;
    if (cur === null || cur.volumeId !== volumeId) {
      return;
    }
    view.setVolumeMpr({ ...cur, slices: typeof update === "function" ? update(cur.slices) : update });
  };
  return {
    live,
    display,
    range,
    windowName: preset.name,
    colorWindow,
    colorLevel,
    setPreset: (i) => patchVolumeMpr(view, volumeId, { preset: i }),
    setWindow: (i) => patchVolumeMpr(view, volumeId, { window: i }),
    setSlices,
  };
}
