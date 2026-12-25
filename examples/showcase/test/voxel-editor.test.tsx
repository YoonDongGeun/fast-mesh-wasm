import type { Editor } from "../src/editor-core";
import { EditorProvider } from "../src/editor-core/react";
// @vitest-environment jsdom
import type { MeshHandle, Scene } from "fast-mesh-wasm";
import { SceneProvider } from "fast-mesh-wasm/react";
import { createSceneStore } from "fast-mesh-wasm/store";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Engine } from "../src/app/App";
import type { Loader } from "../src/io/loader";
import type { VolumePayload } from "../src/io/protocol";
import { inspect } from "../src/editor-core/state/readouts";
import { VoxelEditorWorkspace, VoxelTopTools } from "../src/editors/voxel/VoxelEditor";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const cleanups: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const fn of cleanups.splice(0).reverse()) {
    await fn();
  }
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

function makePayload(volumeId: string): VolumePayload {
  const values = new Float32Array(8 * 8 * 8).fill(-500);
  values[0] = 1000;
  return {
    volumeId,
    columns: 8,
    rows: 8,
    slices: 8,
    spacing: [1, 1, 1],
    origin: [0, 0, 0],
    values,
    pseudoHu: false,
  };
}

import { createTestEditor } from "./helpers/editor-harness";

function makeContext(editor: Editor, store: ReturnType<typeof createSceneStore>, loader: Loader) {
  cleanups.push(() => editor.dispose());
  return {
    editor,
    engine: { mode: "local", scene: store.scene, threads: () => 1, isolated: false } as unknown as Engine,
    loader,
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

describe("VoxelEditorWorkspace", () => {
  it("shows quick-load cards when empty and loads sample CT on click", async () => {
    const store = createSceneStore(createMockScene());
    const { editor } = createTestEditor();
    const loader = { fetchVolume: vi.fn(), extractVolumeMesh: vi.fn() } as unknown as Loader;
    const ctx = makeContext(editor, store, loader);

    const container = document.createElement("div");
    document.body.appendChild(container);
    let root: Root;

    await act(async () => {
      root = createRoot(container);
      root.render(createElement(SceneProvider, { store }, createElement(EditorProvider, { editor }, createElement(VoxelEditorWorkspace, ctx))));
    });
    cleanups.push(async () => {
      await act(async () => root.unmount());
      container.remove();
      store.dispose();
    });

    expect(container.querySelector("[data-voxel-empty]")).not.toBeNull();
    const headBtn = container.querySelector('[data-action="voxel-quick-headsq"]') as HTMLButtonElement;
    await act(async () => {
      headBtn.click();
    });
    expect(ctx.files.loadSample).toHaveBeenCalledWith("headsq");
  });

  it("renders 2x2 MPR layout, switches layouts, steps slices by wheel, and extracts mesh to Mesh Editor", async () => {
    const store = createSceneStore(createMockScene());
    const { editor } = createTestEditor();
    editor.view.setActiveEditor("voxel");

    const volItem = editor.document.addMesh(store, {
      name: "Head CT",
      positions: Float64Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      indices: Uint32Array.from([0, 1, 2]),
      center: [0, 0, 0],
      radius: 1,
      volumeId: "vol-1",
      preset: "Bone",
    });

    const extractedItem = editor.document.addMesh(store, {
      name: "Head CT · ISO 300",
      positions: Float64Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      indices: Uint32Array.from([0, 1, 2]),
      center: [0, 0, 0],
      radius: 1,
      volumeId: null,
      preset: null,
    });

    const payload = makePayload("vol-1");
    const loader = {
      fetchVolume: vi.fn().mockResolvedValue(payload),
      extractVolumeMesh: vi.fn().mockResolvedValue([extractedItem]),
    } as unknown as Loader;

    const ctx = makeContext(editor, store, loader);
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
            createElement("div", null, createElement(VoxelTopTools, ctx), createElement(VoxelEditorWorkspace, ctx)),
          ),
        ),
      );
    });
    cleanups.push(async () => {
      await act(async () => root.unmount());
      container.remove();
      store.dispose();
    });

    // Wait a tick for fetchVolume promise resolution
    await act(async () => {
      await Promise.resolve();
    });

    expect(container.querySelector('[data-voxel-layout-view="quad"]')).not.toBeNull();
    expect(container.querySelectorAll(".voxel-pane-slice").length).toBe(3);

    // Switch layout to 3D and back to Slices
    const btn3d = container.querySelector('[data-voxel-layout="3d"]') as HTMLButtonElement;
    await act(async () => {
      btn3d.click();
    });
    expect(container.querySelector('[data-voxel-layout-view="3d"]')).not.toBeNull();

    // Wheel event on axial slice steps slice index
    const axialCanvas = container.querySelector('[data-slice="axial"] canvas') as HTMLCanvasElement;
    const beforeSlice = editor.view.getSnapshot().volumeMpr?.slices.axial ?? 0;
    await act(async () => {
      axialCanvas.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: 100 }));
    });
    expect(editor.view.getSnapshot().volumeMpr?.slices.axial).toBe(beforeSlice + 1);

    // Extract Mesh to Scene -> adds mesh and shows "Open in Mesh →" CTA
    const extractBtn = container.querySelector('[data-action="voxel-extract-mesh"]') as HTMLButtonElement;
    await act(async () => {
      extractBtn.click();
    });
    expect(loader.extractVolumeMesh).toHaveBeenCalledWith("vol-1", 300, expect.stringContaining("Head CT"));

    const goMeshBtn = container.querySelector('[data-action="voxel-go-mesh"]') as HTMLButtonElement;
    expect(goMeshBtn).not.toBeNull();
    await act(async () => {
      goMeshBtn.click();
    });
    expect(editor.view.getSnapshot().activeEditor).toBe("mesh");
  });

  it("draws a slice when something it shows has changed, and not again and again", async () => {
    let drawn = 0;
    const context = {
      fillStyle: "",
      fillRect: () => {},
      putImageData: () => {
        if (++drawn > 30) {
          throw new Error("drawn again and again");
        }
      },
    };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => context) as never);
    vi.stubGlobal("ImageData", class {});
    cleanups.push(() => void vi.unstubAllGlobals());
    const store = createSceneStore(createMockScene());
    const { editor } = createTestEditor();
    editor.view.setActiveEditor("voxel");
    editor.document.addMesh(store, {
      name: "Head CT",
      positions: Float64Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      indices: Uint32Array.from([0, 1, 2]),
      center: [0, 0, 0],
      radius: 1,
      volumeId: "vol-1",
      preset: "Bone",
    });
    const loader = { fetchVolume: vi.fn().mockResolvedValue(makePayload("vol-1")) } as unknown as Loader;
    const ctx = makeContext(editor, store, loader);
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    cleanups.push(async () => {
      await act(async () => root.unmount());
      container.remove();
      store.dispose();
    });
    const workspace = createElement(EditorProvider, { editor }, createElement(VoxelEditorWorkspace, ctx));
    await act(async () => root.render(createElement(SceneProvider, { store }, workspace)));
    expect(container.querySelectorAll(".voxel-pane-slice").length).toBe(3);
    expect(inspect.slices.ready).toBe(true);

    drawn = 0;
    const canvas = container.querySelector('[data-slice="axial"] canvas')!;
    await act(async () => void canvas.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: 100 })));
    // The other two show where it is.
    expect(drawn).toBe(3);
  });
});
