// What a free-form deformation leaves where it is (#193): the vertices of the
// sculpt mask, and those that lie in a box.
import type { FreeformProtection } from "fast-mesh-wasm";
import { liveVertices } from "../../../engine/ops/live-triangles";
import type { Vec3Tuple } from "./ffd-lattice";

/** Two corners across from each other, in the mesh's own coordinates. */
export interface PinBox {
  readonly min: Readonly<Vec3Tuple>;
  readonly max: Readonly<Vec3Tuple>;
}

/** `undefined` when nothing has to hold still. Of what is asked, the engine takes only vertices that are there. */
export function protectionOf(
  mesh: { positions(): ArrayLike<number>; indices(): ArrayLike<number> },
  masked: ArrayLike<number>,
  box: PinBox | null,
): FreeformProtection | undefined {
  if (masked.length === 0 && box === null) {
    return undefined;
  }
  const positions = mesh.positions();
  const isMasked = new Uint8Array(positions.length / 3);
  for (let k = 0; k < masked.length; k++) {
    isMasked[masked[k]] = 1;
  }
  const isInBox = (vertex: number) =>
    box !== null &&
    [0, 1, 2].every((axis) => {
      const at = positions[3 * vertex + axis];
      const [a, b] = [box.min[axis], box.max[axis]];
      return at >= Math.min(a, b) && at <= Math.max(a, b);
    });
  const vertices = liveVertices(mesh.indices()).filter((vertex) => isMasked[vertex] === 1 || isInBox(vertex));
  // A weight of 0 holds a vertex, 1 lets it go freely.
  return vertices.length === 0 ? undefined : { vertices, weights: new Float32Array(vertices.length) };
}
