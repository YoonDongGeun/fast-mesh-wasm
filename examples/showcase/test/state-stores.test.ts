// Verifies real runtime store isolation across the 3 independent external stores
// (`EditorDocument`, `EditorView`, `EditorTools`) composed by `Editor`.
import type { MeshHandle } from "fast-mesh-wasm";
import { createSceneStore } from "fast-mesh-wasm/store";
import { describe, expect, it, vi } from "vitest";
import { objectInfoOf } from "../src/features/inspect/ux/object-info-state";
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
    toolState.setCollisionMode("group");
    expect(onTools).toHaveBeenCalledTimes(1);
    expect(onDoc).toHaveBeenCalledTimes(0);
    expect(onView).toHaveBeenCalledTimes(0);
    expect(toolState.getSnapshot().collisionMode).toBe("group");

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

  it("drops a symmetry plane with its mesh, and the angle's points with the last mesh", () => {
    const handles = [{ __mesh: 1 }, { __mesh: 2 }] as unknown as MeshHandle[];
    const store = createSceneStore({
      addMesh: () => handles.shift(),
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
    const [a, b] = ["A", "B"].map((name) =>
      doc.listMesh(store.addMesh(new Float64Array(9), new Uint32Array(3)), {
        name,
        triangles: 12,
        center: [0, 0, 0],
        radius: 1,
      }),
    );
    doc.setSymmetry({ mesh: a.mesh, point: [0, 0, 0], normal: [1, 0, 0], errorRms: 0, score: 1 });
    objectInfoOf(editor).set({ angle: [[1, 0, 0], [0, 0, 0]] });

    doc.removeMesh(store, a);
    expect(doc.getSnapshot().symmetry).toBeNull();
    expect(objectInfoOf(editor).getSnapshot().angle).toHaveLength(2);

    doc.removeMesh(store, b);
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
