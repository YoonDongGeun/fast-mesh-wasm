// Unified pointer/interaction ownership tests (#307):
// verifies priority detection, per-kind and multi-flag capabilities,
// Escape dismissal cascade, gizmo-mode disarming, workspace auto-switch
// routing, and declarative tool-lifecycle teardown via `setActiveTool`.
import type { MeshHandle } from "fast-mesh-wasm";
import { describe, expect, it } from "vitest";
import { AppState } from "../src/app/state/app-state";
import {
  applyWorkspaceTarget,
  disarmForGizmoMode,
  dismissActiveInteraction,
  getActiveInteraction,
  getActiveInteractions,
  getInteractionCapabilities,
  getInteractionCapabilitiesFromMask,
  getInteractionMask,
  getInteractionWorkspaceTarget,
  INTERACTION_DESCRIPTORS,
  type InteractionCapabilities,
  type InteractionKind,
} from "../src/app/ux/interaction-controller";
import { getToolClosePatch, TOOL_TEARDOWN_REGISTRY } from "../src/editor-core/tool-manager";
import type { SculptBrush } from "../src/features/sculpt/ux/sculpt";

const MESH_A = 1 as unknown as MeshHandle;
const MESH_B = 2 as unknown as MeshHandle;

const SAMPLE_BRUSH: SculptBrush = {
  mesh: MESH_A,
  tool: "inflate",
  op: "inflate",
  radius: 1,
  strength: 0.5,
  falloff: "smooth",
  cycles: 1,
  direction: [0, 0, 0],
};

function armKind(app: AppState, kind: InteractionKind): void {
  switch (kind) {
    case "sculpt":
      app.setSculpt(SAMPLE_BRUSH);
      break;
    case "maskPaint":
      app.setMaskPaint(true);
      break;
    case "wave6Select":
      app.updateWave6((w) => ({ ...w, select: { ...w.select, activeTool: "lasso" } }));
      break;
    case "wave6Deform":
      app.updateWave6((w) => ({ ...w, deform: { ...w.deform, activeTool: "ffdCage" } }));
      break;
    case "wave6PrintPrep":
      app.updateWave6((w) => ({ ...w, printPrep: { ...w.printPrep, activeTool: "drainHole" } }));
      break;
    case "brushPick":
      app.setBrushPick({ mesh: MESH_A, point: null });
      break;
    case "placementPick":
      app.setPlacementTool({
        pick: { kind: "layFlat", mesh: MESH_A, points: [], normal: null, up: "y", target: "+z" },
      });
      break;
    case "alignLandmarkPick":
      app.setAlignTool({
        landmarks: {
          moving: MESH_A,
          fixed: MESH_B,
          movingPoints: [[1, 2, 3]],
          fixedPoints: [[4, 5, 6]],
          picking: true,
        },
      });
      break;
    case "surfacePathPick":
      app.setSurfacePath({ armed: "path" });
      break;
    case "segmentCut":
      app.patchSegmentCut({ armed: true, mode: "line", linePoints: [[0, 0, 0]] });
      break;
    case "inspect":
      app.setInspectTool("ruler");
      break;
  }
}

const ALL_KINDS_IN_PRIORITY_ORDER: readonly InteractionKind[] = [
  "sculpt",
  "maskPaint",
  "wave6Select",
  "wave6Deform",
  "wave6PrintPrep",
  "brushPick",
  "placementPick",
  "alignLandmarkPick",
  "surfacePathPick",
  "segmentCut",
  "inspect",
];

describe("InteractionController (#307)", () => {
  it("reports idle state when no interaction is armed", () => {
    const app = new AppState();
    const snap = app.getSnapshot();
    expect(getActiveInteraction(snap)).toBeNull();
    expect(getActiveInteractions(snap)).toEqual([]);
    expect(getInteractionMask(snap)).toBe(0);
    expect(getInteractionCapabilities(snap)).toEqual({
      active: null,
      ownsPointer: false,
      suppressesGizmo: false,
      suppressesMeshClick: false,
      showsPickCursor: false,
      preservesSelectionOnClick: false,
    });
    expect(dismissActiveInteraction(app)).toBe(false);
  });

  it("declares all 11 interaction kinds in exact priority order", () => {
    expect(INTERACTION_DESCRIPTORS.map((d) => d.kind)).toEqual(ALL_KINDS_IN_PRIORITY_ORDER);
  });

  it("detects each InteractionKind individually and reports its exact capabilities", () => {
    const expected: Record<InteractionKind, InteractionCapabilities> = {
      sculpt: {
        active: "sculpt",
        ownsPointer: true,
        suppressesGizmo: true,
        suppressesMeshClick: true,
        showsPickCursor: true,
        preservesSelectionOnClick: false,
      },
      maskPaint: {
        active: "maskPaint",
        ownsPointer: true,
        suppressesGizmo: true,
        suppressesMeshClick: true,
        showsPickCursor: false,
        preservesSelectionOnClick: false,
      },
      wave6Select: {
        active: "wave6Select",
        ownsPointer: true,
        suppressesGizmo: true,
        suppressesMeshClick: true,
        showsPickCursor: true,
        preservesSelectionOnClick: false,
      },
      wave6Deform: {
        active: "wave6Deform",
        ownsPointer: true,
        suppressesGizmo: true,
        suppressesMeshClick: true,
        showsPickCursor: false,
        preservesSelectionOnClick: false,
      },
      wave6PrintPrep: {
        active: "wave6PrintPrep",
        ownsPointer: true,
        suppressesGizmo: true,
        suppressesMeshClick: true,
        showsPickCursor: true,
        preservesSelectionOnClick: false,
      },
      brushPick: {
        active: "brushPick",
        ownsPointer: true,
        suppressesGizmo: false,
        suppressesMeshClick: false,
        showsPickCursor: true,
        preservesSelectionOnClick: false,
      },
      placementPick: {
        active: "placementPick",
        ownsPointer: true,
        suppressesGizmo: true,
        suppressesMeshClick: true,
        showsPickCursor: true,
        preservesSelectionOnClick: false,
      },
      alignLandmarkPick: {
        active: "alignLandmarkPick",
        ownsPointer: true,
        suppressesGizmo: true,
        suppressesMeshClick: true,
        showsPickCursor: true,
        preservesSelectionOnClick: false,
      },
      surfacePathPick: {
        active: "surfacePathPick",
        ownsPointer: true,
        suppressesGizmo: true,
        suppressesMeshClick: true,
        showsPickCursor: true,
        preservesSelectionOnClick: false,
      },
      segmentCut: {
        active: "segmentCut",
        ownsPointer: true,
        suppressesGizmo: true,
        suppressesMeshClick: true,
        showsPickCursor: true,
        preservesSelectionOnClick: false,
      },
      inspect: {
        active: "inspect",
        ownsPointer: false,
        suppressesGizmo: false,
        suppressesMeshClick: false,
        showsPickCursor: false,
        preservesSelectionOnClick: true,
      },
    };

    for (const kind of ALL_KINDS_IN_PRIORITY_ORDER) {
      const app = new AppState();
      armKind(app, kind);
      const snap = app.getSnapshot();
      expect(getActiveInteraction(snap)).toBe(kind);
      expect(getActiveInteractions(snap)).toEqual([kind]);
      const mask = getInteractionMask(snap);
      expect(mask).not.toBe(0);
      expect(getInteractionCapabilities(snap)).toEqual(expected[kind]);
      expect(getInteractionCapabilitiesFromMask(mask)).toEqual(expected[kind]);
    }
  });

  it("orders overlapping interactions by priority and ORs boolean capabilities", () => {
    const app = new AppState();
    // maskPaint (no pick cursor) + brushPick (pick cursor, no gizmo/click suppression)
    armKind(app, "brushPick");
    armKind(app, "maskPaint");
    expect(getActiveInteractions(app.getSnapshot())).toEqual(["maskPaint", "brushPick"]);
    expect(getInteractionCapabilities(app.getSnapshot())).toEqual({
      active: "maskPaint",
      ownsPointer: true,
      suppressesGizmo: true,
      suppressesMeshClick: true,
      showsPickCursor: true,
      preservesSelectionOnClick: false,
    });

    // Adding inspect preserves selection on click alongside pointer ownership.
    armKind(app, "inspect");
    expect(getActiveInteractions(app.getSnapshot())).toEqual(["maskPaint", "brushPick", "inspect"]);
    expect(getInteractionCapabilities(app.getSnapshot())).toEqual({
      active: "maskPaint",
      ownsPointer: true,
      suppressesGizmo: true,
      suppressesMeshClick: true,
      showsPickCursor: true,
      preservesSelectionOnClick: true,
    });

    // brushPick + inspect alone keep gizmo and mesh clicks enabled.
    const app2 = new AppState();
    armKind(app2, "brushPick");
    armKind(app2, "inspect");
    expect(getInteractionCapabilities(app2.getSnapshot())).toEqual({
      active: "brushPick",
      ownsPointer: true,
      suppressesGizmo: false,
      suppressesMeshClick: false,
      showsPickCursor: true,
      preservesSelectionOnClick: true,
    });
  });

  it("dismisses armed tools in exact Escape cascade order without disarming inspect", () => {
    const app = new AppState();
    for (const kind of ALL_KINDS_IN_PRIORITY_ORDER) {
      armKind(app, kind);
    }
    expect(getActiveInteractions(app.getSnapshot())).toEqual(ALL_KINDS_IN_PRIORITY_ORDER);

    // 1. sculpt
    expect(dismissActiveInteraction(app)).toBe(true);
    expect(app.getSnapshot().sculpt).toBeNull();
    expect(getActiveInteraction(app.getSnapshot())).toBe("maskPaint");

    // 2. maskPaint
    expect(dismissActiveInteraction(app)).toBe(true);
    expect(app.getSnapshot().maskPaint).toBe(false);
    expect(getActiveInteraction(app.getSnapshot())).toBe("wave6Select");

    // 3. wave6 (disarms select, deform, and printPrep together)
    expect(dismissActiveInteraction(app)).toBe(true);
    expect(app.getSnapshot().wave6.select.activeTool).toBeNull();
    expect(app.getSnapshot().wave6.deform.activeTool).toBeNull();
    expect(app.getSnapshot().wave6.printPrep.activeTool).toBeNull();
    expect(getActiveInteraction(app.getSnapshot())).toBe("brushPick");

    // 4. brushPick
    expect(dismissActiveInteraction(app)).toBe(true);
    expect(app.getSnapshot().brushPick).toBeNull();
    expect(getActiveInteraction(app.getSnapshot())).toBe("placementPick");

    // 5. placementPick
    expect(dismissActiveInteraction(app)).toBe(true);
    expect(app.getSnapshot().placementTool.pick).toBeNull();
    expect(getActiveInteraction(app.getSnapshot())).toBe("alignLandmarkPick");

    // 6. alignLandmarkPick (stops picking while preserving picked points)
    expect(dismissActiveInteraction(app)).toBe(true);
    expect(app.getSnapshot().alignTool.landmarks?.picking).toBe(false);
    expect(app.getSnapshot().alignTool.landmarks?.movingPoints).toEqual([[1, 2, 3]]);
    expect(app.getSnapshot().alignTool.landmarks?.fixedPoints).toEqual([[4, 5, 6]]);
    expect(getActiveInteraction(app.getSnapshot())).toBe("surfacePathPick");

    // 7. surfacePathPick
    expect(dismissActiveInteraction(app)).toBe(true);
    expect(app.getSnapshot().surfacePath.armed).toBeNull();
    expect(getActiveInteraction(app.getSnapshot())).toBe("segmentCut");

    // 8. segmentCut
    expect(dismissActiveInteraction(app)).toBe(true);
    expect(app.getSnapshot().segmentCut.armed).toBe(false);
    expect(getActiveInteraction(app.getSnapshot())).toBe("inspect");

    // 9. inspect is not dismissed by Escape (lets activeTool / selection fallback run)
    expect(dismissActiveInteraction(app)).toBe(false);
    expect(app.getSnapshot().inspectTool).toBe("ruler");
  });

  it("disarms wave6Deform and wave6PrintPrep individually via dismissActiveInteraction and disarmForGizmoMode", () => {
    const app = new AppState();
    armKind(app, "wave6Deform");
    expect(dismissActiveInteraction(app)).toBe(true);
    expect(app.getSnapshot().wave6.deform.activeTool).toBeNull();

    armKind(app, "wave6PrintPrep");
    expect(dismissActiveInteraction(app)).toBe(true);
    expect(app.getSnapshot().wave6.printPrep.activeTool).toBeNull();

    armKind(app, "wave6Select");
    armKind(app, "wave6Deform");
    armKind(app, "wave6PrintPrep");
    disarmForGizmoMode(app);
    expect(app.getSnapshot().wave6.select.activeTool).toBeNull();
    expect(app.getSnapshot().wave6.deform.activeTool).toBeNull();
    expect(app.getSnapshot().wave6.printPrep.activeTool).toBeNull();
  });

  it("resolves and applies contextual workspace auto-switch targets", () => {
    const app = new AppState();
    app.setActiveEditor("voxel");
    app.setActiveTab("volume");

    armKind(app, "sculpt");
    const sculptTarget = getInteractionWorkspaceTarget(app.getSnapshot(), "sculpt");
    expect(sculptTarget).toEqual({ editor: "mesh", tab: "sculpt", tool: "sculpt" });
    applyWorkspaceTarget(app, sculptTarget!);
    expect(app.getSnapshot().activeEditor).toBe("mesh");
    expect(app.getSnapshot().activeTab).toBe("sculpt");
    expect(app.getSnapshot().activeTool).toBe("sculpt");

    app.setSculpt(null);
    app.setInspectTool("ruler");
    expect(getInteractionWorkspaceTarget(app.getSnapshot(), "inspect")).toEqual({
      editor: "mesh",
      tab: "inspect",
      tool: "inspect",
    });

    app.setInspectTool("section");
    expect(getInteractionWorkspaceTarget(app.getSnapshot(), "inspect")).toEqual({
      editor: "mesh",
      tab: "inspect",
      tool: "inspectSection",
    });

    app.setInspectTool("clip");
    expect(getInteractionWorkspaceTarget(app.getSnapshot())).toEqual({
      editor: "mesh",
      tab: "inspect",
      tool: "inspectSection",
    });

    expect(getInteractionWorkspaceTarget(app.getSnapshot(), "brushPick")).toBeNull();
  });

  it("computes declarative tool teardown patches and applies them in AppState.setActiveTool", () => {
    expect(Object.keys(TOOL_TEARDOWN_REGISTRY).sort()).toEqual(["planeCut", "segmentCut"]);

    const app = new AppState();
    app.setActiveTool("planeCut");
    app.setPlaneCutPreview({ mesh: MESH_A, axis: "z", offset: 0.5, customNormal: [0, 0, 1] });
    app.patchSegmentCut({ armed: true, mode: "seeds" });

    // Staying on planeCut keeps planeCutPreview, but disarms segmentCut.
    expect(getToolClosePatch(app.getSnapshot(), "planeCut")).toEqual({
      segmentCut: { ...app.getSnapshot().segmentCut, armed: false },
    });

    // Switching to segmentCut clears planeCutPreview, but keeps segmentCut armed.
    expect(getToolClosePatch(app.getSnapshot(), "segmentCut")).toEqual({
      planeCutPreview: null,
    });

    // Closing the drawer clears both.
    const closePatch = getToolClosePatch(app.getSnapshot(), null);
    expect(closePatch.planeCutPreview).toBeNull();
    expect(closePatch.segmentCut?.armed).toBe(false);
    expect(closePatch.segmentCut?.mode).toBe("seeds");

    // AppState.setActiveTool applies the teardown patches cleanly.
    app.setActiveTool("segmentCut");
    expect(app.getSnapshot().planeCutPreview).toBeNull();
    expect(app.getSnapshot().segmentCut.armed).toBe(true);

    app.setActiveTool("boolean");
    expect(app.getSnapshot().segmentCut.armed).toBe(false);
    expect(app.getSnapshot().segmentCut.mode).toBe("seeds");

    // Re-arm planeCutPreview and close with null.
    app.setActiveTool("planeCut");
    app.setPlaneCutPreview({ mesh: MESH_A, axis: "x", offset: 0, customNormal: [1, 0, 0] });
    app.setActiveTool(null);
    expect(app.getSnapshot().planeCutPreview).toBeNull();
  });
});
