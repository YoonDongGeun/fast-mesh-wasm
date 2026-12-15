// Pure state-transition helpers for the ToolState domain slice:
// active editor/tab/tool, sculpt & mask sessions, volume MPR, repair & healer overlays,
// inspect tools & surface fields, plane/segment cut, colorbar, toast, command palette,
// wave6, placement, align, object info, surface path, and build plate.
import type { MeshHandle } from "fast-mesh-wasm";
import { DEFAULT_BUILD_PLATE } from "../../shared/domain/build-plate";
import type { Vec3 } from "../../shared/domain/vec3";
import { DEFAULT_OBJECT_INFO } from "../../features/inspect/ux/object-info-state";
import { DEFAULT_SURFACE_PATH_TOOL } from "../../features/inspect/ux/surface-paths";
import { DEFAULT_ALIGN_TOOL } from "../../features/transform/ux/align-state";
import { DEFAULT_PLACEMENT_TOOL } from "../../features/transform/ux/placement-picks";
import type { SculptFilterSettings, ShowcaseSettings } from "../../shared/ux/settings";
import { DEFAULT_SEGMENT_CUT, type FocusTargetRequest, type Item, type ToolStateSlice } from "./types";
import { createDefaultWave6State, type Wave6State } from "./wave6-state";

export function createInitialToolStateSlice(initial: ShowcaseSettings): ToolStateSlice {
  return {
    activeEditor: "mesh",
    activeTab: "home",
    activeTool: null,
    brushPick: null,
    sculpt: null,
    sculptMask: null,
    sculptMaskShown: true,
    maskPaint: false,
    maskRadius: initial.maskRadius,
    sculptMaskNotice: null,
    sculptRemesh: initial.sculptEvenOut,
    sculptLiveRemesh: initial.sculptLiveRemesh,
    sculptDyntopo: initial.sculptDyntopo,
    sculptDyntopoMode: initial.sculptDyntopoMode,
    sculptDyntopoDetail: initial.sculptDyntopoDetail,
    sculptMethods: { ...initial.sculptMethods },
    sculptGrabPoisson: initial.sculptGrabPoisson,
    sculptFilter: { ...initial.sculptFilter },
    sculptSymmetry: { ...initial.sculptSymmetry },
    sculptPinToActive: false,
    volumeMpr: null,
    repairOverlays: { ...initial.repairOverlays },
    repairAnalysis: null,
    healerOverlays: { selfIntersections: true, inverted: true, slivers: true },
    healerFocusRequest: null,
    inspectTool: null,
    ruler: null,
    inspectQuery: null,
    inspectSection: null,
    clipBox: null,
    surfaceField: {
      mode: "none",
      mesh: null,
      target: null,
      map: "turbo",
      min: 0,
      max: 10,
      maxDistance: 20,
    },
    surfaceFieldValues: null,
    planeCutPreview: null,
    segmentCut: DEFAULT_SEGMENT_CUT,
    activeColorbar: null,
    toast: null,
    commandPaletteOpen: false,
    wave6: createDefaultWave6State(),
    placementTool: DEFAULT_PLACEMENT_TOOL,
    alignTool: DEFAULT_ALIGN_TOOL,
    objectInfo: DEFAULT_OBJECT_INFO,
    surfacePath: DEFAULT_SURFACE_PATH_TOOL,
    buildPlate: { ...DEFAULT_BUILD_PLATE, ...initial.buildPlate },
  };
}

/** Clears any tool-slice references pointing to a removed `item`. */
export function dropItemFromToolState(
  slice: Pick<
    ToolStateSlice,
    | "sculpt"
    | "sculptMask"
    | "maskPaint"
    | "sculptMaskNotice"
    | "repairAnalysis"
    | "inspectQuery"
    | "surfaceField"
    | "surfaceFieldValues"
    | "healerFocusRequest"
    | "wave6"
  >,
  item: Item,
): Pick<
  ToolStateSlice,
  | "sculpt"
  | "sculptMask"
  | "maskPaint"
  | "sculptMaskNotice"
  | "repairAnalysis"
  | "inspectQuery"
  | "surfaceField"
  | "surfaceFieldValues"
  | "healerFocusRequest"
  | "wave6"
> {
  const prevWave6 = slice.wave6;
  const hasSelected = item.id in prevWave6.select.selectedByMesh;
  const stampCleared = prevWave6.printPrep.placeParams.stampMeshId === item.id;
  let wave6 = prevWave6;
  if (hasSelected || stampCleared) {
    let select = prevWave6.select;
    if (hasSelected) {
      const { [item.id]: _dropped, ...rest } = prevWave6.select.selectedByMesh;
      select = { ...prevWave6.select, selectedByMesh: rest };
    }
    let printPrep = prevWave6.printPrep;
    if (stampCleared) {
      printPrep = {
        ...prevWave6.printPrep,
        placeParams: { ...prevWave6.printPrep.placeParams, stampMeshId: null },
      };
    }
    wave6 = { ...prevWave6, select, printPrep };
  }
  return {
    sculpt: slice.sculpt?.mesh === item.mesh ? null : slice.sculpt,
    sculptMask: slice.sculptMask?.mesh === item.mesh ? null : slice.sculptMask,
    maskPaint: slice.sculptMask?.mesh === item.mesh ? false : slice.maskPaint,
    sculptMaskNotice: slice.sculptMask?.mesh === item.mesh ? null : slice.sculptMaskNotice,
    repairAnalysis: slice.repairAnalysis?.mesh === item.mesh ? null : slice.repairAnalysis,
    inspectQuery: slice.inspectQuery?.mesh === item.mesh ? null : slice.inspectQuery,
    surfaceField:
      slice.surfaceField.mesh === item.mesh || slice.surfaceField.target === item.mesh
        ? {
            ...slice.surfaceField,
            mesh: slice.surfaceField.mesh === item.mesh ? null : slice.surfaceField.mesh,
            target: slice.surfaceField.target === item.mesh ? null : slice.surfaceField.target,
            mode: slice.surfaceField.mesh === item.mesh ? "none" : slice.surfaceField.mode,
          }
        : slice.surfaceField,
    surfaceFieldValues: slice.surfaceFieldValues?.mesh === item.mesh ? null : slice.surfaceFieldValues,
    healerFocusRequest: slice.healerFocusRequest?.mesh === item.mesh ? null : slice.healerFocusRequest,
    wave6,
  };
}

export function clampSculptDyntopoDetail(detail: number): number | null {
  if (!Number.isFinite(detail)) {
    return null;
  }
  return Math.min(2, Math.max(0.01, detail));
}

export function clampSculptGrabPoisson(poisson: number): number | null {
  if (!Number.isFinite(poisson)) {
    return null;
  }
  return Math.min(0.5, Math.max(0, poisson));
}

export function mergeSculptFilter(
  cur: SculptFilterSettings,
  patch: Partial<SculptFilterSettings>,
): SculptFilterSettings {
  const kind =
    patch.kind === "none" ||
    patch.kind === "peaksOnly" ||
    patch.kind === "valleysOnly" ||
    patch.kind === "normalAngle"
      ? patch.kind
      : cur.kind;
  const threshold =
    patch.threshold !== undefined && Number.isFinite(patch.threshold)
      ? Math.min(1, Math.max(0, patch.threshold))
      : cur.threshold;
  const contrast =
    patch.contrast !== undefined && Number.isFinite(patch.contrast)
      ? Math.min(1, Math.max(0, patch.contrast))
      : cur.contrast;
  const maxAngleDeg =
    patch.maxAngleDeg !== undefined && Number.isFinite(patch.maxAngleDeg) && patch.maxAngleDeg > 0
      ? Math.min(180, patch.maxAngleDeg)
      : cur.maxAngleDeg;
  return { kind, threshold, contrast, maxAngleDeg };
}

export function nextFocusDefectRequest(
  prev: FocusTargetRequest | null,
  mesh: MeshHandle,
  center: Vec3,
  radius: number,
): FocusTargetRequest {
  return {
    mesh,
    center: [center[0], center[1], center[2]],
    radius: Math.max(1e-3, radius),
    n: (prev?.n ?? 0) + 1,
  };
}

export function disarmWave6ToolsInState(w: Wave6State): Wave6State | null {
  if (w.select.activeTool === null && w.deform.activeTool === null && w.printPrep.activeTool === null) {
    return null;
  }
  return {
    ...w,
    select: w.select.activeTool === null ? w.select : { ...w.select, activeTool: null },
    deform: w.deform.activeTool === null ? w.deform : { ...w.deform, activeTool: null },
    printPrep: w.printPrep.activeTool === null ? w.printPrep : { ...w.printPrep, activeTool: null },
  };
}
