// @vitest-environment jsdom
import type { MeshHandle, Scene } from "fast-mesh-wasm";
import { SceneProvider } from "fast-mesh-wasm/react";
import { createSceneStore } from "fast-mesh-wasm/store";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppState } from "../src/app/state/app-state";
import type { Engine } from "../src/app/App";
import type { Loader } from "../src/io/loader";
import type { VolumePayload } from "../src/io/protocol";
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

function makeContext(app: AppState, loader: Loader) {
  return {
    app,
    engine: { mode: "local", scene: createMockScene(), threads: () => 1, isolated: false } as unknown as Engine,
    loader,
    mode: "translate" as const,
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

describe("VoxelEditorWorkspace", () => {
  it("shows quick-load cards when empty and loads sample CT on click", async () => {
    const store = createSceneStore(createMockScene());
    const app = new AppState();
    const loader = { fetchVolume: vi.fn(), extractVolumeMesh: vi.fn() } as unknown as Loader;
    const ctx = makeContext(app, loader);

    const container = document.createElement("div");
    document.body.appendChild(container);
    let root: Root;

    await act(async () => {
      root = createRoot(container);
      root.render(createElement(SceneProvider, { store }, createElement(VoxelEditorWorkspace, ctx)));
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
    expect(ctx.onLoadSample).toHaveBeenCalledWith("headsq");
  });

  it("renders 2x2 MPR layout, switches layouts, steps slices by wheel, and extracts mesh to Mesh Editor", async () => {
    const store = createSceneStore(createMockScene());
    const app = new AppState();
    app.setActiveEditor("voxel");

    const volItem = app.addMesh(store, {
      name: "Head CT",
      positions: Float64Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      indices: Uint32Array.from([0, 1, 2]),
      center: [0, 0, 0],
      radius: 1,
      volumeId: "vol-1",
      preset: "Bone",
    });

    const extractedItem = app.addMesh(store, {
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

    const ctx = makeContext(app, loader);
    const container = document.createElement("div");
    document.body.appendChild(container);
    let root: Root;

    await act(async () => {
      root = createRoot(container);
      root.render(
        createElement(
          SceneProvider,
          { store },
          createElement("div", null, createElement(VoxelTopTools, ctx), createElement(VoxelEditorWorkspace, ctx)),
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
    const beforeSlice = app.getSnapshot().volumeMpr?.slices.axial ?? 0;
    await act(async () => {
      axialCanvas.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: 100 }));
    });
    expect(app.getSnapshot().volumeMpr?.slices.axial).toBe(beforeSlice + 1);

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
    expect(app.getSnapshot().activeEditor).toBe("mesh");
  });
});
