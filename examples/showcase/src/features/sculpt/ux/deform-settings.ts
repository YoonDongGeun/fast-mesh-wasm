// What free-form deformation can be set to (#193), by method. The panel's
// buttons and the drags in the viewport go by the same numbers.
import type { ArapWeights, FfdBasis, FfdOutsideMode, KelvinletScale } from "fast-mesh-wasm";
import type { Vec3Tuple } from "./ffd-lattice";

/** By a cage around the mesh, by points that are pulled, by a force at a point, or as cloth. */
export type DeformMethod = "ffd" | "arap" | "kelvinlet" | "xpbd";

export type KelvinletKind = "grab" | "scale" | "twist" | "pinch";

export interface DeformSettings {
  readonly method: DeformMethod;
  readonly ffd: {
    /** How many control points the next cage gets along each side. */
    readonly dims: readonly [number, number, number];
    readonly basis: FfdBasis;
    readonly padding: number;
    readonly outsideMode: FfdOutsideMode;
    /** The control point that the panel moves, and by how much. */
    readonly point: Vec3Tuple;
    readonly step: Vec3Tuple;
  };
  readonly arap: {
    readonly weights: ArapWeights;
    readonly iterations: number;
    /** The vertices that the panel holds and pulls, and by how much it pulls. */
    readonly anchor: number;
    readonly handle: number;
    readonly step: Vec3Tuple;
  };
  readonly kelvinlet: {
    readonly kind: KelvinletKind;
    readonly scale: KelvinletScale;
    readonly nu: number;
    readonly epsilon: number;
    readonly symmetry: { readonly x: boolean; readonly y: boolean; readonly z: boolean };
    /** Where the panel's button deforms, and how much: a scale by `magnitude`, the others by `force`. */
    readonly center: Vec3Tuple;
    readonly force: Vec3Tuple;
    readonly magnitude: number;
  };
  readonly xpbd: {
    readonly substeps: number;
    readonly iterations: number;
    readonly damping: number;
    readonly gravity: Vec3Tuple;
    readonly stretchCompliance: number;
    readonly bendCompliance: number;
    readonly selfCollision: boolean;
    readonly collisionThickness: number;
  };
  /** What stays where it is: the sculpt mask, and what lies in a box. */
  readonly protection: {
    readonly mask: boolean;
    readonly pinBox: { readonly on: boolean; readonly min: Vec3Tuple; readonly max: Vec3Tuple };
  };
}

export const DEFAULT_DEFORM: DeformSettings = {
  method: "ffd",
  ffd: { dims: [3, 3, 3], basis: "bernstein", padding: 0, outsideMode: "clamp", point: [1, 2, 1], step: [0, 0.25, 0] },
  arap: { weights: "cotangent", iterations: 15, anchor: 0, handle: 1, step: [0, 0.25, 0] },
  kelvinlet: {
    kind: "grab",
    scale: "bi",
    nu: 0.35,
    epsilon: 0.4,
    symmetry: { x: false, y: false, z: false },
    center: [0, 0, 0],
    force: [0, 0.3, 0],
    magnitude: 0.25,
  },
  xpbd: {
    substeps: 4,
    iterations: 4,
    damping: 0.02,
    gravity: [0, -0.25, 0],
    stretchCompliance: 0,
    bendCompliance: 0.02,
    selfCollision: true,
    collisionThickness: 0.02,
  },
  protection: { mask: true, pinBox: { on: false, min: [-10, -10, -10], max: [10, -0.25, 10] } },
};
