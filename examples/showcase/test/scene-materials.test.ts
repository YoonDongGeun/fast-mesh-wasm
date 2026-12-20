// Unit tests for #308: headless EditorDocument (zero THREE.Material on Item),
// MeshMaterialCache lifecycle/colour sync, and EditorDocument / EditorView / EditorTools slices.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { MeshHandle } from "fast-mesh-wasm";
import { createSceneStore, type SceneStore } from "fast-mesh-wasm/store";
import * as THREE from "three";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { init, Scene } from "../../../packages/fast-mesh-wasm/dist/web.js";
import type { EditorDocument } from "../src/editor-core/document/editor-document";
import { applySettings, settingsSnapshot } from "../src/editor-core/state/editor-view";
import { defaultSettings } from "../src/shared/ux/settings";
import { setSectionClip } from "../src/viewport/ux/clip-planes";
import { getMeshMaterialCache, MeshMaterialCache } from "../src/viewport/ux/mesh-material-cache";
import { createTestEditor } from "./helpers/editor-harness";

beforeAll(() =>
  init(readFileSync(resolve(__dirname, "../../../packages/fast-mesh-wasm/dist/wasm/fast_mesh_wasm_bg.wasm"))),
);

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()?.();
  }
});

function addTetra(store: SceneStore, doc: EditorDocument, name: string, x = 0) {
  return doc.addMesh(
    store,
    {
      name,
      positions: Float64Array.from([x, 0, 0, x + 1, 0, 0, x, 1, 0, x, 0, 1]),
      indices: Uint32Array.from([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]),
      center: [x + 0.5, 0.5, 0.5],
      radius: 1,
      volumeId: null,
      preset: null,
    },
    { undoable: true },
  );
}

describe("Headless Item & MeshMaterialCache (#308)", () => {
  it("stores no THREE.Material on Item and runs headlessly", () => {
    const { document: doc } = createTestEditor();
    const mesh = 101 as unknown as MeshHandle;
    const item = doc.listMesh(mesh, {
      name: "HeadlessMesh",
      triangles: 4,
      center: [0, 0, 0],
      radius: 1,
    });

    expect("material" in item).toBe(false);
    expect(typeof item.color).toBe("number");

    doc.setItemColor(mesh, 0x336699);
    const updated = doc.getSnapshot().items[0];
    expect(updated).not.toBe(item);
    expect(updated.color).toBe(0x336699);
    expect("material" in updated).toBe(false);
  });

  it("lazily creates, recolours, preserves temporary overrides, disposes, and recreates materials on restore", () => {
    const scene = new Scene();
    const store = createSceneStore(scene);
    const { editor, document: doc } = createTestEditor({ store });
    const other = createTestEditor();
    cleanups.push(
      () => editor.dispose(),
      () => other.dispose(),
      () => {
        store.dispose();
        scene.free();
      },
    );

    const materials = getMeshMaterialCache(doc);
    expect(getMeshMaterialCache(doc)).toBe(materials);
    expect(getMeshMaterialCache(other.document)).not.toBe(materials);

    const a = addTetra(store, doc, "A", 0);
    store.commitFrame();

    // Lazy creation: nothing allocated before ensure()
    expect(materials.get(a.mesh)).toBeUndefined();

    const matA = materials.ensure(a);
    expect(matA).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(matA.color.getHex()).toBe(a.color);
    expect(matA.side).toBe(THREE.DoubleSide);
    expect(matA.roughness).toBe(0.55);
    expect(materials.get(a.mesh)).toBe(matA);
    expect(materials.ensure(a)).toBe(matA);

    // Updating item.color via EditorDocument syncs the material automatically
    doc.setItemColor(a.mesh, 0x22cc88);
    expect(matA.color.getHex()).toBe(0x22cc88);

    // Temporary viewport override (like test-hook meshColor) is NOT clobbered by unrelated updates
    matA.color.setHex(0xff00ff);
    const b = addTetra(store, doc, "B", 3);
    store.commitFrame();
    expect(matA.color.getHex()).toBe(0xff00ff);

    // Explicit base color change via EditorDocument does sync through
    doc.setItemColor(a.mesh, 0x112233);
    expect(matA.color.getHex()).toBe(0x112233);

    // Clipping planes are cleared and material is disposed when mesh is removed
    const matB = materials.ensure(b);
    setSectionClip(matB, new THREE.Plane(new THREE.Vector3(0, 1, 0), 0));
    expect(matB.clippingPlanes).toHaveLength(1);
    const disposed = vi.fn();
    matB.addEventListener("dispose", disposed);

    doc.removeMesh(store, b, { undoable: true });
    store.commitFrame();
    expect(disposed).toHaveBeenCalledTimes(1);
    expect(matB.clippingPlanes).toBeNull();
    expect(materials.get(b.mesh)).toBeUndefined();

    // Undo restores the item; ensure() allocates a fresh material with its preserved colour
    store.undo();
    const restoredB = doc.getSnapshot().items.find((it) => it.mesh === b.mesh)!;
    expect(restoredB).toBeDefined();
    expect(materials.get(b.mesh)).toBeUndefined();
    const freshMatB = materials.ensure(restoredB);
    expect(freshMatB).not.toBe(matB);
    expect(freshMatB.color.getHex()).toBe(restoredB.color);
  });

  it("supports direct syncColor, disposeMesh, and disposeAll on MeshMaterialCache", () => {
    const mats = new MeshMaterialCache();
    const m1 = 1 as unknown as MeshHandle;
    const m2 = 2 as unknown as MeshHandle;
    const mat1 = mats.ensure({ mesh: m1, color: 0x111111 });
    const mat2 = mats.ensure({ mesh: m2, color: 0x222222 });
    const d1 = vi.fn();
    const d2 = vi.fn();
    mat1.addEventListener("dispose", d1);
    mat2.addEventListener("dispose", d2);

    mats.syncColor(m1, 0xabcdef);
    expect(mat1.color.getHex()).toBe(0xabcdef);

    mats.disposeMesh(m1);
    expect(d1).toHaveBeenCalledTimes(1);
    expect(mats.get(m1)).toBeUndefined();
    expect(mats.get(m2)).toBe(mat2);

    mats.disposeAll();
    expect(d2).toHaveBeenCalledTimes(1);
    expect(mats.get(m2)).toBeUndefined();
  });
});

describe("Editor domain slices (#308)", () => {
  it("EditorDocument + EditorWorkspace manage items, collision, groups, jobs, and history stack", () => {
    const { document: doc, workspace } = createTestEditor();
    const m1 = 1 as unknown as MeshHandle;
    const m2 = 2 as unknown as MeshHandle;
    doc.listMesh(m1, { name: "Alpha", triangles: 10, center: [0, 0, 0], radius: 1 });
    doc.listMesh(m2, { name: "Beta", triangles: 20, center: [2, 0, 0], radius: 1 });

    // Auto-picked first two meshes into collision pair & contact group
    expect(doc.getSnapshot().collision).toEqual({ a: m1, b: m2 });
    expect(doc.getSnapshot().group.members).toEqual([m1, m2]);

    doc.renameMesh(m1, "  Alpha Renamed  ");
    doc.setMeshLocked(m1, true);
    doc.setMeshShadingOverride(m1, "matcap");
    expect(doc.getSnapshot().items[0]).toMatchObject({
      name: "Alpha Renamed",
      locked: true,
      shadingOverride: "matcap",
    });

    doc.toggleCheck(m1, true);
    doc.toggleCheck(m2, true);
    doc.createGroup("Pair");
    expect(doc.getSnapshot().meshGroups).toHaveLength(1);
    expect(doc.getSnapshot().meshGroups[0].name).toBe("Pair");

    const analyzeId = doc.createAnalyzeGroup([m1, m2], "Contacts");
    expect(analyzeId).not.toBeNull();
    expect(doc.getSnapshot().meshGroups.find((g) => g.id === analyzeId)?.colored).toBe(true);

    workspace.pushHistoryStep("Step 1", "detail");
    workspace.pushHistoryStep("Step 2");
    expect(workspace.getSnapshot().historyStack.steps).toHaveLength(2);
    expect(workspace.getSnapshot().historyStack.cursor).toBe(2);
    workspace.moveHistoryCursor(-1);
    expect(workspace.getSnapshot().historyStack.cursor).toBe(1);
    workspace.resetHistoryStack();
    expect(workspace.getSnapshot().historyStack).toEqual({ steps: [], cursor: 0 });

    workspace.setJob({ id: 7, name: "demo.stl", phase: "reading", progress: 0.5 });
    expect(workspace.getSnapshot().jobs).toHaveLength(1);
    workspace.dropJob(7);
    expect(workspace.getSnapshot().jobs).toHaveLength(0);
  });

  it("EditorView manages display prefs, camera requests, units, and settings round-trip", () => {
    const { editor, view, toolState } = createTestEditor();
    view.setTheme("light");
    view.setLeftWidth(9999);
    view.setRightWidth(10);
    view.setShadingMode("wireframeShaded");
    view.setWireframe(true);
    view.setWireframe(false);
    expect(view.getSnapshot().shadingMode).toBe("smooth");

    view.setCreaseAngleDeg(200);
    expect(view.getSnapshot().creaseAngleDeg).toBe(175);
    view.setCreaseAngleDeg(Number.NaN);
    expect(view.getSnapshot().creaseAngleDeg).toBe(175);

    expect(view.toggleCameraProjection()).toBe("orthographic");
    view.requestCameraPreset("top");
    view.requestCameraPreset("top");
    expect(view.getSnapshot().cameraPresetRequest).toEqual({ preset: "top", n: 2 });

    view.setUnits("in");
    expect(view.getSnapshot().units).toBe("in");
    expect(view.getSnapshot().defaultUnits).toBe("in");
    view.setProjectUnits(undefined);
    expect(view.getSnapshot().units).toBe("in");
    view.setProjectUnits("mm");
    expect(view.getSnapshot().units).toBe("mm");
    expect(view.getSnapshot().defaultUnits).toBe("in");

    view.toggleSimpleMode();
    expect(view.getSnapshot().simpleMode).toBe(true);

    const saved = settingsSnapshot({ ...view.getSnapshot(), ...toolState.getSnapshot() });
    expect(saved.theme).toBe("light");
    expect(saved.cameraProjection).toBe("orthographic");
    expect(saved.defaultUnits).toBe("in");

    const patch = applySettings(defaultSettings());
    expect(patch.theme).toBe("dark");
    editor.resetDisplaySettings();
    expect(view.getSnapshot().theme).toBe("dark");
    expect(view.getSnapshot().cameraProjection).toBe("perspective");
  });

  it("EditorTools manages active tool transitions, sculpt bounds, overlays, and mesh cleanup", () => {
    const scene = new Scene();
    const store = createSceneStore(scene);
    const { editor, document: doc, view, workspace, toolState } = createTestEditor({ store, trackHistory: false });
    cleanups.push(
      () => editor.dispose(),
      () => {
        store.dispose();
        scene.free();
      },
    );

    const item = addTetra(store, doc, "Target");
    store.commitFrame();

    view.setRightVisible(false);
    editor.openTool("planeCut");
    toolState.setPlaneCutPreview({ mesh: item.mesh, axis: "x", offset: 0, customNormal: [1, 0, 0] });
    editor.openTool("segmentCut");
    expect(toolState.getSnapshot().planeCutPreview).toBeNull();
    toolState.patchSegmentCut({ armed: true, mesh: item.mesh });
    view.setRightVisible(false);
    editor.openTool("repair");
    expect(workspace.getSnapshot().activeTool).toBe("repair");
    expect(view.getSnapshot().rightVisible).toBe(true);
    expect(toolState.getSnapshot().planeCutPreview).toBeNull();
    expect(toolState.getSnapshot().segmentCut.armed).toBe(false);

    editor.toggleTool("repair");
    expect(workspace.getSnapshot().activeTool).toBeNull();

    toolState.setSculptDyntopoDetail(5);
    expect(toolState.getSnapshot().sculptDyntopoDetail).toBe(2);
    toolState.setSculptGrabPoisson(-1);
    expect(toolState.getSnapshot().sculptGrabPoisson).toBe(0);
    toolState.setSculptFilter({ kind: "peaksOnly", threshold: 2, contrast: -1, maxAngleDeg: 250 });
    expect(toolState.getSnapshot().sculptFilter).toEqual({
      kind: "peaksOnly",
      threshold: 1,
      contrast: 0,
      maxAngleDeg: 180,
    });

    doc.setSurfaceField({ mode: "thickness", mesh: item.mesh });
    toolState.focusDefect(item.mesh, [1, 2, 3], 0.5);
    workspace.showToast("Saved", "success");
    expect(workspace.getSnapshot().toast?.message).toBe("Saved");
    workspace.clearToast(workspace.getSnapshot().toast!.id);
    expect(workspace.getSnapshot().toast).toBeNull();

    // Removing the mesh clears tool-slice references pointing to it
    doc.removeMesh(store, item, { undoable: false });
    expect(doc.getSnapshot().surfaceField.mesh).toBeNull();
    expect(doc.getSnapshot().surfaceField.mode).toBe("none");
    expect(toolState.getSnapshot().healerFocusRequest).toBeNull();
  });
});
