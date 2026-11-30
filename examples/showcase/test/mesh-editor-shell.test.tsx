// @vitest-environment jsdom
import type { MeshHandle, Scene } from "fast-mesh-wasm";
import { SceneProvider } from "fast-mesh-wasm/react";
import { createSceneStore } from "fast-mesh-wasm/store";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Engine } from "../src/app/App";
import { AppState } from "../src/app/state/app-state";
import { MeshToolStrip } from "../src/editors/mesh/MeshToolStrip";
import { ToolDrawer } from "../src/editors/mesh/ToolDrawer";
import type { Loader } from "../src/io/loader";
import { clearEditorsForTest, type EditorContextProps } from "../src/shell/editors/registry";
import { EditorTopBar } from "../src/shell/ui/EditorTopBar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const cleanups: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const fn of cleanups.splice(0).reverse()) {
    await fn();
  }
  clearEditorsForTest();
});

function createMockScene(): Scene {
  let nextId = 0;
  return {
    addMesh: () => ({ __mesh: ++nextId }) as unknown as MeshHandle,
    removeMesh: () => {},
    onChanges: () => () => {},
    canUndo: () => false,
    canRedo: () => false,
  } as unknown as Scene;
}

function makeCtx(app: AppState): EditorContextProps {
  return {
    app,
    engine: { mode: "local", scene: createMockScene(), threads: () => 1, isolated: false } as unknown as Engine,
    loader: {} as Loader,
    mode: "translate",
    selection: null,
    canUndo: false,
    canRedo: false,
    wireframe: false,
    focus: null,
    resetView: 0,
    onSetMode: vi.fn(),
    onResetView: vi.fn(),
    onFocus: vi.fn(),
    onClearSelection: vi.fn(),
    onUndo: vi.fn(),
    onRedo: vi.fn(),
    onOpenHelp: vi.fn(),
    onLoadFiles: vi.fn(),
    onCancelLoad: vi.fn(),
    onLoadPhantom: vi.fn(),
    onLoadSample: vi.fn(),
    onLoadDemo: vi.fn(),
  };
}

describe("Mesh Editor Shell, Editor Switcher & On-Demand ToolDrawer", () => {
  it("switches editors via EditorTopBar and opens/closes single-tool ToolDrawer cleanly", async () => {
    clearEditorsForTest();
    // Ensure registerBuiltinEditors registers into a fresh registry
    const regMod = await import("../src/shell/editors/registry");
    const { MeshEditorWorkspace } = await import("../src/editors/mesh/MeshEditor");
    const { MeshTopTools } = await import("../src/editors/mesh/MeshToolStrip");
    const { VoxelEditorWorkspace, VoxelTopTools } = await import("../src/editors/voxel/VoxelEditor");

    regMod.registerEditor({
      id: "mesh",
      label: "Mesh Editor",
      shortLabel: "Mesh",
      icon: "cube",
      description: "Mesh editor",
      order: 10,
      Workspace: MeshEditorWorkspace,
      TopTools: MeshTopTools,
    });
    regMod.registerEditor({
      id: "voxel",
      label: "Voxel Editor",
      shortLabel: "Voxel",
      icon: "volume",
      description: "Voxel editor",
      order: 20,
      Workspace: VoxelEditorWorkspace,
      TopTools: VoxelTopTools,
    });

    const store = createSceneStore(createMockScene());
    const app = new AppState();
    app.addMesh(store, {
      name: "PartA",
      positions: Float64Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      indices: Uint32Array.from([0, 1, 2]),
      center: [0, 0, 0],
      radius: 1,
      volumeId: null,
      preset: null,
    });

    const ctx = makeCtx(app);
    const container = document.createElement("div");
    document.body.appendChild(container);
    let root: Root;

    await act(async () => {
      root = createRoot(container);
      root.render(
        createElement(
          SceneProvider,
          { store },
          createElement(
            "div",
            null,
            createElement(EditorTopBar, ctx),
            createElement(MeshToolStrip, { app }),
            createElement(ToolDrawer, ctx),
          ),
        ),
      );
    });
    cleanups.push(async () => {
      await act(async () => root.unmount());
      container.remove();
      store.dispose();
    });

    // By default, ToolDrawer is closed
    expect(container.querySelector("[data-tool-drawer]")).toBeNull();

    // Preload meshEdit chunk cleanly inside act before opening Plane Cut
    const { featureChunks } = await import("../src/app/ux/feature-chunks");
    await act(async () => {
      await featureChunks.meshEdit.load();
    });

    // Switch to Edit category and click Plane Cut
    const editTab = container.querySelector('[data-ribbon-tab="edit"]') as HTMLButtonElement;
    await act(async () => {
      editTab.click();
    });
    const planeCutBtn = container.querySelector('[data-tool-btn="planeCut"]') as HTMLButtonElement;
    expect(planeCutBtn).not.toBeNull();
    await act(async () => {
      planeCutBtn.click();
    });

    const drawer = container.querySelector('[data-tool-drawer="planeCut"]');
    expect(drawer).not.toBeNull();
    // Single-tool isolation: Plane Cut is shown, Boolean CSG & Hollow Mesh are NOT stacked in the drawer
    expect(drawer?.querySelector('[data-modeling-cut-run]')).not.toBeNull();
    expect(drawer?.querySelector('[data-modeling-boolean-run]')).toBeNull();
    expect(drawer?.querySelector('[data-modeling-hollow-run]')).toBeNull();

    // Close drawer with close button
    const closeBtn = drawer?.querySelector('[data-action="close-tool-drawer"]') as HTMLButtonElement;
    await act(async () => {
      closeBtn.click();
    });
    expect(container.querySelector("[data-tool-drawer]")).toBeNull();

    // Switch editor to Voxel via EditorTopBar
    const voxelSwitch = container.querySelector('[data-editor-switch="voxel"]') as HTMLButtonElement;
    await act(async () => {
      voxelSwitch.click();
    });
    expect(app.getSnapshot().activeEditor).toBe("voxel");
  });

  it("renders AddMenuPopover via Portal into document.body so Scene Tree overflow never clips it", async () => {
    const { SceneTreePanel } = await import("../src/editors/mesh/SceneTreePanel");
    const store = createSceneStore(createMockScene());
    const app = new AppState();
    const container = document.createElement("div");
    document.body.appendChild(container);
    let root: Root;

    await act(async () => {
      root = createRoot(container);
      root.render(
        createElement(
          SceneProvider,
          { store },
          createElement(SceneTreePanel, {
            app,
            onLoad: vi.fn(),
            onCancelLoad: vi.fn(),
            onLoadPhantom: vi.fn(),
            onLoadSample: vi.fn(),
            onLoadDemo: vi.fn(),
            onFocus: vi.fn(),
          }),
        ),
      );
    });
    cleanups.push(async () => {
      await act(async () => root.unmount());
      container.remove();
      store.dispose();
    });

    const addBtn = container.querySelector('[data-action="scene-add-menu"]') as HTMLButtonElement;
    await act(async () => {
      addBtn.click();
    });

    const popoverInContainer = container.querySelector("[data-add-popover]");
    const popoverInBody = document.body.querySelector("[data-add-popover]");
    expect(popoverInContainer).toBeNull();
    expect(popoverInBody).not.toBeNull();
  });

  it("splits Inspect into 4 focused tool tiles and scopes InspectPanel controls by focus prop", async () => {
    const { InspectPanel } = await import("../src/features/inspect/ui/InspectPanel");
    const mockScene = {
      ...createMockScene(),
      onChanges: () => () => {},
      views: () => ({
        positions: () => new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
        indices: () => new Uint32Array([0, 1, 2]),
        bounds: () => ({ min: [0, 0, 0], max: [1, 1, 1] }),
      }),
      coloring: () => undefined,
      sectionPlane: () => null,
      clipBox: () => null,
    } as unknown as Scene;
    const store = createSceneStore(mockScene);
    const app = new AppState();
    app.setActiveTab("inspect");

    const container = document.createElement("div");
    document.body.appendChild(container);
    let root: Root;

    await act(async () => {
      root = createRoot(container);
      root.render(
        createElement(
          SceneProvider,
          { store },
          createElement(
            "div",
            null,
            createElement(MeshToolStrip, { app }),
            createElement(InspectPanel, { app, scene: mockScene, focus: "measure" }),
          ),
        ),
      );
    });
    cleanups.push(async () => {
      await act(async () => root.unmount());
      container.remove();
      store.dispose();
    });

    // All 4 inspect sub-tools exist in centered MeshToolStrip
    expect(container.querySelector('[data-tool-btn="inspect"]')).not.toBeNull();
    expect(container.querySelector('[data-tool-btn="inspectSection"]')).not.toBeNull();
    expect(container.querySelector('[data-tool-btn="inspectMaps"]')).not.toBeNull();
    expect(container.querySelector('[data-tool-btn="inspectMetrology"]')).not.toBeNull();

    // Clicking Section & Clip switches activeTool cleanly
    const secBtn = container.querySelector('[data-tool-btn="inspectSection"]') as HTMLButtonElement;
    await act(async () => {
      secBtn.click();
    });
    expect(app.getSnapshot().activeTool).toBe("inspectSection");

    // Focused Measure view shows ruler/angle/query cards without Primitive Fit or Contour Slices clutter
    expect(container.querySelector('[data-action="inspect-ruler"]')).not.toBeNull();
    expect(container.querySelector('[data-action="inspect-angle"]')).not.toBeNull();
    expect(container.querySelector('[data-action="inspect-query"]')).not.toBeNull();
    expect(container.querySelector('[data-action="inspect-section"]')).toBeNull();
    expect(container.querySelector("[data-inspect-primitive-fit]")).toBeNull();
    expect(container.querySelector("[data-inspect-contours]")).toBeNull();
  });
});
