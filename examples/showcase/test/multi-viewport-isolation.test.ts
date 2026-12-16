// Verifies true multi-viewport isolation: two independent `Editor` +
// `ThreeViewportAdapter` + `ViewportRuntime` instances coexist simultaneously
// with zero state, selection, pointer, material, or cleanup cross-talk.
import { init, Scene } from "fast-mesh-wasm";
import { createSceneStore } from "fast-mesh-wasm/store";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { AppState } from "../src/app/state/app-state";
import { Editor } from "../src/editor-core";
import { getSliceQuads, setSliceQuads, SLICE_QUADS_SLOT } from "../src/features/ct/ux/slice-quads-slot";
import { ThreeViewportAdapter } from "../src/viewport/ux/three-viewport-adapter";

const TRI_POS = new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
const TRI_IDX = new Uint32Array([0, 1, 2]);

beforeAll(async () => {
  await init();
});

function createInstance() {
  const rawScene = new Scene();
  const store = createSceneStore(rawScene);
  const state = new AppState();
  const editor = new Editor({ store, state });
  const adapter = new ThreeViewportAdapter({ app: state, editor, ownMaterials: true });
  editor.scene.attach(adapter);
  return { rawScene, store, state, editor, adapter };
}

describe("Multi-viewport isolation", () => {
  it("isolates selection, pointer dragging, tool sessions, materials, and cleanup between two concurrent Editors", () => {
    const a = createInstance();
    const b = createInstance();

    expect(a.adapter.runtime).not.toBe(b.adapter.runtime);
    expect(a.adapter.materials).not.toBe(b.adapter.materials);

    const meshA = a.store.addMesh(TRI_POS, TRI_IDX);
    const itemA = a.state.listMesh(meshA, { name: "LeftMesh", triangles: 1, center: [0, 0, 0], radius: 1 });
    const meshB = b.store.addMesh(TRI_POS, TRI_IDX);
    const itemB = b.state.listMesh(meshB, { name: "RightMesh", triangles: 1, center: [0, 0, 0], radius: 1 });

    // Selection & tool sessions stay isolated
    a.editor.select(meshA);
    a.editor.openTool("segmentCut");
    expect(a.store.getSnapshot().selection).toBe(meshA);
    expect(b.store.getSnapshot().selection).toBeNull();
    expect(a.editor.tools.activeId).toBe("segmentCut");
    expect(b.editor.tools.activeId).toBeNull();

    // Dragging in viewport A's runtime only notifies Editor A's pointer router
    a.adapter.runtime.setDragging(true);
    expect(a.editor.pointer.dragging).toBe(true);
    expect(b.editor.pointer.dragging).toBe(false);

    // Materials & overlay cleanup stay isolated
    const matA = a.adapter.materials.ensure(itemA);
    const matB = b.adapter.materials.ensure(itemB);
    expect(matA).not.toBe(matB);

    const cleanupA = vi.fn();
    const cleanupB = vi.fn();
    a.editor.scene.cleanup.trackOverlay(cleanupA, { meshes: [meshA] });
    b.editor.scene.cleanup.trackOverlay(cleanupB, { meshes: [meshB] });

    // Disposing Editor A releases A's overlays & materials without affecting B
    a.editor.dispose();
    expect(cleanupA).toHaveBeenCalledTimes(1);
    expect(cleanupB).toHaveBeenCalledTimes(0);
    expect(b.editor.disposed).toBe(false);
    expect(b.adapter.materials.get(meshB)).toBe(matB);

    b.editor.dispose();
    expect(cleanupB).toHaveBeenCalledTimes(1);
  });

  it("isolates extension slots and SLICE_QUADS_SLOT across independent ViewportRuntimes and clears on dispose", () => {
    const a = createInstance();
    const b = createInstance();

    const CUSTOM_SLOT = Symbol("custom");
    a.adapter.runtime.setExtension(CUSTOM_SLOT, { tag: "A" });
    b.adapter.runtime.setExtension(CUSTOM_SLOT, { tag: "B" });
    expect(a.adapter.runtime.getExtension<{ tag: string }>(CUSTOM_SLOT)).toEqual({ tag: "A" });
    expect(b.adapter.runtime.getExtension<{ tag: string }>(CUSTOM_SLOT)).toEqual({ tag: "B" });

    a.adapter.runtime.setExtension(CUSTOM_SLOT, null);
    expect(a.adapter.runtime.getExtension(CUSTOM_SLOT)).toBeNull();
    expect(b.adapter.runtime.getExtension<{ tag: string }>(CUSTOM_SLOT)).toEqual({ tag: "B" });

    const fakeQuads = { id: "quads-a" } as never;
    setSliceQuads(a.adapter.runtime, fakeQuads);
    expect(getSliceQuads(a.adapter.runtime)).toBe(fakeQuads);
    expect(a.adapter.runtime.getExtension(SLICE_QUADS_SLOT)).toBe(fakeQuads);
    expect(getSliceQuads(b.adapter.runtime)).toBeNull();

    a.editor.dispose();
    expect(getSliceQuads(a.adapter.runtime)).toBeNull();
    expect(b.adapter.runtime.getExtension<{ tag: string }>(CUSTOM_SLOT)).toEqual({ tag: "B" });

    b.editor.dispose();
    expect(b.adapter.runtime.getExtension(CUSTOM_SLOT)).toBeNull();
  });
});
