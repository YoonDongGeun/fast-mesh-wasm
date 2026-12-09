// Sculpt brush types, algorithm option tables, brush factory, and dab op mapping.
import type {
  GrabMethod,
  InflateMethod,
  MeshHandle,
  RepairOp,
  SmoothMethod,
  SurfaceFilter,
  Symmetry,
  TwistMethod,
} from "fast-mesh-wasm";
import type {
  SculptFilterKind,
  SculptFilterSettings,
  SculptMethods,
  SculptSymmetrySettings,
} from "../../../shared/ux/settings";

export type SculptOpName = "inflate" | "smooth" | "relax" | "grab" | "flatten" | "crease" | "clay" | "twist";

/** The toolbox's brush picker (the viewport paints its strokes). */
export type SculptTool =
  | "inflate"
  | "deflate"
  | "smooth"
  | "grab"
  | "flatten"
  | "scrape"
  | "fill"
  | "crease"
  | "pinch"
  | "clay"
  | "clayStrips"
  | "twist";

/** A sculpt brush armed on a mesh (app-state `sculpt`). */
export interface SculptBrush {
  mesh: MeshHandle;
  tool?: SculptTool;
  op: SculptOpName;
  radius: number;
  strength: number;
  falloff: "linear" | "smooth";
  cycles: number;
  /** The grab drag vector in local coordinates (the grab tool only). */
  direction: [number, number, number];
  methods?: SculptMethods;
  grabPoisson?: number;
  filter?: SculptFilterSettings;
  symmetry?: SculptSymmetrySettings;
}

const DEFAULT_SCULPT_METHODS: SculptMethods = {
  inflate: "averageNormal",
  smooth: "laplacian",
  grab: "sphere",
  twist: "vortex",
};

export interface MethodOption<M extends string> {
  value: M;
  label: string;
  description: string;
}

export const INFLATE_METHOD_OPTIONS: readonly MethodOption<InflateMethod>[] = [
  { value: "vertexNormal", label: "Vertex normal", description: "Displace each vertex along its live smooth normal" },
  { value: "averageNormal", label: "Average normal", description: "Push uniformly along the brush's falloff-weighted normal" },
  { value: "strokeNormal", label: "Stroke normal", description: "Follow frozen pre-stroke normals to prevent folding" },
];

export const SMOOTH_METHOD_OPTIONS: readonly MethodOption<SmoothMethod>[] = [
  { value: "laplacian", label: "Laplacian", description: "Fast uniform umbrella relaxation that melts bumps quickly" },
  { value: "taubin", label: "Taubin", description: "Two-step λ/μ low-pass filter that preserves volume" },
  { value: "hcLaplacian", label: "HC-Laplacian", description: "Humphrey-class pushback toward original form" },
  { value: "cotangent", label: "Cotangent", description: "Mean-curvature cotangent weights independent of triangulation" },
];

export const GRAB_METHOD_OPTIONS: readonly MethodOption<GrabMethod>[] = [
  { value: "sphere", label: "Sphere", description: "Euclidean brush sphere with fold-safe adaptive reach" },
  { value: "geodesic", label: "Geodesic", description: "Surface-connected geodesic distance that respects gaps" },
  { value: "kelvinlet", label: "Kelvinlet", description: "Regularized elastic Green's function deformation" },
];

export const TWIST_METHOD_OPTIONS: readonly MethodOption<TwistMethod>[] = [
  { value: "vortex", label: "Vortex", description: "Rigid falloff-weighted Rodrigues rotation around brush normal" },
  { value: "kelvinlet", label: "Kelvinlet", description: "Elastic rotational Kelvinlet swirl with smooth shear" },
];

export const FILTER_KIND_OPTIONS: readonly MethodOption<SculptFilterKind>[] = [
  { value: "none", label: "None", description: "Affect all surface features inside the brush" },
  { value: "peaksOnly", label: "Peaks only", description: "Mask brush to convex ridges and outward bumps" },
  { value: "valleysOnly", label: "Valleys only", description: "Mask brush to concave grooves and cavities" },
  { value: "normalAngle", label: "Normal angle", description: "Restrict brush to faces within a normal cone" },
];

/**
 * The repair op a tool paints (deflate is inflate with a flipped strength;
 * scrape/fill are flatten peak/valley modes; pinch is zero-normal crease).
 */
export function sculptOpForTool(
  tool: SculptTool,
): "inflate" | "smooth" | "grab" | "flatten" | "crease" | "clay" | "twist" {
  switch (tool) {
    case "inflate":
    case "deflate":
      return "inflate";
    case "smooth":
      return "smooth";
    case "grab":
      return "grab";
    case "flatten":
    case "scrape":
    case "fill":
      return "flatten";
    case "crease":
    case "pinch":
      return "crease";
    case "clay":
    case "clayStrips":
      return "clay";
    case "twist":
      return "twist";
  }
}

/**
 * Each tool's starting strength (grab at 1 follows the pointer exactly).
 * Inflate's is the height of one dab over the brush radius (see `dabOperation`),
 * so a stroke looks the same at any model size.
 */
export const DEFAULT_STRENGTHS: Record<SculptTool, number> = {
  inflate: 0.1,
  deflate: 0.1,
  smooth: 0.5,
  grab: 1,
  flatten: 0.5,
  scrape: 0.5,
  fill: 0.5,
  crease: 0.15,
  pinch: 0.5,
  clay: 0.5,
  clayStrips: 0.5,
  twist: 0.5,
};

/** Laplacian passes per smooth dab (each melts the full weight toward the centroid). */
export const RELAX_PASSES = 2;

export interface SculptBrushExtras {
  methods?: SculptMethods;
  grabPoisson?: number;
  filter?: SculptFilterSettings;
  symmetry?: SculptSymmetrySettings;
}

/**
 * Arms (or steers) the sculpt brush for `tool` with a dab-sized strength.
 * The toolbox calls it live, so the radius/strength sliders stay adjustable
 * mid-stroke (the stroke reads its brush through a getter).
 */
export function sculptBrush(
  tool: SculptTool,
  mesh: MeshHandle,
  radius: number,
  strength: number,
  falloff: "linear" | "smooth",
  extras?: SculptBrushExtras,
): SculptBrush {
  return {
    mesh,
    tool,
    op: sculptOpForTool(tool),
    radius,
    strength: tool === "deflate" ? -Math.abs(strength) : Math.abs(strength),
    falloff,
    cycles: RELAX_PASSES,
    direction: [0, 0, 0],
    ...(extras?.methods !== undefined ? { methods: { ...extras.methods } } : {}),
    ...(extras?.grabPoisson !== undefined ? { grabPoisson: extras.grabPoisson } : {}),
    ...(extras?.filter !== undefined ? { filter: { ...extras.filter } } : {}),
    ...(extras?.symmetry !== undefined ? { symmetry: { ...extras.symmetry } } : {}),
  };
}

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

/**
 * Maps an armed `SculptBrush` (including algorithm, filter, symmetry, and optional
 * stroke tangent) to the exact `RepairOp` / `SculptOp` payload for one dab.
 */
export function dabOperation(
  brush: SculptBrush,
  center: readonly [number, number, number],
  share = 1,
  tangent?: readonly [number, number, number],
): RepairOp {
  const c: [number, number, number] = [center[0], center[1], center[2]];
  if (brush.tool === undefined) {
    const shared = {
      center: c,
      radius: brush.radius,
      falloff: brush.falloff,
      strength: (brush.op === "inflate" ? brush.strength * brush.radius : brush.strength) * share,
    };
    if (brush.op === "relax") {
      return { op: "relax", ...shared, cycles: brush.cycles };
    }
    if (brush.op === "grab") {
      return { op: "grab", ...shared, direction: [...brush.direction] as [number, number, number] };
    }
    return { op: "inflate", ...shared };
  }

  const methods = brush.methods ?? DEFAULT_SCULPT_METHODS;
  const filter = toSurfaceFilter(brush.filter);
  const symmetry = toSymmetry(brush.symmetry);
  const mods = {
    ...(filter !== undefined ? { filter } : {}),
    ...(symmetry !== undefined ? { symmetry } : {}),
  };

  switch (brush.tool) {
    case "inflate":
    case "deflate":
      return {
        op: "inflate",
        center: c,
        radius: brush.radius,
        falloff: brush.falloff,
        strength: brush.strength * brush.radius * share,
        method: methods.inflate,
        ...mods,
      };
    case "smooth":
      return {
        op: "smooth",
        center: c,
        radius: brush.radius,
        falloff: brush.falloff,
        strength: Math.abs(brush.strength) * share,
        cycles: brush.cycles,
        method: methods.smooth,
        ...mods,
      };
    case "grab":
      return {
        op: "grab",
        center: c,
        radius: brush.radius,
        falloff: brush.falloff,
        strength: brush.strength * share,
        direction: [brush.direction[0], brush.direction[1], brush.direction[2]],
        method: methods.grab,
        ...(methods.grab === "kelvinlet" ? { poisson: brush.grabPoisson ?? 0.4 } : {}),
        fromStroke: true,
        adaptiveReach: true,
        ...mods,
      };
    case "flatten":
    case "scrape":
    case "fill":
      return {
        op: "flatten",
        center: c,
        radius: brush.radius,
        falloff: brush.falloff,
        strength: Math.abs(brush.strength) * share,
        mode: brush.tool === "scrape" ? "peaks" : brush.tool === "fill" ? "valleys" : "both",
        ...mods,
      };
    case "crease":
      return {
        op: "crease",
        center: c,
        radius: brush.radius,
        falloff: brush.falloff,
        strength: -Math.abs(brush.strength) * brush.radius * share,
        pinch: Math.min(1, 0.5 * share),
        ...mods,
      };
    case "pinch":
      return {
        op: "crease",
        center: c,
        radius: brush.radius,
        falloff: brush.falloff,
        strength: 0,
        pinch: Math.min(1, Math.abs(brush.strength) * share),
        ...mods,
      };
    case "clay":
    case "clayStrips":
      return {
        op: "clay",
        center: c,
        radius: brush.radius,
        falloff: brush.falloff,
        strength: Math.abs(brush.strength) * share,
        profile: brush.tool === "clayStrips" ? "strips" : "round",
        ...(brush.tool === "clayStrips" && tangent !== undefined
          ? { tangent: [tangent[0], tangent[1], tangent[2]] as [number, number, number] }
          : {}),
        ...mods,
      };
    case "twist":
      return {
        op: "twist",
        center: c,
        radius: brush.radius,
        falloff: brush.falloff,
        strength: brush.strength * share,
        method: methods.twist,
        ...mods,
      };
  }
}

/**
 * The repair op one dab applies at `center` (local coordinates): the
 * displacement step of a painted stroke.
 */
export function dabOp(
  brush: SculptBrush,
  center: readonly [number, number, number],
  share = 1,
  tangent?: readonly [number, number, number],
): RepairOp {
  return dabOperation(brush, center, share, tangent);
}
