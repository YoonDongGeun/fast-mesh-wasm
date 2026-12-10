// Live-remesh limits/gating, Dyntopo options/ROI, and symmetric stroke-end remesh helpers.
import type { DyntopoMode, DyntopoOptions, MeshHandle, RepairOp, SceneLike } from "fast-mesh-wasm";
import { localCenter } from "../../../shared/ux/mesh-center";
import type { SculptSymmetrySettings } from "../../../shared/ux/settings";
import { type MethodOption, reflectCenters, toSymmetry } from "./sculpt-brush";
import type { SculptMask } from "./sculpt-mask";

export const DYNTOPO_MODE_OPTIONS: readonly MethodOption<DyntopoMode>[] = [
  { value: "brush-relative", label: "Brush Relative", description: "Target edge length scales with brush radius." },
  { value: "constant-detail", label: "Constant Detail", description: "Target fixed mesh-space edge length." },
  { value: "split-collapse", label: "Split & Collapse", description: "Refines long edges and collapses short ones." },
  { value: "split-only", label: "Subdivide Only", description: "Splits stretched edges without collapsing short ones." },
];

/** Builds engine {@link DyntopoOptions} from showcase mode/detail state (#212). */
export function buildDyntopoOptions(
  mode: DyntopoMode,
  detailRatio: number,
  meshRadius = 1,
): DyntopoOptions {
  const safeDetail = Number.isFinite(detailRatio) && detailRatio > 0 ? detailRatio : 0.25;
  const safeMeshRadius = Number.isFinite(meshRadius) && meshRadius > 0 ? meshRadius : 1;
  return {
    mode,
    detailSize: mode === "brush-relative" ? safeDetail : Math.max(1e-4, safeDetail * safeMeshRadius),
    equalizeValence: true,
    smoothTangent: true,
  };
}

/** Normalized inner-ring radius ratio `(0..1]` for the brush cursor detail indicator (#212). */
export function dyntopoCursorRatio(
  mode: DyntopoMode,
  detailRatio: number,
  meshRadius: number,
  brushRadius: number,
): number {
  const opts = buildDyntopoOptions(mode, detailRatio, meshRadius);
  if (mode === "brush-relative") {
    return opts.detailSize ?? 0.25;
  }
  return (opts.detailSize ?? 0.25) / Math.max(brushRadius, 1e-6);
}

/** Runs localized one-click Dyntopo subdivision/cleanup around the brush pick or the mesh's middle (#212), both local points. */
export function applyDyntopoRoi(params: {
  scene: Pick<SceneLike, "bounds"> & {
    applyDyntopo?: (
      mesh: MeshHandle,
      center: readonly [number, number, number],
      radius: number,
      options?: DyntopoOptions,
      pinned?: ArrayLike<number>,
    ) => unknown;
  };
  store?: {
    beginStep(): void;
    endStep(): void;
    cancelStep(): void;
  };
  target: { mesh: MeshHandle; radius: number };
  brushPick: { mesh: MeshHandle; point: readonly [number, number, number] | null } | null;
  mask: SculptMask | null;
  mode: DyntopoMode;
  detail: number;
  brushRadius: number;
}): Promise<void> {
  const { scene, store, target, brushPick, mask, mode, detail, brushRadius } = params;
  if (typeof scene.applyDyntopo !== "function") {
    return Promise.resolve();
  }
  const center =
    brushPick !== null && brushPick.mesh === target.mesh && brushPick.point !== null
      ? brushPick.point
      : localCenter(scene, target.mesh);
  const roiRadius = Math.max(brushRadius, target.radius * 0.5);
  const opts = buildDyntopoOptions(mode, detail, target.radius);
  const pinned = mask !== null && mask.mesh === target.mesh ? mask.vertices : [];
  store?.beginStep();
  return Promise.resolve(scene.applyDyntopo(target.mesh, center, roiRadius, opts, pinned)).then(
    () => {
      store?.endStep();
    },
    () => {
      store?.cancelStep();
    },
  );
}

/**
 * Past this many triangles the optional "even out" remesh stands down: it
 * runs over the whole mesh (measured ~2.6 s floor on 300 k, minutes for wide
 * regions), which would stall the worker and the dabs behind it. Dabs cost by
 * the brush region, and the stretch splits by the stretched edges: neither has
 * such a limit.
 */
export const REMESH_TRI_LIMIT = 100_000;

/** Whether `triangles` stands the optional stroke-end remesh down. */
export function remeshTooBig(triangles: number): boolean {
  return triangles > REMESH_TRI_LIMIT;
}

/**
 * Stretch splits while sculpting (#129, #175): the per-frame budget.
 *
 * At most one live pass per stroke region per `LIVE_REMESH_MIN_MS`, and only
 * once `LIVE_REMESH_MIN_DABS` dabs landed since the last pass, never two in
 * flight. A pass splits only the edges the stroke stretched past their limit
 * (`splitStretched`): what the stroke did not stretch keeps its vertices and
 * triangles, and the vertex ids a mask stores stay valid. Each stroke asks for
 * rest sizes before its first dab (`captureRestSizes`, `onlyIfMissing`), so
 * repeated strokes measure against the same shape instead of ratcheting, until
 * an edit outdates it and the engine drops the sizes.
 */
export const LIVE_REMESH_MIN_DABS = 4;
/** Minimum milliseconds between two live remesh passes of one stroke. */
export const LIVE_REMESH_MIN_MS = 150;
/** Most interior splits one pass makes; a later pass takes the rest, longest first. */
export const LIVE_MAX_SPLITS = 50_000;
/** Per-pass split cap above `REMESH_TRI_LIMIT`, avoiding 50k-split cascades on 1M meshes. */
export const LIVE_HUGE_MAX_SPLITS = 2_000;

/** Max splits per live pass for `triangles` (`LIVE_MAX_SPLITS` up to 100k, capped above). */
export function liveMaxSplits(triangles: number | null): number {
  return triangles !== null && remeshTooBig(triangles) ? LIVE_HUGE_MAX_SPLITS : LIVE_MAX_SPLITS;
}

/**
 * Whether a live remesh pass may fire: enough new dabs since the last pass,
 * enough time since it, and none still in flight.
 */
export function liveRemeshDue(dabsSinceLive: number, msSinceLive: number, running: boolean): boolean {
  return !running && dabsSinceLive >= LIVE_REMESH_MIN_DABS && msSinceLive >= LIVE_REMESH_MIN_MS;
}

/**
 * Undo semantics for sculpt remeshes (the #129 open question): SAME step.
 *
 * Both the live passes and the stroke-end evening-out land inside the
 * stroke's open undo step on the sync scene, so one Ctrl+Z takes the whole
 * gesture (dabs and density fixes) back. A separate remesh step would fight
 * the stroke: undoing the stroke would leave its splits behind, and undoing
 * the remesh first would strand the dabs on a density they never painted.
 * The live pass must therefore never open or close a step itself; it just
 * repairs while the stroke's step is open. (On the Worker there is no step
 * nesting — one step per batch of dabs — so the passes land as their own steps
 * there; that divergence is inherent to the Worker scene, not a choice.)
 */

export interface RegionSphere {
  center: [number, number, number];
  radius: number;
}

/**
 * Expands a stroke bounding sphere across active symmetry planes so live
 * `splitStretched` and stroke-end `remesh` cover each mirrored lobe locally.
 */
export function strokeRegionSpheres(
  bounds: { center: readonly [number, number, number]; radius: number },
  symmetry?: SculptSymmetrySettings,
): RegionSphere[] {
  return reflectCenters(bounds.center, toSymmetry(symmetry)).map((center) => ({
    center,
    radius: bounds.radius,
  }));
}

/**
 * Builds stroke-end `remesh` ops for every active symmetry lobe whose sphere
 * does not meet the mask (`meetsMask(sphere) === false`).
 */
export function symmetricRemeshOps(
  bounds: { center: readonly [number, number, number]; radius: number },
  symmetry: SculptSymmetrySettings | undefined,
  meetsMask: (sphere: RegionSphere) => boolean,
  maxRounds: number,
  targetLength?: number,
): Extract<RepairOp, { op: "remesh" }>[] {
  return strokeRegionSpheres(bounds, symmetry)
    .filter((sp) => !meetsMask(sp))
    .map((sp) => ({
      op: "remesh" as const,
      center: sp.center,
      radius: sp.radius,
      maxRounds,
      targetLength,
    }));
}
