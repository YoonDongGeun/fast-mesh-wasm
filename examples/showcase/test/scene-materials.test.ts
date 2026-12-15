// Unit tests for #308: headless AppState (zero THREE.Material on Item),
// MeshMaterialCache lifecycle/colour sync, and SceneMeta / ViewPrefs / ToolState slices.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { MeshHandle } from "fast-mesh-wasm";
import { createSceneStore, type SceneStore } from "fast-mesh-wasm/store";
import * as THREE from "three";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { init, Scene } from "../../../packages/fast-mesh-wasm/dist/web.js";
import { AppState } from "../src/app/state/app-state";
import { applySettings, settingsSnapshot } from "../src/app/state/view-prefs-slice";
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

function addTetra(store: SceneStore, app: AppState, name: string, x = 0) {
  return app.addMesh(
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

describe("AppState headless Item & MeshMaterialCache (#308)", () => {
  it("stores no THREE.Material on Item and runs headlessly", () => {
    const app = new AppState();
    const mesh = 101 as unknown as MeshHandle;
    const item = app.listMesh(mesh, {
      name: "HeadlessMesh",
      triangles: 4,
      center: [0, 0, 0],
      radius: 1,
    });

    expect("material" in item).toBe(false);
    expect(typeof item.color).toBe("number");

    app.setItemColor(mesh, 0x336699);
    const updated = app.getSnapshot().items[0];
    expect(updated).not.toBe(item);
    expect(updated.color).toBe(0x336699);
    expect("material" in updated).toBe(false);
  });

  it("lazily creates, recolours, preserves temporary overrides, disposes, and recreates materials on restore", () => {
    const scene = new Scene();
    const store = createSceneStore(scene);
    const app = new AppState();
    cleanups.push(app.follow(store), () => {
      store.dispose();
      scene.free();
    });

    const materials = getMeshMaterialCache(app);
    expect(getMeshMaterialCache(app)).toBe(materials);
    expect(getMeshMaterialCache(new AppState())).not.toBe(materials);

    const a = addTetra(store, app, "A", 0);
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

    // Updating item.color via AppState syncs the material automatically
    app.setItemColor(a.mesh, 0x22cc88);
    expect(matA.color.getHex()).toBe(0x22cc88);

    // Temporary viewport override (like test-hook meshColor) is NOT clobbered by unrelated updates
    matA.color.setHex(0xff00ff);
    const b = addTetra(store, app, "B", 3);
    store.commitFrame();
    expect(matA.color.getHex()).toBe(0xff00ff);

    // Explicit base color change via AppState does sync through
    app.setItemColor(a.mesh, 0x112233);
    expect(matA.color.getHex()).toBe(0x112233);

    // Clipping planes are cleared and material is disposed when mesh is removed
    const matB = materials.ensure(b);
    setSectionClip(matB, new THREE.Plane(new THREE.Vector3(0, 1, 0), 0));
    expect(matB.clippingPlanes).toHaveLength(1);
    const disposed = vi.fn();
    matB.addEventListener("dispose", disposed);

    app.removeMesh(store, b, { undoable: true });
    store.commitFrame();
    expect(disposed).toHaveBeenCalledTimes(1);
    expect(matB.clippingPlanes).toBeNull();
    expect(materials.get(b.mesh)).toBeUndefined();

    // Undo restores the item; ensure() allocates a fresh material with its preserved colour
    store.undo();
    const restoredB = app.getSnapshot().items.find((it) => it.mesh === b.mesh)!;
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

describe("AppState domain slices (#308)", () => {
  it("SceneMeta slice manages items, collision, groups, jobs, and history stack", () => {
    const app = new AppState();
    const m1 = 1 as unknown as MeshHandle;
    const m2 = 2 as unknown as MeshHandle;
    app.listMesh(m1, { name: "Alpha", triangles: 10, center: [0, 0, 0], radius: 1 });
    app.listMesh(m2, { name: "Beta", triangles: 20, center: [2, 0, 0], radius: 1 });

    // Auto-picked first two meshes into collision pair & contact group
    expect(app.getSnapshot().collision).toEqual({ a: m1, b: m2 });
    expect(app.getSnapshot().group.members).toEqual([m1, m2]);

    app.renameMesh(m1, "  Alpha Renamed  ");
    app.setMeshLocked(m1, true);
    app.setMeshShadingOverride(m1, "matcap");
    expect(app.getSnapshot().items[0]).toMatchObject({
      name: "Alpha Renamed",
      locked: true,
      shadingOverride: "matcap",
    });

    app.toggleCheck(m1, true);
    app.toggleCheck(m2, true);
    app.createGroup("Pair");
    expect(app.getSnapshot().meshGroups).toHaveLength(1);
    expect(app.getSnapshot().meshGroups[0].name).toBe("Pair");

    const analyzeId = app.createAnalyzeGroup([m1, m2], "Contacts");
    expect(analyzeId).not.toBeNull();
    expect(app.getSnapshot().meshGroups.find((g) => g.id === analyzeId)?.colored).toBe(true);

    app.pushHistoryStep("Step 1", "detail");
    app.pushHistoryStep("Step 2");
    expect(app.getSnapshot().historyStack.steps).toHaveLength(2);
    expect(app.getSnapshot().historyStack.cursor).toBe(2);
    app.moveHistoryCursor(-1);
    expect(app.getSnapshot().historyStack.cursor).toBe(1);
    app.resetHistoryStack();
    expect(app.getSnapshot().historyStack).toEqual({ steps: [], cursor: 0 });

    app.setJob({ id: 7, name: "demo.stl", phase: "reading", progress: 0.5 });
    expect(app.getSnapshot().jobs).toHaveLength(1);
    app.dropJob(7);
    expect(app.getSnapshot().jobs).toHaveLength(0);
  });

  it("ViewPrefs slice manages display prefs, camera requests, units, and settings round-trip", () => {
    const app = new AppState();
    app.setTheme("light");
    app.setLeftWidth(9999);
    app.setRightWidth(10);
    app.setShadingMode("wireframeShaded");
    app.setWireframe(true);
    app.setWireframe(false);
    expect(app.getSnapshot().shadingMode).toBe("smooth");

    app.setCreaseAngleDeg(200);
    expect(app.getSnapshot().creaseAngleDeg).toBe(175);
    app.setCreaseAngleDeg(Number.NaN);
    expect(app.getSnapshot().creaseAngleDeg).toBe(175);

    expect(app.toggleCameraProjection()).toBe("orthographic");
    app.requestCameraPreset("top");
    app.requestCameraPreset("top");
    expect(app.getSnapshot().cameraPresetRequest).toEqual({ preset: "top", n: 2 });

    app.setUnits("in");
    expect(app.getSnapshot().units).toBe("in");
    expect(app.getSnapshot().defaultUnits).toBe("in");
    app.setProjectUnits(undefined);
    expect(app.getSnapshot().units).toBe("in");
    app.setProjectUnits("mm");
    expect(app.getSnapshot().units).toBe("mm");
    expect(app.getSnapshot().defaultUnits).toBe("in");

    app.toggleSimpleMode();
    expect(app.getSnapshot().simpleMode).toBe(true);

    const saved = settingsSnapshot(app.getSnapshot());
    expect(saved.theme).toBe("light");
    expect(saved.cameraProjection).toBe("orthographic");
    expect(saved.defaultUnits).toBe("in");

    const patch = applySettings(defaultSettings());
    expect(patch.theme).toBe("dark");
    app.resetDisplaySettings();
    expect(app.getSnapshot().theme).toBe("dark");
    expect(app.getSnapshot().cameraProjection).toBe("perspective");
  });

  it("ToolState slice manages active tool transitions, sculpt bounds, overlays, and mesh cleanup", () => {
    const scene = new Scene();
    const store = createSceneStore(scene);
    const { app, editor } = createTestEditor({ store, trackHistory: false });
    cleanups.push(
      () => editor.dispose(),
      () => {
        store.dispose();
        scene.free();
      },
    );

    const item = addTetra(store, app, "Target");
    store.commitFrame();

    app.setRightVisible(false);
    editor.openTool("planeCut");
    app.setPlaneCutPreview({ mesh: item.mesh, axis: "x", offset: 0, customNormal: [1, 0, 0] });
    editor.openTool("segmentCut");
    expect(app.getSnapshot().planeCutPreview).toBeNull();
    app.patchSegmentCut({ armed: true, mesh: item.mesh });
    app.setRightVisible(false);
    editor.openTool("repair");
    expect(app.getSnapshot().activeTool).toBe("repair");
    expect(app.getSnapshot().rightVisible).toBe(true);
    expect(app.getSnapshot().planeCutPreview).toBeNull();
    expect(app.getSnapshot().segmentCut.armed).toBe(false);

    editor.toggleTool("repair");
    expect(app.getSnapshot().activeTool).toBeNull();

    app.setSculptDyntopoDetail(5);
    expect(app.getSnapshot().sculptDyntopoDetail).toBe(2);
    app.setSculptGrabPoisson(-1);
    expect(app.getSnapshot().sculptGrabPoisson).toBe(0);
    app.setSculptFilter({ kind: "peaksOnly", threshold: 2, contrast: -1, maxAngleDeg: 250 });
    expect(app.getSnapshot().sculptFilter).toEqual({
      kind: "peaksOnly",
      threshold: 1,
      contrast: 0,
      maxAngleDeg: 180,
    });

    app.setSurfaceField({ mode: "thickness", mesh: item.mesh });
    app.focusDefect(item.mesh, [1, 2, 3], 0.5);
    app.showToast("Saved", "success");
    expect(app.getSnapshot().toast?.message).toBe("Saved");
    app.clearToast(app.getSnapshot().toast!.id);
    expect(app.getSnapshot().toast).toBeNull();

    // Removing the mesh clears tool-slice references pointing to it
    app.removeMesh(store, item, { undoable: false });
    expect(app.getSnapshot().surfaceField.mesh).toBeNull();
    expect(app.getSnapshot().surfaceField.mode).toBe("none");
    expect(app.getSnapshot().healerFocusRequest).toBeNull();
  });
});
