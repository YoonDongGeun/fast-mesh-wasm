// What the brushes can do to a surface, and one dab of it as the engine takes it.
import type { SculptBrushOp, SurfaceFilter, Symmetry, Vec3 } from "fast-mesh-wasm";
import type {
  SculptFilterKind,
  SculptFilterSettings,
  SculptMethods,
  SculptSymmetrySettings,
} from "../../../shared/ux/settings";
import type { SculptSettings } from "./sculpt-settings";

export interface MethodOption<M extends string> {
  value: M;
  label: string;
  description: string;
}

/** The ways a brush can go about it, by the name under which the settings keep the one that is picked. */
export const METHOD_OPTIONS: { readonly [K in keyof SculptMethods]: readonly MethodOption<SculptMethods[K]>[] } = {
  inflate: [
    { value: "vertexNormal", label: "Vertex normal", description: "Displace each vertex along its live smooth normal" },
    { value: "averageNormal", label: "Average normal", description: "Push uniformly along the brush's falloff-weighted normal" },
    { value: "strokeNormal", label: "Stroke normal", description: "Follow frozen pre-stroke normals to prevent folding" },
  ],
  smooth: [
    { value: "laplacian", label: "Laplacian", description: "Fast uniform umbrella relaxation that melts bumps quickly" },
    { value: "taubin", label: "Taubin", description: "Two-step λ/μ low-pass filter that preserves volume" },
    { value: "hcLaplacian", label: "HC-Laplacian", description: "Humphrey-class pushback toward original form" },
    { value: "cotangent", label: "Cotangent", description: "Mean-curvature cotangent weights independent of triangulation" },
  ],
  grab: [
    { value: "sphere", label: "Sphere", description: "Euclidean brush sphere with fold-safe adaptive reach" },
    { value: "geodesic", label: "Geodesic", description: "Surface-connected geodesic distance that respects gaps" },
    { value: "kelvinlet", label: "Kelvinlet", description: "Regularized elastic Green's function deformation" },
  ],
  twist: [
    { value: "vortex", label: "Vortex", description: "Rigid falloff-weighted Rodrigues rotation around brush normal" },
    { value: "kelvinlet", label: "Kelvinlet", description: "Elastic rotational Kelvinlet swirl with smooth shear" },
  ],
};

export const FILTER_KIND_OPTIONS: readonly MethodOption<SculptFilterKind>[] = [
  { value: "none", label: "None", description: "Affect all surface features inside the brush" },
  { value: "peaksOnly", label: "Peaks only", description: "Mask brush to convex ridges and outward bumps" },
  { value: "valleysOnly", label: "Valleys only", description: "Mask brush to concave grooves and cavities" },
  { value: "normalAngle", label: "Normal angle", description: "Restrict brush to faces within a normal cone" },
];

/** How often a dab of Smooth relaxes what is under it. */
export const SMOOTH_CYCLES = 2;

/** Converts persisted filter settings into an engine `SurfaceFilter` (`undefined` when `"none"`). */
export function toSurfaceFilter(filter?: SculptFilterSettings): SurfaceFilter | undefined {
  if (filter === undefined || filter.kind === "none") {
    return undefined;
  }
  if (filter.kind === "peaksOnly" || filter.kind === "valleysOnly") {
    return {
      kind: filter.kind,
      threshold: filter.threshold,
      contrast: filter.contrast,
    };
  }
  return {
    kind: "normalAngle",
    maxAngleDeg: filter.maxAngleDeg,
  };
}

/** Converts persisted symmetry settings into an engine `Symmetry` (`undefined` when all off). */
export function toSymmetry(symmetry?: SculptSymmetrySettings): Symmetry | undefined {
  if (symmetry === undefined || (!symmetry.x && !symmetry.y && !symmetry.z)) {
    return undefined;
  }
  return { x: symmetry.x, y: symmetry.y, z: symmetry.z };
}

/** Active mirror-reflected centers across local `x = 0`, `y = 0`, `z = 0` planes. */
export function reflectCenters(
  center: readonly [number, number, number],
  symmetry?: Symmetry,
): [number, number, number][] {
  const [cx, cy, cz] = center;
  const sx = symmetry?.x === true;
  const sy = symmetry?.y === true;
  const sz = symmetry?.z === true;
  const out: [number, number, number][] = [];
  for (let bits = 0; bits < 8; bits++) {
    if (((bits & 1) !== 0 && !sx) || ((bits & 2) !== 0 && !sy) || ((bits & 4) !== 0 && !sz)) {
      continue;
    }
    const rx = (bits & 1) !== 0 ? (cx === 0 ? 0 : -cx) : cx;
    const ry = (bits & 2) !== 0 ? (cy === 0 ? 0 : -cy) : cy;
    const rz = (bits & 4) !== 0 ? (cz === 0 ? 0 : -cz) : cz;
    if (!out.some((p) => p[0] === rx && p[1] === ry && p[2] === rz)) {
      out.push([rx, ry, rz]);
    }
  }
  return out;
}

/** What is the same for all brushes in one dab. */
type Everywhere = "center" | "radius" | "falloff" | "filter" | "symmetry" | "protect";
type Own<Op> = Op extends SculptBrushOp ? Omit<Op, Everywhere> : never;

/** What a brush does with a dab: its operation, without where and on what. */
export type BrushEffect = Own<SculptBrushOp>;

/** One dab at `center`, in the mesh's own coordinates. */
export function brushOperation(
  { falloff, filter, symmetry }: Pick<SculptSettings, "falloff" | "filter" | "symmetry">,
  center: Readonly<Vec3>,
  radius: number,
  { op, ...own }: BrushEffect,
): SculptBrushOp {
  const only = toSurfaceFilter(filter);
  const mirrored = toSymmetry(symmetry);
  const everywhere = { ...(only && { filter: only }), ...(mirrored && { symmetry: mirrored }) };
  return { op, center: [...center], radius, falloff, ...own, ...everywhere } as SculptBrushOp;
}
