// Unified pointer/interaction ownership tests (#307):
// verifies priority detection, per-kind and multi-flag capabilities,
// Escape dismissal cascade, gizmo-mode disarming, workspace auto-switch
// routing, and declarative tool-lifecycle teardown via `setActiveTool`.
import { init, type MeshHandle } from "fast-mesh-wasm";
import { describe, expect, it } from "vitest";
import type { Editor } from "../src/editor-core";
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
} from "../src/editor-core/interaction-controller";
import { createTestEditor } from "./helpers/editor-harness";
import type { SculptBrush } from "../src/features/sculpt/ux/sculpt";
import { surfacePathOf } from "../src/features/inspect/ux/surface-paths";
import { alignToolOf } from "../src/features/transform/ux/align-state";
import { placementToolOf } from "../src/features/transform/ux/placement-picks";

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

function armKind(editor: Editor, kind: InteractionKind): void {
  const { toolState } = editor;
  switch (kind) {
    case "sculpt":
      toolState.setSculpt(SAMPLE_BRUSH);
      break;
    case "maskPaint":
      toolState.setMaskPaint(true);
      break;
    case "wave6Select":
      toolState.updateWave6((w) => ({ ...w, select: { ...w.select, activeTool: "lasso" } }));
      break;
    case "wave6Deform":
      toolState.updateWave6((w) => ({ ...w, deform: { ...w.deform, activeTool: "ffdCage" } }));
      break;
    case "wave6PrintPrep":
      toolState.updateWave6((w) => ({ ...w, printPrep: { ...w.printPrep, activeTool: "drainHole" } }));
      break;
    case "brushPick":
      toolState.setBrushPick({ mesh: MESH_A, point: null });
      break;
    case "placementPick":
      placementToolOf(editor).set({
        pick: { kind: "layFlat", mesh: MESH_A, points: [], normal: null, up: "y", target: "+z" },
      });
      break;
    case "alignLandmarkPick":
      alignToolOf(editor).set({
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
      surfacePathOf(editor).set({ armed: "path" });
      break;
    case "segmentCut":
      toolState.patchSegmentCut({ armed: true, mode: "line", linePoints: [[0, 0, 0]] });
      break;
    case "inspect":
      toolState.setInspectTool("ruler");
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
    const { toolState } = createTestEditor();
    const snap = toolState.getSnapshot();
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
    expect(dismissActiveInteraction(toolState)).toBe(false);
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
      const { editor, toolState } = createTestEditor();
      armKind(editor, kind);
      const snap = toolState.getSnapshot();
      expect(getActiveInteraction(snap)).toBe(kind);
      expect(getActiveInteractions(snap)).toEqual([kind]);
      const mask = getInteractionMask(snap);
      expect(mask).not.toBe(0);
      expect(getInteractionCapabilities(snap)).toEqual(expected[kind]);
      expect(getInteractionCapabilitiesFromMask(mask)).toEqual(expected[kind]);
    }
  });

  it("orders overlapping interactions by priority and ORs boolean capabilities", () => {
    const { editor, toolState } = createTestEditor();
    // maskPaint (no pick cursor) + brushPick (pick cursor, no gizmo/click suppression)
    armKind(editor, "brushPick");
    armKind(editor, "maskPaint");
    expect(getActiveInteractions(toolState.getSnapshot())).toEqual(["maskPaint", "brushPick"]);
    expect(getInteractionCapabilities(toolState.getSnapshot())).toEqual({
      active: "maskPaint",
      ownsPointer: true,
      suppressesGizmo: true,
      suppressesMeshClick: true,
      showsPickCursor: true,
      preservesSelectionOnClick: false,
    });

    // Adding inspect preserves selection on click alongside pointer ownership.
    armKind(editor, "inspect");
    expect(getActiveInteractions(toolState.getSnapshot())).toEqual(["maskPaint", "brushPick", "inspect"]);
    expect(getInteractionCapabilities(toolState.getSnapshot())).toEqual({
      active: "maskPaint",
      ownsPointer: true,
      suppressesGizmo: true,
      suppressesMeshClick: true,
      showsPickCursor: true,
      preservesSelectionOnClick: true,
    });

    // brushPick + inspect alone keep gizmo and mesh clicks enabled.
    const h2 = createTestEditor();
    armKind(h2.editor, "brushPick");
    armKind(h2.editor, "inspect");
    expect(getInteractionCapabilities(h2.toolState.getSnapshot())).toEqual({
      active: "brushPick",
      ownsPointer: true,
      suppressesGizmo: false,
      suppressesMeshClick: false,
      showsPickCursor: true,
      preservesSelectionOnClick: true,
    });
  });

  it("dismisses armed tools in exact Escape cascade order without disarming inspect", () => {
    const { editor, toolState } = createTestEditor();
    for (const kind of ALL_KINDS_IN_PRIORITY_ORDER) {
      armKind(editor, kind);
    }
    expect(getActiveInteractions(toolState.getSnapshot())).toEqual(ALL_KINDS_IN_PRIORITY_ORDER);

    // 1. sculpt
    expect(dismissActiveInteraction(toolState)).toBe(true);
    expect(toolState.getSnapshot().sculpt).toBeNull();
    expect(getActiveInteraction(toolState.getSnapshot())).toBe("maskPaint");

    // 2. maskPaint
    expect(dismissActiveInteraction(toolState)).toBe(true);
    expect(toolState.getSnapshot().maskPaint).toBe(false);
    expect(getActiveInteraction(toolState.getSnapshot())).toBe("wave6Select");

    // 3. wave6 (disarms select, deform, and printPrep together)
    expect(dismissActiveInteraction(toolState)).toBe(true);
    expect(toolState.getSnapshot().wave6.select.activeTool).toBeNull();
    expect(toolState.getSnapshot().wave6.deform.activeTool).toBeNull();
    expect(toolState.getSnapshot().wave6.printPrep.activeTool).toBeNull();
    expect(getActiveInteraction(toolState.getSnapshot())).toBe("brushPick");

    // 4. brushPick
    expect(dismissActiveInteraction(toolState)).toBe(true);
    expect(toolState.getSnapshot().brushPick).toBeNull();
    expect(getActiveInteraction(toolState.getSnapshot())).toBe("placementPick");

    // 5. placementPick
    expect(dismissActiveInteraction(toolState)).toBe(true);
    expect(placementToolOf(editor).getSnapshot().pick).toBeNull();
    expect(getActiveInteraction(toolState.getSnapshot())).toBe("alignLandmarkPick");

    // 6. alignLandmarkPick (stops picking while preserving picked points)
    expect(dismissActiveInteraction(toolState)).toBe(true);
    expect(alignToolOf(editor).getSnapshot().landmarks?.picking).toBe(false);
    expect(alignToolOf(editor).getSnapshot().landmarks?.movingPoints).toEqual([[1, 2, 3]]);
    expect(alignToolOf(editor).getSnapshot().landmarks?.fixedPoints).toEqual([[4, 5, 6]]);
    expect(getActiveInteraction(toolState.getSnapshot())).toBe("surfacePathPick");

    // 7. surfacePathPick
    expect(dismissActiveInteraction(toolState)).toBe(true);
    expect(surfacePathOf(editor).getSnapshot().armed).toBeNull();
    expect(getActiveInteraction(toolState.getSnapshot())).toBe("segmentCut");

    // 8. segmentCut
    expect(dismissActiveInteraction(toolState)).toBe(true);
    expect(toolState.getSnapshot().segmentCut.armed).toBe(false);
    expect(getActiveInteraction(toolState.getSnapshot())).toBe("inspect");

    // 9. inspect is not dismissed by Escape (lets activeTool / selection fallback run)
    expect(dismissActiveInteraction(toolState)).toBe(false);
    expect(toolState.getSnapshot().inspectTool).toBe("ruler");
  });

  it("disarms wave6Deform and wave6PrintPrep individually via dismissActiveInteraction and disarmForGizmoMode", () => {
    const { editor, toolState } = createTestEditor();
    armKind(editor, "wave6Deform");
    expect(dismissActiveInteraction(toolState)).toBe(true);
    expect(toolState.getSnapshot().wave6.deform.activeTool).toBeNull();

    armKind(editor, "wave6PrintPrep");
    expect(dismissActiveInteraction(toolState)).toBe(true);
    expect(toolState.getSnapshot().wave6.printPrep.activeTool).toBeNull();

    armKind(editor, "wave6Select");
    armKind(editor, "wave6Deform");
    armKind(editor, "wave6PrintPrep");
    disarmForGizmoMode(toolState);
    expect(toolState.getSnapshot().wave6.select.activeTool).toBeNull();
    expect(toolState.getSnapshot().wave6.deform.activeTool).toBeNull();
    expect(toolState.getSnapshot().wave6.printPrep.activeTool).toBeNull();
  });

  it("resolves and applies contextual workspace auto-switch targets", () => {
    const { editor, workspace, toolState } = createTestEditor();
    workspace.setActiveEditor("voxel");
    workspace.setActiveTab("volume");

    armKind(editor, "sculpt");
    const sculptTarget = getInteractionWorkspaceTarget(toolState.getSnapshot(), "sculpt");
    expect(sculptTarget).toEqual({ editor: "mesh", tab: "sculpt", tool: "sculpt" });
    applyWorkspaceTarget(workspace, sculptTarget!);
    expect(workspace.getSnapshot().activeEditor).toBe("mesh");
    expect(workspace.getSnapshot().activeTab).toBe("sculpt");
    expect(workspace.getSnapshot().activeTool).toBe("sculpt");

    toolState.setSculpt(null);
    toolState.setInspectTool("ruler");
    expect(getInteractionWorkspaceTarget(toolState.getSnapshot(), "inspect")).toEqual({
      editor: "mesh",
      tab: "inspect",
      tool: "inspect",
    });

    toolState.setInspectTool("section");
    expect(getInteractionWorkspaceTarget(toolState.getSnapshot(), "inspect")).toEqual({
      editor: "mesh",
      tab: "inspect",
      tool: "inspectSection",
    });

    toolState.setInspectTool("clip");
    expect(getInteractionWorkspaceTarget(toolState.getSnapshot())).toEqual({
      editor: "mesh",
      tab: "inspect",
      tool: "inspectSection",
    });

    expect(getInteractionWorkspaceTarget(toolState.getSnapshot(), "brushPick")).toBeNull();
  });

  it("disposes planeCutPreview and segmentCut.armed via Editor.tools / ToolManager when switching or closing tools", async () => {
    await init();
    const { editor, toolState, store } = createTestEditor();
    const rawMesh = store.addMesh(new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), new Uint32Array([0, 1, 2]));

    editor.openTool("planeCut");
    toolState.setPlaneCutPreview({ mesh: rawMesh, axis: "z", offset: 0.5, customNormal: [0, 0, 1] });
    toolState.patchSegmentCut({ armed: true, mode: "seeds" });

    // Switching to segmentCut clears planeCutPreview, while keeping segmentCut armed.
    editor.openTool("segmentCut");
    expect(toolState.getSnapshot().planeCutPreview).toBeNull();
    expect(toolState.getSnapshot().segmentCut.armed).toBe(true);

    // Switching to boolean disarms segmentCut while preserving its mode.
    editor.openTool("boolean");
    expect(toolState.getSnapshot().segmentCut.armed).toBe(false);
    expect(toolState.getSnapshot().segmentCut.mode).toBe("seeds");

    // Re-arm planeCutPreview and close cleanly via closeTool().
    editor.openTool("planeCut");
    toolState.setPlaneCutPreview({ mesh: rawMesh, axis: "x", offset: 0, customNormal: [1, 0, 0] });
    editor.closeTool();
    expect(toolState.getSnapshot().planeCutPreview).toBeNull();
    editor.dispose();
  });
});
