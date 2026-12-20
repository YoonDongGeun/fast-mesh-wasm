// Headless external store for ephemeral interactive tool session states:
// sculpt & mask sessions, volume MPR, repair/healer overlays, inspect tool,
// plane/segment cut, colorbar, wave6, and sidecar interaction claims.
// Temporary Tasks 3-9 mirror fields (`collision`, `group`, `surfaceField`,
// `surfaceFieldValues`) stay synchronized with `EditorDocument` via `AppState`.
// Zero React, DOM, or Three.js imports.
import type { DyntopoMode, MeshHandle } from "fast-mesh-wasm";
import type { InteractionKind } from "../../shared/domain/interaction-kind";
import type { SculptBrush, SculptMask } from "../../shared/domain/sculpt-types";
import type { Vec3 } from "../../shared/domain/vec3";
import {
  defaultSettings,
  type SculptFilterSettings,
  type SculptMethods,
  type SculptSymmetrySettings,
  type ShowcaseSettings,
} from "../../shared/ux/settings";
import { ExternalStore } from "./external-store";
import {
  type ActiveColorbarLegend,
  type BrushPick,
  type CollisionMode,
  type CollisionPair,
  createDefaultWave6State,
  DEFAULT_SEGMENT_CUT,
  type FocusTargetRequest,
  type GroupSetup,
  type HealerOverlayKind,
  type InspectQuery,
  type InspectSection,
  type InspectTool,
  type Item,
  type PlaneCutPreview,
  type RepairAnalysis,
  type RepairOverlayKind,
  type SegmentCutState,
  type SurfaceFieldOverlayData,
  type SurfaceFieldState,
  type VolumeMpr,
  type Wave6State,
} from "./types";

export interface EditorToolsSnapshot {
  readonly collision: CollisionPair;
  readonly collisionMode: CollisionMode;
  readonly group: GroupSetup;
  readonly brushPick: BrushPick | null;
  readonly sculpt: SculptBrush | null;
  readonly sculptMask: SculptMask | null;
  readonly sculptMaskShown: boolean;
  readonly maskPaint: boolean;
  readonly maskRadius: number;
  readonly sculptMaskNotice: string | null;
  readonly sculptRemesh: boolean;
  readonly sculptLiveRemesh: boolean;
  readonly sculptDyntopo: boolean;
  readonly sculptDyntopoMode: DyntopoMode;
  readonly sculptDyntopoDetail: number;
  readonly sculptMethods: SculptMethods;
  readonly sculptGrabPoisson: number;
  readonly sculptFilter: SculptFilterSettings;
  readonly sculptSymmetry: SculptSymmetrySettings;
  readonly sculptPinToActive: boolean;
  readonly volumeMpr: VolumeMpr | null;
  readonly repairOverlays: Record<RepairOverlayKind, boolean>;
  readonly repairAnalysis: RepairAnalysis | null;
  readonly healerOverlays: Record<HealerOverlayKind, boolean>;
  readonly healerFocusRequest: FocusTargetRequest | null;
  readonly inspectTool: InspectTool | null;
  readonly ruler: { a: Vec3; b: Vec3 | null } | null;
  readonly inspectQuery: InspectQuery | null;
  readonly inspectSection: InspectSection | null;
  readonly clipBox: { min: Vec3; max: Vec3 } | null;
  readonly surfaceField: SurfaceFieldState;
  readonly surfaceFieldValues: SurfaceFieldOverlayData | null;
  readonly planeCutPreview: PlaneCutPreview | null;
  readonly segmentCut: SegmentCutState;
  readonly activeColorbar: ActiveColorbarLegend | null;
  readonly wave6: Wave6State;
  readonly interactionClaims: Readonly<Partial<Record<InteractionKind, () => void>>>;
}

/** Clears tool-slice references pointing to a removed `item`. */
export function dropItemFromToolState(
  slice: Pick<
    EditorToolsSnapshot,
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
  options?: { skipDocumentFields?: boolean },
): Partial<EditorToolsSnapshot> {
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
  const base: Partial<EditorToolsSnapshot> = {
    sculpt: slice.sculpt?.mesh === item.mesh ? null : slice.sculpt,
    sculptMask: slice.sculptMask?.mesh === item.mesh ? null : slice.sculptMask,
    maskPaint: slice.sculptMask?.mesh === item.mesh ? false : slice.maskPaint,
    sculptMaskNotice: slice.sculptMask?.mesh === item.mesh ? null : slice.sculptMaskNotice,
    repairAnalysis: slice.repairAnalysis?.mesh === item.mesh ? null : slice.repairAnalysis,
    inspectQuery: slice.inspectQuery?.mesh === item.mesh ? null : slice.inspectQuery,
    healerFocusRequest: slice.healerFocusRequest?.mesh === item.mesh ? null : slice.healerFocusRequest,
    wave6,
  };
  if (options?.skipDocumentFields === true) {
    return base;
  }
  return {
    ...base,
    surfaceField:
      slice.surfaceField.mesh === item.mesh || slice.surfaceField.target === item.mesh
        ? {
            ...slice.surfaceField,
            mesh: slice.surfaceField.mesh === item.mesh ? null : slice.surfaceField.mesh,
            target: slice.surfaceField.target === item.mesh ? null : slice.surfaceField.target,
            mode:
              slice.surfaceField.mesh === item.mesh ||
              (slice.surfaceField.mode === "distance" && slice.surfaceField.target === item.mesh)
                ? "none"
                : slice.surfaceField.mode,
          }
        : slice.surfaceField,
    surfaceFieldValues:
      slice.surfaceFieldValues?.mesh === item.mesh ||
      (slice.surfaceField.mode === "distance" && slice.surfaceField.target === item.mesh)
        ? null
        : slice.surfaceFieldValues,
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

export function createInitialEditorTools(initial: ShowcaseSettings = defaultSettings()): EditorToolsSnapshot {
  return {
    collision: { a: null, b: null },
    collisionMode: initial.collisionMode,
    group: { members: [], pairs: "all" },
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
    wave6: createDefaultWave6State(),
    interactionClaims: {},
  };
}

export class EditorTools extends ExternalStore<EditorToolsSnapshot> {
  constructor(initial: ShowcaseSettings = defaultSettings()) {
    super(createInitialEditorTools(initial));
  }

  /** Coordinator hook for applying batched tool patches (e.g. tool teardown or mirror sync). */
  applyPatch(update: Partial<EditorToolsSnapshot>): void {
    this.patch(update);
  }

  /** Clears tool references pointing to a removed `item`. */
  dropItem(item: Item, options?: { skipDocumentFields?: boolean }): void {
    this.patch(dropItemFromToolState(this.getSnapshot(), item, options));
  }

  /** Restores tool-scoped display settings to `settings`. */
  applyDisplaySettings(settings: ShowcaseSettings): void {
    this.patch({
      repairOverlays: { ...settings.repairOverlays },
      collisionMode: settings.collisionMode,
      sculptRemesh: settings.sculptEvenOut,
      sculptLiveRemesh: settings.sculptLiveRemesh,
      sculptDyntopo: settings.sculptDyntopo,
      sculptDyntopoMode: settings.sculptDyntopoMode,
      sculptDyntopoDetail: settings.sculptDyntopoDetail,
      maskRadius: settings.maskRadius,
      sculptMethods: { ...settings.sculptMethods },
      sculptGrabPoisson: settings.sculptGrabPoisson,
      sculptFilter: { ...settings.sculptFilter },
      sculptSymmetry: { ...settings.sculptSymmetry },
      healerOverlays: { selfIntersections: true, inverted: true, slivers: true },
      sculptPinToActive: false,
    });
  }

  /** Switches the collision panel between the pair and the contact group. */
  setCollisionMode(mode: CollisionMode): void {
    this.patch({ collisionMode: mode });
  }

  /** Arms, lands or clears (`null`) the brush-center pick. */
  setBrushPick(pick: BrushPick | null): void {
    this.patch({ brushPick: pick });
  }

  /** Arms the sculpt brush, updates it while armed, or disarms it (`null`). */
  setSculpt(sculpt: SculptBrush | null): void {
    this.patch({ sculpt });
  }

  /** Stores the painted mask (`null` clears it by hand, and clears its notice). */
  setSculptMask(mask: SculptMask | null): void {
    this.patch(mask === null ? { sculptMask: null, sculptMaskNotice: null } : { sculptMask: mask });
  }

  /** Shows (`true`) or hides the mask's tint; the mask itself stays. */
  setSculptMaskShown(on: boolean): void {
    this.patch({ sculptMaskShown: on });
  }

  /** Arms (`true`) or disarms the mask paint. */
  setMaskPaint(on: boolean): void {
    this.patch({ maskPaint: on });
  }

  /** Sets the mask paint radius, in mesh units. */
  setMaskRadius(radius: number): void {
    this.patch({ maskRadius: radius });
  }

  /** Reports a mask cleared against its will. */
  setSculptMaskNotice(notice: string | null): void {
    this.patch({ sculptMaskNotice: notice });
  }

  /** Whether a stroke's end remeshes its region. */
  setSculptRemesh(on: boolean): void {
    this.patch({ sculptRemesh: on });
  }

  /** Whether a stroke is remeshed live while it paints. */
  setSculptLiveRemesh(on: boolean): void {
    this.patch({ sculptLiveRemesh: on });
  }

  /** Enables or disables Dynamic Topology during sculpt strokes (#212). */
  setSculptDyntopo(on: boolean): void {
    this.patch({ sculptDyntopo: on });
  }

  /** Sets the Dynamic Topology split/collapse mode (#212). */
  setSculptDyntopoMode(mode: DyntopoMode): void {
    this.patch({ sculptDyntopoMode: mode });
  }

  /** Sets the Dynamic Topology detail ratio clamped to `[0.01, 2]` (#212). */
  setSculptDyntopoDetail(detail: number): void {
    const clamped = clampSculptDyntopoDetail(detail);
    if (clamped !== null) {
      this.patch({ sculptDyntopoDetail: clamped });
    }
  }

  /** Updates per-brush sculpt algorithm selections. */
  setSculptMethods(patch: Partial<SculptMethods>): void {
    this.patch({ sculptMethods: { ...this.getSnapshot().sculptMethods, ...patch } });
  }

  /** Updates the Kelvinlet grab Poisson ratio in `[0, 0.5]`. */
  setSculptGrabPoisson(poisson: number): void {
    const clamped = clampSculptGrabPoisson(poisson);
    if (clamped !== null) {
      this.patch({ sculptGrabPoisson: clamped });
    }
  }

  /** Updates composable surface filter settings clamped to `settings.ts` bounds. */
  setSculptFilter(patch: Partial<SculptFilterSettings>): void {
    this.patch({ sculptFilter: mergeSculptFilter(this.getSnapshot().sculptFilter, patch) });
  }

  /** Updates mirror symmetry axis toggles. */
  setSculptSymmetry(patch: Partial<SculptSymmetrySettings>): void {
    this.patch({ sculptSymmetry: { ...this.getSnapshot().sculptSymmetry, ...patch } });
  }

  /** Sets whether sculpt/mask hover restricts to `selection` (#229). */
  setSculptPinToActive(sculptPinToActive: boolean): void {
    this.patch({ sculptPinToActive });
  }

  /** Sets or clears (`null`) the linked MPR state. */
  setVolumeMpr(mpr: VolumeMpr | null): void {
    this.patch({ volumeMpr: mpr });
  }

  /** Updates or clears the live 3D Plane Cut preview plane. */
  setPlaneCutPreview(planeCutPreview: PlaneCutPreview | null): void {
    this.patch({ planeCutPreview });
  }

  /** Partially updates the 2-Point Segment & Cut tool state (#294). */
  patchSegmentCut(patch: Partial<SegmentCutState>): void {
    this.patch({ segmentCut: { ...this.getSnapshot().segmentCut, ...patch } });
  }

  /** Resets the 2-Point Segment & Cut tool state cleanly. */
  resetSegmentCut(): void {
    this.patch({ segmentCut: DEFAULT_SEGMENT_CUT });
  }

  /** Updates or clears the active Inspect Color Map colorbar legend (#299). */
  setActiveColorbar(activeColorbar: ActiveColorbarLegend | null): void {
    this.patch({ activeColorbar });
  }

  /** Toggles an extended Mesh Healer defect overlay (#235). */
  setHealerOverlay(kind: HealerOverlayKind, on: boolean): void {
    if (this.getSnapshot().healerOverlays[kind] === on) {
      return;
    }
    this.patch({ healerOverlays: { ...this.getSnapshot().healerOverlays, [kind]: on } });
  }

  /** Frames the camera onto a defect cluster or world sphere on `mesh` (#235). */
  focusDefect(mesh: MeshHandle, center: Vec3, radius: number): void {
    this.patch({
      healerFocusRequest: nextFocusDefectRequest(this.getSnapshot().healerFocusRequest, mesh, center, radius),
    });
  }

  /** Registers or clears a sidecar tool's viewport interaction claim and Escape callback. */
  setInteractionClaim(kind: InteractionKind, dismiss: (() => void) | null): void {
    const prev = this.getSnapshot().interactionClaims;
    if (dismiss === null) {
      if (!(kind in prev)) {
        return;
      }
      const next = { ...prev };
      delete next[kind];
      this.patch({ interactionClaims: next });
      return;
    }
    if (prev[kind] === dismiss) {
      return;
    }
    this.patch({ interactionClaims: { ...prev, [kind]: dismiss } });
  }

  /** Draws (`on`) or hides a repair-issue kind in 3D. */
  setRepairOverlay(kind: RepairOverlayKind, on: boolean): void {
    if (this.getSnapshot().repairOverlays[kind] === on) {
      return;
    }
    this.patch({ repairOverlays: { ...this.getSnapshot().repairOverlays, [kind]: on } });
  }

  /** Shares the repair panel's latest analysis with the 3D overlay (`null` clears it). */
  setRepairAnalysis(analysis: RepairAnalysis | null): void {
    this.patch({ repairAnalysis: analysis });
  }

  /** Arms the inspection tool (`null` disarms it, keeping its results). */
  setInspectTool(tool: InspectTool | null): void {
    this.patch({ inspectTool: tool });
  }

  /** Sets the ruler's endpoints in world coordinates (`null` clears it). */
  setRuler(ruler: { a: Vec3; b: Vec3 | null } | null): void {
    this.patch({ ruler });
  }

  /** Records a click-to-query hit (`null` clears it). */
  setInspectQuery(query: InspectQuery | null): void {
    this.patch({ inspectQuery: query });
  }

  /** Shares the inspect section plane with the 3D gizmo (`null` clears it). */
  setInspectSection(section: InspectSection | null): void {
    this.patch({ inspectSection: section });
  }

  /** Sets the axis-aligned clip box in world coordinates (`null` clears it). */
  setClipBox(box: { min: Vec3; max: Vec3 } | null): void {
    this.patch({ clipBox: box });
  }

  /** Updates the Inspect surface field analysis controls (#195). */
  setSurfaceField(patch: Partial<SurfaceFieldState>): void {
    this.patch({ surfaceField: { ...this.getSnapshot().surfaceField, ...patch } });
  }

  /** Sets or clears client-evaluated surface field overlay values (#195). */
  setSurfaceFieldValues(values: SurfaceFieldOverlayData | null): void {
    this.patch({ surfaceFieldValues: values });
  }

  /** Updates the Wave 6 state slice cleanly via partial object or updater callback. */
  updateWave6(patch: Partial<Wave6State> | ((prev: Wave6State) => Wave6State)): void {
    const prev = this.getSnapshot().wave6;
    const next = typeof patch === "function" ? patch(prev) : { ...prev, ...patch };
    this.patch({ wave6: next });
  }

  /** Disarms any active Wave 6 viewport interaction tool while preserving results. */
  disarmWave6Tools(): void {
    const next = disarmWave6ToolsInState(this.getSnapshot().wave6);
    if (next !== null) {
      this.patch({ wave6: next });
    }
  }
}
