// Verifies real runtime store isolation across the 4 independent external stores
// (`SceneState`, `ViewState`, `WorkspaceState`, `ToolState`) composed by `AppState`.
import type { MeshHandle } from "fast-mesh-wasm";
import { createSceneStore } from "fast-mesh-wasm/store";
import { describe, expect, it, vi } from "vitest";
import { AppState } from "../src/app/state/app-state";
import { getInteractionMask } from "../src/editor-core/interaction-controller";
import { objectInfoOf } from "../src/features/inspect/ux/object-info-state";
import { surfacePathOf } from "../src/features/inspect/ux/surface-paths";
import { alignToolOf } from "../src/features/transform/ux/align-state";
import { placementToolOf } from "../src/features/transform/ux/placement-picks";
import { createTestEditor } from "./helpers/editor-harness";

const MESH_A = 10 as unknown as MeshHandle;

describe("AppState 4-store separation (SceneState / ViewState / WorkspaceState / ToolState)", () => {
  it("notifies only the mutated domain store and the AppState facade", () => {
    const app = new AppState();
    const onScene = vi.fn();
    const onView = vi.fn();
    const onWorkspace = vi.fn();
    const onTools = vi.fn();
    const onFacade = vi.fn();

    app.scene.subscribe(onScene);
    app.view.subscribe(onView);
    app.workspace.subscribe(onWorkspace);
    app.tools.subscribe(onTools);
    app.subscribe(onFacade);

    // 1. Mutate ToolState only -> Scene, View, Workspace stay silent.
    app.tools.setMaskPaint(true);
    expect(onTools).toHaveBeenCalledTimes(1);
    expect(onScene).toHaveBeenCalledTimes(0);
    expect(onView).toHaveBeenCalledTimes(0);
    expect(onWorkspace).toHaveBeenCalledTimes(0);
    expect(onFacade).toHaveBeenCalledTimes(1);
    expect(app.getSnapshot().maskPaint).toBe(true);

    // 2. Mutate ViewState only -> Scene, Workspace, ToolState stay silent.
    app.view.setGizmoMode("rotate");
    expect(onView).toHaveBeenCalledTimes(1);
    expect(onScene).toHaveBeenCalledTimes(0);
    expect(onWorkspace).toHaveBeenCalledTimes(0);
    expect(onTools).toHaveBeenCalledTimes(1);
    expect(onFacade).toHaveBeenCalledTimes(2);
    expect(app.getSnapshot().gizmoMode).toBe("rotate");

    // 3. Mutate WorkspaceState only -> Scene, View, ToolState stay silent.
    app.workspace.showToast("Saved", "success");
    expect(onWorkspace).toHaveBeenCalledTimes(1);
    expect(onScene).toHaveBeenCalledTimes(0);
    expect(onView).toHaveBeenCalledTimes(1);
    expect(onTools).toHaveBeenCalledTimes(1);
    expect(onFacade).toHaveBeenCalledTimes(3);
    expect(app.getSnapshot().toast?.message).toBe("Saved");

    // 4. Mutate SceneState only -> View, Workspace, ToolState stay silent.
    app.scene.setMulti([MESH_A]);
    expect(onScene).toHaveBeenCalledTimes(1);
    expect(onView).toHaveBeenCalledTimes(1);
    expect(onWorkspace).toHaveBeenCalledTimes(1);
    expect(onTools).toHaveBeenCalledTimes(1);
    expect(onFacade).toHaveBeenCalledTimes(4);
    expect(app.getSnapshot().multi).toEqual([MESH_A]);
  });

  it("batches multi-store operations into a single AppState facade notification", () => {
    const app = new AppState();
    app.setRightVisible(false);

    const onWorkspace = vi.fn();
    const onView = vi.fn();
    const onFacade = vi.fn();
    app.workspace.subscribe(onWorkspace);
    app.view.subscribe(onView);
    app.subscribe(onFacade);

    // Opening a tool while right sidebar is hidden updates both WorkspaceState (activeTool)
    // and ViewState (rightVisible: true), but AppState facade listeners fire once.
    app.setActiveTool("planeCut");
    expect(onWorkspace).toHaveBeenCalledTimes(1);
    expect(onView).toHaveBeenCalledTimes(1);
    expect(onFacade).toHaveBeenCalledTimes(1);
    expect(app.workspace.getSnapshot().activeTool).toBe("planeCut");
    expect(app.view.getSnapshot().rightVisible).toBe(true);
  });

  it("tracks interactionClaims reactively on ToolState and clears them on dismiss()", () => {
    const { app, editor } = createTestEditor();
    const onTools = vi.fn();
    app.tools.subscribe(onTools);

    let active = true;
    const dismiss = vi.fn(() => {
      active = false;
      app.tools.setInteractionClaim("placementPick", null);
    });
    app.tools.setInteractionClaim("placementPick", dismiss);

    expect(onTools).toHaveBeenCalledTimes(1);
    expect(getInteractionMask(app.tools.getSnapshot())).not.toBe(0);
    expect(editor.pointer.dismiss()).toBe(true);
    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(active).toBe(false);
    expect(getInteractionMask(app.tools.getSnapshot())).toBe(0);

    editor.dispose();
  });

  it("notifies onItemRemoved listeners when an item leaves the store", () => {
    const app = new AppState();
    const removed: MeshHandle[] = [];
    const off = app.onItemRemoved((item) => removed.push(item.mesh));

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
    const stop = app.follow(store);
    const item = app.listMesh(MESH_A, {
      name: "Part",
      triangles: 12,
      center: [0, 0, 0],
      radius: 1,
    });
    expect(app.getSnapshot().items).toHaveLength(1);

    app.removeMesh(store, item);
    expect(removed).toEqual([MESH_A]);

    off();
    stop();
  });

  it("wires all 3 interactive sidecars to ToolState claims, dismisses on Escape, and cleans all 4 on removeMesh", () => {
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
    const { app, editor } = createTestEditor({ store });
    const hA = store.addMesh(new Float64Array(9), new Uint32Array(3));
    const hB = store.addMesh(new Float64Array(9), new Uint32Array(3));
    app.listMesh(hA, { name: "A", triangles: 12, center: [0, 0, 0], radius: 1 });
    app.listMesh(hB, { name: "B", triangles: 12, center: [0, 0, 0], radius: 1 });

    const onTools = vi.fn();
    app.tools.subscribe(onTools);

    // 1. Sidecars synchronously update interactionMask & notify ToolState
    placementToolOf(app).set({
      pick: { kind: "layFlat", mesh: hA, points: [], normal: null, up: "z", target: "+z" },
    });
    expect(onTools).toHaveBeenCalledTimes(1);
    expect(app.tools.getSnapshot().interactionClaims.placementPick).toBeTypeOf("function");
    expect(getInteractionMask(app.tools.getSnapshot())).not.toBe(0);

    expect(editor.pointer.dismiss()).toBe(true);
    expect(placementToolOf(app).getSnapshot().pick).toBeNull();
    expect(app.tools.getSnapshot().interactionClaims.placementPick).toBeUndefined();
    expect(getInteractionMask(app.tools.getSnapshot())).toBe(0);

    // 2. Arm all sidecars targeting hA, then remove hA
    placementToolOf(app).set({
      pick: { kind: "layFlat", mesh: hA, points: [], normal: null, up: "z", target: "+z" },
    });
    alignToolOf(app).set({
      landmarks: { moving: hA, fixed: hB, movingPoints: [], fixedPoints: [], picking: true },
    });
    editor.commands.transform.patch({
      symmetry: { mesh: hA, point: [0, 0, 0], normal: [1, 0, 0], errorRms: 0, score: 1 },
    });
    surfacePathOf(app).set({ mesh: hA, armed: "path" });
    objectInfoOf(app).set({ angle: [[1, 0, 0], [0, 0, 0]] });

    expect(getInteractionMask(app.tools.getSnapshot())).not.toBe(0);

    // Remove hA via app.removeMesh -> clears stale hA handles & claims
    const itemA = app.getSnapshot().items.find((i) => i.mesh === hA)!;
    app.removeMesh(store, itemA);
    expect(placementToolOf(app).getSnapshot().pick).toBeNull();
    expect(alignToolOf(app).getSnapshot().landmarks).toBeNull();
    expect(editor.commands.transform.state.getSnapshot().symmetry).toBeNull();
    expect(surfacePathOf(app).getSnapshot().mesh).toBeNull();
    expect(surfacePathOf(app).getSnapshot().armed).toBeNull();
    expect(getInteractionMask(app.tools.getSnapshot())).toBe(0);
    // Angle stays while hB exists; clears once the last item leaves
    expect(objectInfoOf(app).getSnapshot().angle).toHaveLength(2);
    const itemB = app.getSnapshot().items.find((i) => i.mesh === hB)!;
    app.removeMesh(store, itemB);
    expect(objectInfoOf(app).getSnapshot().angle).toEqual([]);

    editor.dispose();
  });
});
