// What the Mesh Healer section does (#235): the selective heal categories
// and the repair ops they build ([data-repair-op="selectiveHeal"]), the
// before/after delta readout ([data-healer-delta]), the defect hotspots and
// extra counts read from the mesh's buffers, and click-to-focus on one
// hotspot.
import type { Analysis, MeshHandle, RepairOp, SelfIntersectionMode } from "fast-mesh-wasm";
import type { Editor } from "../../../editor-core";
import { formatHealerDelta, healerCountsOf, type HealerMeshViews } from "../../../shared/domain/healer-metrics";
import { worldPoint } from "../../../shared/domain/placement-math";
import {
  countHealerOverlays,
  type DefectHotspot,
  extractDefectHotspots,
  type HealerOverlayCounts,
  isHealerOverlayKind,
} from "./healer-defects";

export { formatHealerDelta, healerCountsOf, type HealerMeshViews };

export type SelectiveHealCategory =
  | "weld"
  | "removeDegenerate"
  | "orient"
  | "makeManifold"
  | "removeSmallComponents"
  | "fillHoles"
  | "cleanupSlivers"
  | "resolveSelfIntersections";

export const SELECTIVE_HEAL_CATEGORIES: readonly { key: SelectiveHealCategory; label: string }[] = [
  { key: "weld", label: "Weld coincident vertices" },
  { key: "removeDegenerate", label: "Degenerate & duplicate tris" },
  { key: "orient", label: "Orient normals & shells" },
  { key: "makeManifold", label: "Make manifold (edges/pinch)" },
  { key: "removeSmallComponents", label: "Prune small islands" },
  { key: "fillHoles", label: "Fill holes" },
  { key: "cleanupSlivers", label: "Clean sliver faces" },
  { key: "resolveSelfIntersections", label: "Resolve self-intersections" },
];

/** The categories checked to start with: every stage but self-intersection healing. */
export const DEFAULT_SELECTIVE_HEAL: Readonly<Record<SelectiveHealCategory, boolean>> = {
  weld: true,
  removeDegenerate: true,
  orient: true,
  makeManifold: true,
  removeSmallComponents: true,
  fillHoles: true,
  cleanupSlivers: true,
  resolveSelfIntersections: false,
};

export interface SelectiveHealSettings {
  weldTolerance: number;
  minTriangles: number;
  maxEdges: number;
  fair: boolean;
  anySize: number;
  selfIntersectionMode: SelfIntersectionMode;
  siVoxelSize: string;
}

export function buildSelectiveHealOps(
  enabled: Record<SelectiveHealCategory, boolean>,
  settings: SelectiveHealSettings,
): RepairOp[] {
  const ops: RepairOp[] = [];
  if (enabled.weld) {
    ops.push({ op: "weld", tolerance: settings.weldTolerance });
  }
  if (enabled.removeDegenerate) {
    ops.push({ op: "removeDegenerate" });
  }
  if (enabled.orient) {
    ops.push({ op: "orient" });
  }
  if (enabled.makeManifold) {
    ops.push({ op: "makeManifold" });
  }
  if (enabled.removeSmallComponents) {
    ops.push({ op: "removeSmallComponents", minTriangles: settings.minTriangles });
  }
  if (enabled.fillHoles) {
    ops.push({
      op: "fillHoles",
      maxEdges: settings.maxEdges > 0 ? settings.maxEdges : settings.anySize,
      fair: settings.fair,
    });
  }
  if (enabled.cleanupSlivers) {
    ops.push({ op: "cleanupSlivers", maxAspectRatio: 20 });
  }
  if (enabled.resolveSelfIntersections) {
    const mode = settings.selfIntersectionMode === "none" ? "deleteAndFill" : settings.selfIntersectionMode;
    ops.push({
      op: "resolveSelfIntersections",
      mode,
      fair: settings.fair,
      ...(settings.siVoxelSize !== "" && Number(settings.siVoxelSize) > 0
        ? { voxelSize: Number(settings.siVoxelSize) }
        : {}),
    });
  }
  return ops;
}

/**
 * The defect hotspots and the healer's extra counts for `mesh` under
 * `rawAnalysis`: none without an analysis, or when the mesh's buffers are
 * gone meanwhile.
 */
export function readHealerDefects(
  rawAnalysis: Analysis | null,
  scene: HealerMeshViews,
  mesh: MeshHandle,
): { hotspots: DefectHotspot[]; extraCounts: HealerOverlayCounts } {
  if (rawAnalysis === null) {
    return {
      hotspots: [] as DefectHotspot[],
      extraCounts: { selfIntersections: 0, inverted: 0, slivers: 0 } satisfies HealerOverlayCounts,
    };
  }
  try {
    const views = scene.views(mesh);
    const pos = views.positions();
    const idx = views.indices();
    return {
      hotspots: extractDefectHotspots(rawAnalysis, pos, idx),
      extraCounts: countHealerOverlays(rawAnalysis, pos, idx),
    };
  } catch {
    return {
      hotspots: [] as DefectHotspot[],
      extraCounts: { selfIntersections: 0, inverted: 0, slivers: 0 } satisfies HealerOverlayCounts,
    };
  }
}

/** How much of the picture's half a defect takes up, at most: some of the mesh around it shows too. */
const DEFECT_SHARE = 0.7;

/** Points the camera at `spot` where it is now, and shows the marks of its kind. */
export function focusDefectHotspot(
  { store, scene, view }: Pick<Editor, "store" | "scene" | "view">,
  mesh: MeshHandle,
  spot: DefectHotspot,
): void {
  if (isHealerOverlayKind(spot.kind)) {
    view.setHealerOverlay(spot.kind, true);
  } else {
    view.setRepairOverlay(spot.kind, true);
  }
  const m = store.scene.matrix4(mesh);
  const scale = Math.max(...[0, 4, 8].map((k) => Math.hypot(m[k], m[k + 1], m[k + 2])));
  scene.camera.focusBox({
    center: worldPoint(m, ...spot.center),
    radius: (Math.max(spot.radius, 0.05) * scale) / DEFECT_SHARE,
  });
}
