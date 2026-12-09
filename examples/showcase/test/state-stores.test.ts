// Verifies real runtime store isolation across the 4 independent external stores
// (`SceneState`, `ViewState`, `WorkspaceState`, `ToolState`) composed by `AppState`.
import type { MeshHandle } from "fast-mesh-wasm";
import { describe, expect, it, vi } from "vitest";
import { AppState } from "../src/app/state/app-state";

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
    app.setActiveTool("planeCut");
    app.setPlaneCutPreview({ mesh: MESH_A, axis: "x", offset: 1, customNormal: [1, 0, 0] });

    const onWorkspace = vi.fn();
    const onTools = vi.fn();
    const onFacade = vi.fn();
    app.workspace.subscribe(onWorkspace);
    app.tools.subscribe(onTools);
    app.subscribe(onFacade);

    // Closing planeCut updates both WorkspaceState (activeTool) and ToolState (planeCutPreview),
    // but AppState facade listeners fire once.
    app.setActiveTool(null);
    expect(onWorkspace).toHaveBeenCalledTimes(1);
    expect(onTools).toHaveBeenCalledTimes(1);
    expect(onFacade).toHaveBeenCalledTimes(1);
    expect(app.workspace.getSnapshot().activeTool).toBeNull();
    expect(app.tools.getSnapshot().planeCutPreview).toBeNull();
  });
});
