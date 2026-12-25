// What an editor shows is in three stores: the scene (`document`), the screen
// (`view`) and the tools (`toolbox`). A change of one tells nothing to those who
// follow the others.
import type { Analysis, MeshHandle } from "fast-mesh-wasm";
import { createSceneStore } from "fast-mesh-wasm/store";
import { describe, expect, it, vi } from "vitest";
import { objectInfoOf } from "../src/features/inspect/ux/object-info-state";
import { createTestEditor } from "./helpers/editor-harness";

const MESH_A = 10 as unknown as MeshHandle;

describe("the editor's stores", () => {
  it("tell only of their own changes", () => {
    const { editor, document: doc, view } = createTestEditor();
    const told = { document: 0, view: 0, toolbox: 0 };
    doc.subscribe(() => told.document++);
    view.subscribe(() => told.view++);
    editor.toolbox.subscribe(() => told.toolbox++);

    doc.setMulti([MESH_A]);
    expect(told).toEqual({ document: 1, view: 0, toolbox: 0 });
    view.setGizmoMode("rotate");
    view.showToast("Saved", "success");
    expect(told).toEqual({ document: 1, view: 2, toolbox: 0 });
    // Its tab and its panel show already.
    editor.openTool("transform");
    expect(told).toEqual({ document: 1, view: 2, toolbox: 1 });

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

  it("drops a symmetry plane and an analysis with their mesh, and the angle's points with the last mesh", () => {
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
    doc.setRepairAnalysis({ mesh: b.mesh, analysis: {} as Analysis });
    objectInfoOf(editor).set({ angle: [[1, 0, 0], [0, 0, 0]] });

    doc.removeMesh(store, a);
    expect(doc.getSnapshot().symmetry).toBeNull();
    expect(doc.getSnapshot().repairAnalysis?.mesh).toBe(b.mesh);
    expect(objectInfoOf(editor).getSnapshot().angle).toHaveLength(2);

    doc.removeMesh(store, b);
    expect(doc.getSnapshot().repairAnalysis).toBeNull();
    expect(objectInfoOf(editor).getSnapshot().angle).toEqual([]);

    editor.dispose();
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
