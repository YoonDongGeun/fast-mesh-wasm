// Verifies real runtime store isolation across the 3 independent external stores
// (`EditorDocument`, `EditorView`, `EditorTools`) composed by `Editor`.
import type { MeshHandle } from "fast-mesh-wasm";
import { createSceneStore } from "fast-mesh-wasm/store";
import { describe, expect, it, vi } from "vitest";
import { getInteractionMask } from "../src/editor-core/interaction-controller";
import { objectInfoOf } from "../src/features/inspect/ux/object-info-state";
import { surfacePathOf } from "../src/features/inspect/ux/surface-paths";
import { alignToolOf } from "../src/features/transform/ux/align-state";
import { placementToolOf } from "../src/features/transform/ux/placement-picks";
import { createTestEditor } from "./helpers/editor-harness";

const MESH_A = 10 as unknown as MeshHandle;

describe("Editor 3-store separation (EditorDocument / EditorView / EditorTools)", () => {
  it("notifies only the mutated domain store", () => {
    const { editor, document: doc, view, toolState } = createTestEditor();
    const onDoc = vi.fn();
    const onView = vi.fn();
    const onTools = vi.fn();

    doc.subscribe(onDoc);
    view.subscribe(onView);
    toolState.subscribe(onTools);

    // 1. Mutate EditorTools only -> Document and View stay silent.
    toolState.setMaskPaint(true);
    expect(onTools).toHaveBeenCalledTimes(1);
    expect(onDoc).toHaveBeenCalledTimes(0);
    expect(onView).toHaveBeenCalledTimes(0);
    expect(toolState.getSnapshot().maskPaint).toBe(true);

    // 2. Mutate EditorView display pref -> Document and EditorTools stay silent.
    view.setGizmoMode("rotate");
    expect(onView).toHaveBeenCalledTimes(1);
    expect(onDoc).toHaveBeenCalledTimes(0);
    expect(onTools).toHaveBeenCalledTimes(1);
    expect(view.getSnapshot().gizmoMode).toBe("rotate");

    // 3. Mutate EditorView shell field -> Document and EditorTools stay silent.
    view.showToast("Saved", "success");
    expect(onView).toHaveBeenCalledTimes(2);
    expect(onDoc).toHaveBeenCalledTimes(0);
    expect(onTools).toHaveBeenCalledTimes(1);
    expect(view.getSnapshot().toast?.message).toBe("Saved");

    // 4. Mutate EditorDocument only -> View and EditorTools stay silent.
    doc.setMulti([MESH_A]);
    expect(onDoc).toHaveBeenCalledTimes(1);
    expect(onView).toHaveBeenCalledTimes(2);
    expect(onTools).toHaveBeenCalledTimes(1);
    expect(doc.getSnapshot().multi).toEqual([MESH_A]);

    editor.dispose();
  });

  it("reveals right panel atomically when opening a tool while hidden", () => {
    const { editor, view } = createTestEditor();
    view.setRightVisible(false);

    const onView = vi.fn();
    view.subscribe(onView);

    editor.openTool("planeCut");
    expect(onView).toHaveBeenCalledTimes(1);
    expect(editor.toolbox.getSnapshot().tool).toBe("planeCut");
    expect(view.getSnapshot().rightVisible).toBe(true);

    editor.dispose();
  });

  it("tracks interactionClaims reactively on EditorTools and clears them on dismiss()", () => {
    const { editor, toolState } = createTestEditor();
    const onTools = vi.fn();
    toolState.subscribe(onTools);

    let active = true;
    const dismiss = vi.fn(() => {
      active = false;
      toolState.setInteractionClaim("placementPick", null);
    });
    toolState.setInteractionClaim("placementPick", dismiss);

    expect(onTools).toHaveBeenCalledTimes(1);
    expect(getInteractionMask(toolState.getSnapshot())).not.toBe(0);
    expect(editor.pointer.dismiss()).toBe(true);
    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(active).toBe(false);
    expect(getInteractionMask(toolState.getSnapshot())).toBe(0);

    editor.dispose();
  });

  it("notifies onItemRemoved listeners when an item leaves the store", () => {
    const store = createSceneStore({
      addMesh: () => MESH_A,
      removeMesh: () => {},
      onChanges: () => () => {},
      onHistory: () => () => {},
      onPermanent: () => () => {},
      historyBudget: () => 0,
      setHistoryBudget: () => {},
      canUndo: () => false,
      canRedo: () => false,
      undo: () => [],
      redo: () => [],
    } as never);
    const { editor, document: doc } = createTestEditor({ store });
    const removed: MeshHandle[] = [];
    const off = doc.onItemRemoved((item) => removed.push(item.mesh));

    const item = doc.listMesh(MESH_A, {
      name: "Part",
      triangles: 12,
      center: [0, 0, 0],
      radius: 1,
    });
    expect(doc.getSnapshot().items).toHaveLength(1);

    doc.removeMesh(store, item);
    expect(removed).toEqual([MESH_A]);

    off();
    editor.dispose();
  });

  it("wires all 3 interactive sidecars to EditorTools claims, dismisses on Escape, and cleans all 4 on removeMesh", () => {
    const meshA = { __mesh: 1 } as unknown as MeshHandle;
    const meshB = { __mesh: 2 } as unknown as MeshHandle;
    const handles = [meshA, meshB];
    let idx = 0;
    const listeners = new Set<() => void>();
    const store = createSceneStore({
      addMesh: () => handles[idx++],
      removeMesh: () => {},
      onChanges: () => () => {},
      onHistory: () => () => {},
      onPermanent: () => () => {},
      historyBudget: () => 0,
      setHistoryBudget: () => {},
      canUndo: () => false,
      canRedo: () => false,
      undo: () => [],
      redo: () => [],
    } as never);
    const { editor, document: doc, toolState } = createTestEditor({ store });
    const hA = store.addMesh(new Float64Array(9), new Uint32Array(3));
    const hB = store.addMesh(new Float64Array(9), new Uint32Array(3));
    doc.listMesh(hA, { name: "A", triangles: 12, center: [0, 0, 0], radius: 1 });
    doc.listMesh(hB, { name: "B", triangles: 12, center: [0, 0, 0], radius: 1 });
    void listeners;

    const onTools = vi.fn();
    toolState.subscribe(onTools);

    // 1. Sidecars synchronously update interactionMask & notify EditorTools
    placementToolOf(editor).set({
      pick: { kind: "layFlat", mesh: hA, points: [], normal: null, up: "z", target: "+z" },
    });
    expect(onTools).toHaveBeenCalledTimes(1);
    expect(toolState.getSnapshot().interactionClaims.placementPick).toBeTypeOf("function");
    expect(getInteractionMask(toolState.getSnapshot())).not.toBe(0);

    expect(editor.pointer.dismiss()).toBe(true);
    expect(placementToolOf(editor).getSnapshot().pick).toBeNull();
    expect(toolState.getSnapshot().interactionClaims.placementPick).toBeUndefined();
    expect(getInteractionMask(toolState.getSnapshot())).toBe(0);

    // 2. Arm all sidecars targeting hA, then remove hA
    placementToolOf(editor).set({
      pick: { kind: "layFlat", mesh: hA, points: [], normal: null, up: "z", target: "+z" },
    });
    alignToolOf(editor).set({
      landmarks: { moving: hA, fixed: hB, movingPoints: [], fixedPoints: [], picking: true },
    });
    doc.setSymmetry({ mesh: hA, point: [0, 0, 0], normal: [1, 0, 0], errorRms: 0, score: 1 });
    surfacePathOf(editor).set({ mesh: hA, armed: "path" });
    objectInfoOf(editor).set({ angle: [[1, 0, 0], [0, 0, 0]] });

    expect(getInteractionMask(toolState.getSnapshot())).not.toBe(0);

    // Remove hA via doc.removeMesh -> clears stale hA handles & claims
    const itemA = doc.getSnapshot().items.find((i) => i.mesh === hA)!;
    doc.removeMesh(store, itemA);
    expect(placementToolOf(editor).getSnapshot().pick).toBeNull();
    expect(alignToolOf(editor).getSnapshot().landmarks).toBeNull();
    expect(doc.getSnapshot().symmetry).toBeNull();
    expect(surfacePathOf(editor).getSnapshot().mesh).toBeNull();
    expect(surfacePathOf(editor).getSnapshot().armed).toBeNull();
    expect(getInteractionMask(toolState.getSnapshot())).toBe(0);
    // Angle stays while hB exists; clears once the last item leaves
    expect(objectInfoOf(editor).getSnapshot().angle).toHaveLength(2);
    const itemB = doc.getSnapshot().items.find((i) => i.mesh === hB)!;
    doc.removeMesh(store, itemB);
    expect(objectInfoOf(editor).getSnapshot().angle).toEqual([]);

    editor.dispose();
  });

  it("excludes dead document-owned mirror fields from EditorTools snapshot", () => {
    const { toolState, dispose } = createTestEditor();
    const snap = toolState.getSnapshot() as unknown as Record<string, unknown>;
    expect("collision" in snap).toBe(false);
    expect("group" in snap).toBe(false);
    expect("surfaceField" in snap).toBe(false);
    expect("surfaceFieldValues" in snap).toBe(false);
    expect("setSurfaceField" in (toolState as unknown as Record<string, unknown>)).toBe(false);
    expect("setSurfaceFieldValues" in (toolState as unknown as Record<string, unknown>)).toBe(false);
    dispose();
  });

  it("atomically opens a tool and reveals rightVisible in exactly 1 view notification", () => {
    const { editor, view } = createTestEditor();
    view.setRightVisible(false);

    const onView = vi.fn();
    view.subscribe(onView);

    editor.openTool("sculpt");
    expect(onView).toHaveBeenCalledTimes(1);
    expect(editor.toolbox.getSnapshot().tool).toBe("sculpt");
    expect(view.getSnapshot().rightVisible).toBe(true);

    editor.dispose();
  });

  it("preserves the open tool, toast, jobs, and historyStack on resetDisplaySettings()", () => {
    const { editor, view } = createTestEditor();
    view.setTheme("light");
    editor.openTool("sculpt");
    view.setActiveEditor("voxel");
    view.setActiveTab("repair");
    view.showToast("Saved", "success");
    view.setCommandPaletteOpen(true);
    view.setJob({ id: 1, name: "part.stl", phase: "reading", progress: 0.5 });
    view.pushHistoryStep("Remesh");
    view.setHistoryOpen(true);
    view.setHistoryNotice("Too large to undo");

    editor.resetDisplaySettings();

    const snap = view.getSnapshot();
    expect(snap.theme).toBe("dark");
    expect(snap.activeEditor).toBe("voxel");
    expect(snap.activeTab).toBe("repair");
    expect(editor.toolbox.getSnapshot().tool).toBe("sculpt");
    expect(snap.toast?.message).toBe("Saved");
    expect(snap.commandPaletteOpen).toBe(true);
    expect(snap.jobs).toHaveLength(1);
    expect(snap.historyStack.steps).toHaveLength(1);
    expect(snap.historyOpen).toBe(true);
    expect(snap.historyNotice).toEqual({ text: "Too large to undo" });

    editor.dispose();
  });
});
