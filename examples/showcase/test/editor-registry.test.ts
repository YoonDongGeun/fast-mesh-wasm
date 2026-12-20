// @vitest-environment jsdom
import type { MeshHandle, Scene } from "fast-mesh-wasm";
import { SceneProvider } from "fast-mesh-wasm/react";
import { createSceneStore } from "fast-mesh-wasm/store";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/app/App";
import { registerBuiltinEditors } from "../src/editors/register-builtin";
import type { Engine } from "../src/engine/types";
import type { Loader } from "../src/io/loader";
import {
  clearEditorsForTest,
  type EditorDefinition,
  getEditor,
  getEditors,
  registerEditor,
  unregisterEditor,
} from "../src/shell/editors/registry";
import { createTestEditor } from "./helpers/editor-harness";

vi.mock("../src/viewport/ui/Viewport", () => ({
  Viewport: () => createElement("div", { "data-mock-viewport": "true" }),
}));
vi.mock("../src/app/ux/feature-chunks", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/app/ux/feature-chunks")>();
  return {
    ...actual,
    preloadTab: () => {},
    useFeatureChunks: () => {},
  };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const StubWorkspace = () => null;

function makeDef(id: string, order: number): EditorDefinition {
  return {
    id,
    label: id.toUpperCase(),
    shortLabel: id,
    icon: "cube",
    description: `${id} editor`,
    order,
    Workspace: StubWorkspace,
  };
}

const cleanups: (() => Promise<void> | void)[] = [];

afterEach(async () => {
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
    onPermanent: () => () => {},
    historyBudget: () => 0,
    canUndo: () => false,
    canRedo: () => false,
    views: () => ({
      positions: () => new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      indices: () => new Uint32Array([0, 1, 2]),
      normals: () => null,
      colors: () => null,
    }),
  } as unknown as Scene;
}

describe("EditorRegistry & Editor switching", () => {
  it("registers, sorts by order, looks up, and unregisters editors", () => {
    registerEditor(makeDef("voxel", 20));
    registerEditor(makeDef("mesh", 10));
    registerEditor(makeDef("pointcloud", 15));

    expect(getEditors().map((e) => e.id)).toEqual(["mesh", "pointcloud", "voxel"]);
    expect(getEditor("voxel")?.label).toBe("VOXEL");

    unregisterEditor("pointcloud");
    expect(getEditors().map((e) => e.id)).toEqual(["mesh", "voxel"]);
    expect(getEditor("pointcloud")).toBeUndefined();
  });

  it("tracks activeEditor, activeTool toggle, and clears planeCutPreview when leaving planeCut via Editor", () => {
    const { editor } = createTestEditor();
    expect(editor.workspace.getSnapshot().activeEditor).toBe("mesh");
    expect(editor.workspace.getSnapshot().activeTool).toBeNull();

    editor.workspace.setActiveEditor("voxel");
    expect(editor.workspace.getSnapshot().activeEditor).toBe("voxel");

    editor.toggleTool("planeCut");
    expect(editor.workspace.getSnapshot().activeTool).toBe("planeCut");

    editor.toolState.setPlaneCutPreview({
      mesh: {} as never,
      axis: "z",
      offset: 4,
      customNormal: [0, 0, 1],
    });
    expect(editor.toolState.getSnapshot().planeCutPreview?.offset).toBe(4);

    // Toggling the same tool closes it and clears planeCutPreview via ToolManager
    editor.toggleTool("planeCut");
    expect(editor.workspace.getSnapshot().activeTool).toBeNull();
    expect(editor.toolState.getSnapshot().planeCutPreview).toBeNull();
    editor.dispose();
  });

  it("registerBuiltinEditors is idempotent and <App /> renders both Mesh and Voxel workspaces", async () => {
    Element.prototype.scrollIntoView = () => {};
    registerBuiltinEditors();
    registerBuiltinEditors();
    expect(getEditors().map((e) => e.id)).toEqual(["mesh", "voxel"]);

    const scene = createMockScene();
    const store = createSceneStore(scene);
    const engine: Engine = { mode: "local", scene, threads: () => 1, isolated: false };
    const loader = {
      loadFiles: async () => [],
      cancelJob: () => {},
      loadPhantom: async () => [],
      loadSample: async () => [],
      loadDemo: async () => [],
    } as unknown as Loader;

    const container = document.createElement("div");
    document.body.appendChild(container);
    let root: Root;

    const { editor, dispose } = createTestEditor({ store, followStore: false, trackHistory: false });
    await act(async () => {
      root = createRoot(container);
      root.render(
        createElement(
          SceneProvider,
          { store },
          createElement(App, { engine, loader, editor }),
        ),
      );
    });
    cleanups.push(async () => {
      await act(async () => root.unmount());
      container.remove();
      dispose();
      store.dispose();
    });

    // Mesh workspace renders by default
    expect(container.querySelector("[data-mock-viewport='true']")).not.toBeNull();
    expect(container.querySelector(".mesh-toolstrip")).not.toBeNull();

    // Switching to Voxel workspace renders VoxelEditorWorkspace
    await act(async () => {
      editor.workspace.setActiveEditor("voxel");
    });
    expect(container.querySelector('[data-editor-workspace="voxel"]')).not.toBeNull();
  });
});
