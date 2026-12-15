// Serialized async mask-paint step checking topology version before trusting fresh mask IDs.
import type { MeshHandle } from "fast-mesh-wasm";
import type { MaskPaintState } from "./mask-live-hooks";
import type { MaskLiveTracker } from "./mask-live-tracker";
import { unionMaskIds } from "./sculpt-mask";

export async function applyMaskPaintStep(params: {
  mesh: MeshHandle;
  centers: readonly (readonly [number, number, number])[];
  radius: number;
  verticesInSphere: (mesh: MeshHandle, center: readonly [number, number, number], radius: number) => Promise<Uint32Array>;
  views: (mesh: MeshHandle) => { positions(): ArrayLike<number> };
  tracker: MaskLiveTracker;
  isAlive: () => boolean;
  getPrevMask: () => MaskPaintState | null;
  setMask: (next: MaskPaintState | null) => void;
  onStale: () => void;
  clearNotice?: () => void;
}): Promise<boolean> {
  const { mesh, centers, radius, verticesInSphere, views, tracker, isAlive, getPrevMask, setMask, onStale, clearNotice } =
    params;
  const epochBefore = tracker.topologyVersion(mesh);
  let picked: Uint32Array[];
  try {
    picked = await Promise.all(centers.map((c) => verticesInSphere(mesh, c, radius)));
  } catch {
    return false;
  }
  if (!isAlive() || epochBefore !== tracker.topologyVersion(mesh)) {
    return false;
  }
  let slots: number;
  try {
    slots = views(mesh).positions().length / 3;
  } catch {
    return false;
  }
  if (epochBefore !== tracker.topologyVersion(mesh)) {
    return false;
  }
  let fresh = picked[0] ?? new Uint32Array(0);
  for (let k = 1; k < picked.length; k++) {
    fresh = unionMaskIds(fresh, picked[k]);
  }
  const prev = getPrevMask();
  if (prev !== null && prev.mesh === mesh) {
    const check = tracker.checkMask(mesh, prev);
    if (check === null || epochBefore !== tracker.topologyVersion(mesh)) {
      return false;
    }
    if (!check.ok) {
      tracker.invalidate(mesh);
      onStale();
      if (epochBefore === tracker.topologyVersion(mesh)) {
        tracker.trust(mesh, fresh, slots);
      }
      setMask({ mesh, vertices: fresh, slots });
      return true;
    }
    const nextVertices = unionMaskIds(prev.vertices, fresh);
    tracker.trust(mesh, nextVertices, slots, prev.inherited === undefined || prev.inherited.size === 0);
    setMask({ mesh, vertices: nextVertices, slots, inherited: prev.inherited });
  } else {
    tracker.trust(mesh, fresh, slots);
    setMask({ mesh, vertices: fresh, slots });
  }
  clearNotice?.();
  return true;
}
