// @vitest-environment jsdom
import type { MeshHandle, Scene } from "fast-mesh-wasm";
import { SceneProvider } from "fast-mesh-wasm/react";
import { createSceneStore } from "fast-mesh-wasm/store";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Engine } from "../src/engine/types";
import { Editor } from "../src/editor-core";
import { EditorProvider } from "../src/editor-core/react";
import { MeshToolStrip } from "../src/editors/mesh/MeshToolStrip";
import { ToolDrawer } from "../src/editors/mesh/ToolDrawer";
import type { Loader } from "../src/io/loader";
import { clearEditorsForTest, type EditorContextProps } from "../src/shell/editors/registry";
import { EditorTopBar } from "../src/shell/ui/EditorTopBar";
import { createTestEditor } from "./helpers/editor-harness";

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
    matrix4: () => new Float64Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
    onChanges: () => () => {},
    onHistory: () => () => {},
    onPermanent: () => () => {},
    historyBudget: () => 0,
    setHistoryBudget: () => {},
    canUndo: () => false,
    canRedo: () => false,
    undo: () => [],
    redo: () => [],
    beginStep: () => {},
    endStep: () => {},
    cancelStep: () => {},
    clearHistory: () => {},
    recordEntry: () => {},
  } as unknown as Scene;
}

function makeCtx(editor: Editor, store = createSceneStore(createMockScene())): EditorContextProps {
  return {
    editor,
    engine: { mode: "local", scene: store.scene, threads: () => 1, isolated: false } as unknown as Engine,
    loader: {} as Loader,
    files: {
      loadFiles: vi.fn(),
      cancelLoad: vi.fn(),
      loadPhantom: vi.fn(),
      loadSample: vi.fn(),
      loadDemo: vi.fn(),
    },
    onOpenHelp: vi.fn(),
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
    const { editor, dispose } = createTestEditor({ store, followStore: false, trackHistory: false });
    cleanups.push(dispose);
    editor.document.addMesh(store, {
      name: "PartA",
      positions: Float64Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      indices: Uint32Array.from([0, 1, 2]),
      center: [0, 0, 0],
      radius: 1,
      volumeId: null,
      preset: null,
    });

    const ctx = makeCtx(editor, store);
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
            EditorProvider,
            { editor: ctx.editor },
            createElement(
              "div",
              null,
              createElement(EditorTopBar, ctx),
              createElement(MeshToolStrip, {}),
              createElement(ToolDrawer, ctx),
            ),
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
    expect(editor.view.getSnapshot().activeEditor).toBe("voxel");
  });

  it("renders AddMenuPopover via Portal into document.body so Scene Tree overflow never clips it", async () => {
    const { SceneTreePanel } = await import("../src/editors/mesh/SceneTreePanel");
    const store = createSceneStore(createMockScene());
    const { editor } = createTestEditor({ store, followStore: false, trackHistory: false  });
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
            EditorProvider,
            { editor },
            createElement(SceneTreePanel, {onLoad: vi.fn(),
              onCancelLoad: vi.fn(),
              onLoadPhantom: vi.fn(),
              onLoadSample: vi.fn(),
              onLoadDemo: vi.fn(),
              onFocus: vi.fn(),
            }),
          ),
        ),
      );
    });
    cleanups.push(async () => {
      await act(async () => root.unmount());
      container.remove();
      editor.dispose();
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
    const { editor } = createTestEditor({ store, followStore: false, trackHistory: false  });
    editor.view.setActiveTab("inspect");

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
            EditorProvider,
            { editor },
            createElement(
              "div",
              null,
              createElement(MeshToolStrip, {}),
              createElement(InspectPanel, { scene: mockScene, focus: "measure" }),
            ),
          ),
        ),
      );
    });
    cleanups.push(async () => {
      await act(async () => root.unmount());
      container.remove();
      editor.dispose();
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
    expect(editor.toolbox.getSnapshot().tool).toBe("inspectSection");

    // Focused Measure view shows ruler/angle/query cards without Primitive Fit or Contour Slices clutter
    expect(container.querySelector('[data-action="inspect-ruler"]')).not.toBeNull();
    expect(container.querySelector('[data-action="inspect-angle"]')).not.toBeNull();
    expect(container.querySelector('[data-action="inspect-query"]')).not.toBeNull();
    expect(container.querySelector('[data-action="inspect-section"]')).toBeNull();
    expect(container.querySelector("[data-inspect-primitive-fit]")).toBeNull();
    expect(container.querySelector("[data-inspect-contours]")).toBeNull();
  });

  it("toggles Simple Mode and exposes one-click Repair strip actions in Full Mode", async () => {
    clearEditorsForTest();
    const regMod = await import("../src/shell/editors/registry");
    const { MeshEditorWorkspace } = await import("../src/editors/mesh/MeshEditor");
    const { MeshTopTools } = await import("../src/editors/mesh/MeshToolStrip");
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

    const store = createSceneStore(createMockScene());
    const { editor, dispose } = createTestEditor({ store, followStore: false, trackHistory: false });
    cleanups.push(dispose);
    editor.document.addMesh(store, {
      name: "PartA",
      positions: Float64Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      indices: Uint32Array.from([0, 1, 2]),
      center: [0, 0, 0],
      radius: 1,
      volumeId: null,
      preset: null,
    });

    const ctx = makeCtx(editor, store);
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
            EditorProvider,
            { editor: ctx.editor },
            createElement("div", null, createElement(EditorTopBar, ctx), createElement(MeshToolStrip, {})),
          ),
        ),
      );
    });
    cleanups.push(async () => {
      await act(async () => root.unmount());
      container.remove();
      store.dispose();
    });

    // Repair tab in Full Mode shows Mesh Healer + 4 one-click repair buttons
    const repairTab = container.querySelector('[data-ribbon-tab="repair"]') as HTMLButtonElement;
    await act(async () => {
      repairTab.click();
    });
    expect(container.querySelector('[data-action="quick-repair-auto"]')).not.toBeNull();
    expect(container.querySelector('[data-action="quick-repair-holes"]')).not.toBeNull();
    expect(container.querySelector('[data-action="quick-repair-orient"]')).not.toBeNull();
    expect(container.querySelector('[data-action="quick-repair-manifold"]')).not.toBeNull();

    // Toggle Simple Mode -> single quick strip with essential tools
    const simpleBtn = container.querySelector('[data-action="toggle-simple-mode"]') as HTMLButtonElement;
    await act(async () => {
      simpleBtn.click();
    });
    expect(editor.view.getSnapshot().simpleMode).toBe(true);
    expect(container.querySelector('[data-simple-banner]')).not.toBeNull();
    expect(container.querySelector('[data-mesh-toolstrip="simple"]')).not.toBeNull();
    expect(container.querySelector('[data-tool-btn="planeCut"]')).not.toBeNull();
    expect(container.querySelector('[data-tool-btn="sculpt"]')).not.toBeNull();
    expect(container.querySelector('[data-tool-btn="export"]')).not.toBeNull();

    // Toggle back to Full Mode
    await act(async () => {
      simpleBtn.click();
    });
    expect(editor.view.getSnapshot().simpleMode).toBe(false);
    expect(container.querySelector('[data-ribbon-tab="edit"]')).not.toBeNull();
  });

  it("supports ViewportContextMenu for mesh and empty viewport and blocks Escape bubbling", async () => {
    const { ViewportContextMenu } = await import("../src/editors/mesh/ViewportContextMenu");
    const store = createSceneStore(createMockScene());
    const { editor } = createTestEditor({ store, followStore: false, trackHistory: false  });
    const item = editor.document.addMesh(store, {
      name: "Crown.stl",
      positions: Float64Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      indices: Uint32Array.from([0, 1, 2]),
      center: [0, 0, 0],
      radius: 1,
      volumeId: null,
      preset: null,
    });

    const onClose = vi.fn();
    const onOpenTool = vi.fn();
    const onSetMode = vi.fn();
    const windowEscSpy = vi.fn();
    window.addEventListener("keydown", windowEscSpy);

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
            EditorProvider,
            { editor },
            createElement(ViewportContextMenu, {anchor: { x: 200, y: 200 },
              targets: [item],
              mode: "translate",
              wireframe: false,
              ortho: false,
              shadingMode: "smooth",
              hasHidden: false,
              isIsolated: false,
              onSetMode,
              onOpenTool,
              onCreateAnalyzeGroup: vi.fn(),
              onOpenBoolean: vi.fn(),
              onFocus: vi.fn(),
              onIsolate: vi.fn(),
              onShowAll: vi.fn(),
              onHide: vi.fn(),
              onToggleLocked: vi.fn(),
              onDuplicate: vi.fn(),
              onMirror: vi.fn(),
              onRemove: vi.fn(),
              onResetView: vi.fn(),
              onClose,
            }),
          ),
        ),
      );
    });
    cleanups.push(async () => {
      window.removeEventListener("keydown", windowEscSpy);
      await act(async () => root.unmount());
      container.remove();
      editor.dispose();
      store.dispose();
    });

    expect(document.body.querySelector('[data-panel="viewport-context-menu"]')).not.toBeNull();
    const sculptAction = document.body.querySelector('[data-action="vp-ctx-sculpt"]') as HTMLButtonElement;
    expect(sculptAction).not.toBeNull();
    await act(async () => {
      sculptAction.click();
    });
    expect(onOpenTool).toHaveBeenCalledWith("sculpt");
    expect(onClose).toHaveBeenCalledTimes(1);

    // Escape closes context menu without bubbling to window-level selection clear
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(windowEscSpy).not.toHaveBeenCalled();
  });

  it("renames a mesh inline via SceneTreePanel right-click menu and isolates/restores hidden meshes", async () => {
    const { SceneTreePanel } = await import("../src/editors/mesh/SceneTreePanel");
    const store = createSceneStore(createMockScene());
    const { editor } = createTestEditor({ store, followStore: false, trackHistory: false  });
    editor.document.addMesh(store, {
      name: "MeshA",
      positions: Float64Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      indices: Uint32Array.from([0, 1, 2]),
      center: [0, 0, 0],
      radius: 1,
      volumeId: null,
      preset: null,
    });
    editor.document.addMesh(store, {
      name: "MeshB",
      positions: Float64Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      indices: Uint32Array.from([0, 1, 2]),
      center: [0, 0, 0],
      radius: 1,
      volumeId: null,
      preset: null,
    });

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
            EditorProvider,
            { editor },
            createElement(SceneTreePanel, {onLoad: vi.fn(),
              onCancelLoad: vi.fn(),
              onLoadPhantom: vi.fn(),
              onLoadSample: vi.fn(),
              onLoadDemo: vi.fn(),
              onFocus: vi.fn(),
            }),
          ),
        ),
      );
    });
    cleanups.push(async () => {
      await act(async () => root.unmount());
      container.remove();
      editor.dispose();
      store.dispose();
    });

    const rowA = container.querySelector('[data-mesh="MeshA"]') as HTMLLIElement;
    await act(async () => {
      rowA.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 80, clientY: 120 }));
    });
    const isolateBtn = document.body.querySelector('[data-action="ctx-isolate"]') as HTMLButtonElement;
    expect(isolateBtn).not.toBeNull();
    await act(async () => {
      isolateBtn.click();
    });
    expect(container.querySelector('[data-panel="scene-hidden-banner"]')).not.toBeNull();

    const showAllBtn = container.querySelector('[data-action="scene-show-all"]') as HTMLButtonElement;
    await act(async () => {
      showAllBtn.click();
    });
    expect(container.querySelector('[data-panel="scene-hidden-banner"]')).toBeNull();

    // Right-click -> Rename -> commit new name
    await act(async () => {
      rowA.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 80, clientY: 120 }));
    });
    const renameBtn = document.body.querySelector('[data-action="ctx-rename"]') as HTMLButtonElement;
    expect(renameBtn).not.toBeNull();
    await act(async () => {
      renameBtn.click();
    });
    const input = container.querySelector('[data-scene-rename-input]') as HTMLInputElement;
    expect(input).not.toBeNull();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "UpperArch");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(editor.document.getSnapshot().items[0].name).toBe("UpperArch");
  });

  it("shows Sculpt Quick Controls in ViewportContextMenu when sculpting is armed and updates brush/topology/exit", async () => {
    const { ViewportContextMenu } = await import("../src/editors/mesh/ViewportContextMenu");
    const { sculptBrush } = await import("../src/features/sculpt/ux/sculpt");
    const store = createSceneStore(createMockScene());
    const { editor } = createTestEditor({ store, followStore: false, trackHistory: false  });
    const item = editor.document.addMesh(store, {
      name: "ClayBall",
      positions: Float64Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      indices: Uint32Array.from([0, 1, 2]),
      center: [0, 0, 0],
      radius: 2,
      volumeId: null,
      preset: null,
    });
    editor.toolState.setSculpt(sculptBrush("inflate", item.mesh, 0.24, 0.4, "smooth"));

    const container = document.createElement("div");
    document.body.appendChild(container);
    let root: Root;
    const onClose = vi.fn();

    await act(async () => {
      root = createRoot(container);
      root.render(
        createElement(
          SceneProvider,
          { store },
          createElement(
            EditorProvider,
            { editor },
            createElement(ViewportContextMenu, {anchor: { x: 200, y: 200 },
              targets: [item],
              mode: "translate",
              wireframe: false,
              ortho: false,
              shadingMode: "smooth",
              hasHidden: false,
              isIsolated: false,
              onSetMode: vi.fn(),
              onOpenTool: vi.fn(),
              onCreateAnalyzeGroup: vi.fn(),
              onOpenBoolean: vi.fn(),
              onFocus: vi.fn(),
              onIsolate: vi.fn(),
              onShowAll: vi.fn(),
              onHide: vi.fn(),
              onToggleLocked: vi.fn(),
              onDuplicate: vi.fn(),
              onMirror: vi.fn(),
              onRemove: vi.fn(),
              onResetView: vi.fn(),
              onClose,
            }),
          ),
        ),
      );
    });
    cleanups.push(async () => {
      await act(async () => root.unmount());
      container.remove();
      editor.dispose();
      store.dispose();
    });

    expect(document.body.querySelector("[data-ctx-sculpt-block]")).not.toBeNull();

    // Switch brush to Smooth
    const smoothBtn = document.body.querySelector('[data-action="vp-ctx-sculpt-brush-smooth"]') as HTMLButtonElement;
    expect(smoothBtn).not.toBeNull();
    await act(async () => smoothBtn.click());
    expect(editor.toolState.getSnapshot().sculpt?.tool).toBe("smooth");
    expect(editor.toolState.getSnapshot().sculpt?.op).toBe("smooth");

    // Switch radius preset to XL (0.5 * radius 2 = 1.0)
    const xlBtn = document.body.querySelector('[data-action="vp-ctx-sculpt-radius-xl"]') as HTMLButtonElement;
    await act(async () => xlBtn.click());
    expect(editor.toolState.getSnapshot().sculpt?.radius).toBeCloseTo(1, 3);

    // Switch topology to Dyntopo
    const dyntopoBtn = document.body.querySelector('[data-action="vp-ctx-sculpt-topo-dyntopo"]') as HTMLButtonElement;
    await act(async () => dyntopoBtn.click());
    expect(editor.toolState.getSnapshot().sculptDyntopo).toBe(true);

    // Exit Sculpt disarms brush and emits toast
    const exitBtn = document.body.querySelector('[data-action="vp-ctx-sculpt-exit"]') as HTMLButtonElement;
    await act(async () => exitBtn.click());
    expect(editor.toolState.getSnapshot().sculpt).toBeNull();
    expect(editor.view.getSnapshot().toast?.message).toContain("Exited Sculpt");
  });

  it("manages transient toasts and auto-reveals rightVisible when opening a tool", () => {
    const { editor, dispose } = createTestEditor();
    cleanups.push(dispose);
    editor.view.showToast("Auto Heal applied", "success");
    const t = editor.view.getSnapshot().toast;
    expect(t?.message).toBe("Auto Heal applied");
    expect(t?.kind).toBe("success");

    // Mismatched id does not clear newer toast
    editor.view.clearToast((t?.id ?? 0) + 99);
    expect(editor.view.getSnapshot().toast).not.toBeNull();
    editor.view.clearToast(t?.id);
    expect(editor.view.getSnapshot().toast).toBeNull();

    // Hiding right panel then opening a tool reveals it again
    editor.openTool("repair");
    editor.view.setRightVisible(false);
    expect(editor.view.getSnapshot().rightVisible).toBe(false);
    editor.openTool("boolean");
    expect(editor.toolbox.getSnapshot().tool).toBe("boolean");
    expect(editor.view.getSnapshot().rightVisible).toBe(true);
  });

  it("gates SceneTreePanel Show All, Isolate, hidden-banner, and group solo on runner.busy", async () => {
    const { SceneTreePanel } = await import("../src/editors/mesh/SceneTreePanel");
    class MockMeshHandle {
      constructor(public readonly __mesh: number) {}
    }
    let nextId = 0;
    const mockScene = {
      ...createMockScene(),
      addMesh: () => new MockMeshHandle(++nextId) as unknown as MeshHandle,
    } as unknown as Scene;
    const store = createSceneStore(mockScene);
    const { editor } = createTestEditor({ store, followStore: false, trackHistory: false });
    const a = editor.document.addMesh(store, {
      name: "PartA",
      positions: Float64Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      indices: Uint32Array.from([0, 1, 2]),
      center: [0, 0, 0],
      radius: 1,
      volumeId: null,
      preset: null,
    });
    const b = editor.document.addMesh(store, {
      name: "PartB",
      positions: Float64Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      indices: Uint32Array.from([0, 1, 2]),
      center: [0, 0, 0],
      radius: 1,
      volumeId: null,
      preset: null,
    });
    store.select(a.mesh);
    store.setDisplay(b.mesh, { visible: false });
    const groupId = editor.document.createAnalyzeGroup([a.mesh, b.mesh], "Pair");
    expect(groupId).not.toBeNull();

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
            EditorProvider,
            { editor },
            createElement(SceneTreePanel, {
              onLoad: vi.fn(),
              onCancelLoad: vi.fn(),
              onLoadPhantom: vi.fn(),
              onLoadSample: vi.fn(),
              onLoadDemo: vi.fn(),
              onFocus: vi.fn(),
            }),
          ),
        ),
      );
    });

    let release!: () => void;
    const pending = editor.runner.run({ label: "Hold" }, () => new Promise<void>((r) => { release = r; }));
    await act(async () => Promise.resolve());

    const showAllBtn = container.querySelector('button[title="Show all meshes"]') as HTMLButtonElement;
    const isolateBtn = container.querySelector('button[title="Isolate (Solo) selected mesh"]') as HTMLButtonElement;
    const bannerShowAllBtn = container.querySelector('[data-action="scene-show-all"]') as HTMLButtonElement;
    const groupSoloBtn = container.querySelector(`[data-action="group-solo-${groupId}"]`) as HTMLButtonElement;

    expect(showAllBtn.disabled).toBe(true);
    expect(isolateBtn.disabled).toBe(true);
    expect(bannerShowAllBtn.disabled).toBe(true);

    // Group solo click while busy must not desync soloGroupId or visibility.
    await act(async () => {
      groupSoloBtn.click();
    });
    expect(groupSoloBtn.getAttribute("aria-pressed")).toBe("false");
    expect(store.getSnapshot().meshes.get(b.mesh)?.desired.visible).toBe(false);

    release();
    await act(async () => {
      await pending;
    });
    expect(showAllBtn.disabled).toBe(false);
    expect(isolateBtn.disabled).toBe(false);
    expect(bannerShowAllBtn.disabled).toBe(false);

    await act(async () => root.unmount());
    container.remove();
    editor.dispose();
    store.dispose();
  });
});
