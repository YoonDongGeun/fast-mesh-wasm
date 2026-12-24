// What is set up on a mesh to deform it (#193): the cage around it, the vertices
// that hold still and those that are pulled somewhere. A vertex does one of the
// two, whichever it was told last.
import type { FfdLatticeData } from "fast-mesh-wasm";
import type { Vec3Tuple } from "./ffd-lattice";

export interface DeformHandle {
  readonly vertex: number;
  /** Where it goes, in the mesh's own coordinates. */
  readonly target: Vec3Tuple;
}

export interface DeformRig {
  readonly lattice: FfdLatticeData | null;
  readonly anchors: readonly number[];
  readonly handles: readonly DeformHandle[];
}

export const NO_RIG: DeformRig = { lattice: null, anchors: [], handles: [] };

/** With these vertices, and no others, holding still. */
export function withAnchors(rig: DeformRig, anchors: readonly number[]): DeformRig {
  const held = new Set(anchors);
  return { ...rig, anchors, handles: rig.handles.filter(({ vertex }) => !held.has(vertex)) };
}

export function withHandle(rig: DeformRig, handle: DeformHandle): DeformRig {
  return {
    ...rig,
    anchors: rig.anchors.filter((vertex) => vertex !== handle.vertex),
    handles: [...rig.handles.filter(({ vertex }) => vertex !== handle.vertex), handle],
  };
}
