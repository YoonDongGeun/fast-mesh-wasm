// Typed ViewportRuntime extension slot for CT MPR slice quads so viewport/ux
// remains completely decoupled from features/ct/.
import type { ViewportRuntime } from "../../../viewport/ux/viewport-runtime";
import type { SceneSliceQuads } from "../ui/SceneSlices";

/** Extension key storing the per-viewport `SceneSliceQuads` instance. */
export const SLICE_QUADS_SLOT = Symbol("ct:sliceQuads");

/** Returns the `SceneSliceQuads` attached to `runtime`, or `null` if none is mounted. */
export function getSliceQuads(runtime: ViewportRuntime): SceneSliceQuads | null {
  return runtime.getExtension<SceneSliceQuads>(SLICE_QUADS_SLOT);
}

/** Registers or clears `SceneSliceQuads` on `runtime`. */
export function setSliceQuads(runtime: ViewportRuntime, quads: SceneSliceQuads | null): void {
  runtime.setExtension(SLICE_QUADS_SLOT, quads);
}
