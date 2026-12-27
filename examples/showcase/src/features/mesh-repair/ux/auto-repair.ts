// Auto repair: the presets, what each asks the engine for, and what is said of
// one that ran.
import type {
  AutoRepairPreset,
  AutoRepairReport,
  AutoRepairRequest,
  RepairOp,
  RepairReport,
  SelfIntersectionMode,
} from "fast-mesh-wasm";
import { type AnalysisSummary, describeReport, plural } from "../../../shared/domain/repair-metrics";
import type { LengthUnit } from "../../../shared/ux/units";
import type { BeforeAndAfter } from "./before-and-after";
import { type RepairOptions, voxelSizeField } from "./repair-options";

export const AUTO_REPAIR_PRESET_LABELS: Record<AutoRepairPreset, string> = {
  general: "General",
  scan3d: "3D Scan",
  print3d: "3D Print",
  cadImport: "CAD Import",
};

export const SELF_INTERSECTION_MODE_LABELS: Record<SelfIntersectionMode, string> = {
  none: "None",
  deleteAndFill: "Delete & Fill",
  cutAndStitch: "Cut & Stitch",
  voxelHeal: "Voxel Heal",
};

type StageSettings = Pick<RepairOptions, "weldTolerance" | "minTriangles" | "maxEdges" | "fair">;
type AutoRepairSettings = StageSettings & Pick<RepairOptions, "preset" | "siOverride" | "siVoxelSize">;

/** Whether it goes through the default stages, with nothing asked for besides. */
const isDefault = ({ preset, siOverride }: Pick<RepairOptions, "preset" | "siOverride">): boolean =>
  preset === "general" && siOverride === "auto";

/** The request for the default stages. */
export function buildAutoRepairRequest(settings: StageSettings): AutoRepairRequest {
  return {
    kind: "auto",
    weldTolerance: settings.weldTolerance,
    minTriangles: settings.minTriangles,
    maxEdges: settings.maxEdges > 0 ? settings.maxEdges : Number.POSITIVE_INFINITY,
    fair: settings.fair,
  };
}

export interface PresetRepairSettings {
  preset: AutoRepairPreset;
  selfIntersectionMode?: SelfIntersectionMode;
  weldTolerance: number;
  minTriangles: number;
  /** Maximum hole edges (`0` means unbounded for fill presets, or keep boundary openings for `cadImport`). */
  maxEdges: number;
  fair: boolean;
  voxelSize?: number;
}

export function buildPresetAutoRepairRequest(settings: PresetRepairSettings): AutoRepairRequest {
  const req: AutoRepairRequest = {
    kind: "auto",
    preset: settings.preset,
    weldTolerance: settings.weldTolerance,
    minTriangles: settings.minTriangles,
    fair: settings.fair,
  };
  if (settings.preset === "cadImport") {
    if (settings.maxEdges > 0) {
      req.maxEdges = settings.maxEdges;
    }
  } else {
    req.maxEdges = settings.maxEdges > 0 ? settings.maxEdges : Number.POSITIVE_INFINITY;
  }
  if (settings.selfIntersectionMode !== undefined) {
    req.selfIntersectionMode = settings.selfIntersectionMode;
  }
  if (settings.voxelSize !== undefined) {
    req.voxelSize = settings.voxelSize;
  }
  return req;
}

/** What the settings ask the engine for: one undo step, and all of it or nothing. */
export function autoRepairRequest(settings: AutoRepairSettings): AutoRepairRequest {
  const { preset, siOverride, siVoxelSize, weldTolerance, minTriangles, maxEdges, fair } = settings;
  return isDefault(settings)
    ? buildAutoRepairRequest(settings)
    : buildPresetAutoRepairRequest({
        preset,
        selfIntersectionMode: siOverride === "auto" ? undefined : siOverride,
        weldTolerance,
        minTriangles,
        maxEdges,
        fair,
        ...voxelSizeField(siVoxelSize),
      });
}

/** Whether the settings may heal self-intersections, so that the report is to say whether there are any. */
export function healsIntersections({ preset, siOverride }: Pick<RepairOptions, "preset" | "siOverride">): boolean {
  return preset === "print3d" || siOverride !== "auto";
}

/** The note under Auto repair: the default pipeline's order, or what the chosen preset tailors. */
export function autoRepairNote(preset: AutoRepairPreset, siOverride: SelfIntersectionMode | "auto"): string {
  return isDefault({ preset, siOverride })
    ? "Order: weld → remove degenerate → orient → remove small components → fill holes. Uses the tolerance, “below”, “max edges” and “fair” settings above; one grouped undo step (Ctrl+Z). Reports one line per stage with before → after counts."
    : `Preset ${AUTO_REPAIR_PRESET_LABELS[preset]}: tailors healing stages and tolerances (${preset === "print3d" ? "watertight solid with self-intersection healing + volumetric fallback" : preset === "scan3d" ? "non-manifold healing, outlier pruning, slivers & smooth hole filling" : preset === "cadImport" ? "duplicate & non-manifold cleanup keeping sharp CAD boundaries open" : "standard 5-stage cleanup"}) in one undo step (Ctrl+Z).`;
}

function beforeAfterCount(n: readonly [number, number], word: string, words = `${word}s`): string {
  return `${plural(n[0], word, words)} → ${n[1] === 0 ? "none" : plural(n[1], word, words)}`;
}

export function describeAutoRepairSummary(before: AnalysisSummary, after: AnalysisSummary): string {
  const degenerate: [number, number] = [before.degenerate + before.duplicate, after.degenerate + after.duplicate];
  return [
    beforeAfterCount([before.holes.length, after.holes.length], "hole"),
    beforeAfterCount([before.components.length, after.components.length], "component"),
    beforeAfterCount(degenerate, "degenerate triangle"),
    beforeAfterCount([before.orientationConflicts, after.orientationConflicts], "orientation conflict"),
  ].join(", ");
}

/** A line for each stage that the engine went through. */
function stageLines(report: AutoRepairReport, unit?: LengthUnit): string[] {
  return Object.entries(report)
    .filter(([, r]) => r !== undefined)
    .map(([op, r]) => describeReport(op as RepairOp["op"], r as RepairReport, unit));
}

export function formatPresetAutoRepairReport(
  preset: AutoRepairPreset,
  report: AutoRepairReport,
  before: AnalysisSummary,
  after: AnalysisSummary,
  beforeSi?: boolean | null,
  afterSi?: boolean | null,
  unit?: LengthUnit,
): { stageLines: string[]; summaryLine: string; line: string } {
  const lines = stageLines(report, unit);
  const parts = [
    beforeAfterCount([before.holes.length, after.holes.length], "hole"),
    beforeAfterCount([before.nonManifoldEdges, after.nonManifoldEdges], "non-manifold edge"),
    beforeAfterCount([before.pinchVertices, after.pinchVertices], "pinch vertex", "pinch vertices"),
    beforeAfterCount([before.components.length, after.components.length], "component"),
  ];
  if (beforeSi !== null && beforeSi !== undefined && afterSi !== null && afterSi !== undefined) {
    parts.push(`self-intersections ${beforeSi ? "yes" : "none"} → ${afterSi ? "yes" : "none"}`);
  }
  const summaryLine = parts.join(", ");
  const label = AUTO_REPAIR_PRESET_LABELS[preset];
  const line = `Auto repair (${label}, one undo step): ${summaryLine}. ${lines.join("; ")}`;
  return { stageLines: lines, summaryLine, line };
}

/** What is said of an Auto repair with these settings. */
export function describeAutoRepair(
  settings: Pick<RepairOptions, "preset" | "siOverride">,
  { report, before, after }: BeforeAndAfter<AutoRepairReport>,
  unit: LengthUnit,
): string {
  if (isDefault(settings)) {
    const summary = describeAutoRepairSummary(before.summary, after.summary);
    return `Auto repair (one undo step): ${summary}. ${stageLines(report, unit).join("; ")}`;
  }
  return formatPresetAutoRepairReport(
    settings.preset,
    report,
    before.summary,
    after.summary,
    before.selfIntersects,
    after.selfIntersects,
    unit,
  ).line;
}
