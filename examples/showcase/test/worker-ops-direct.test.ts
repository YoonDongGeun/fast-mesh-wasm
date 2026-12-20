import type { Editor } from "../src/editor-core";
import { createTestEditor } from "./helpers/editor-harness";
// Direct WorkerScene execution tests for boolean CSG, plane cut, and surface-field ops
// (verifies zero temporary main-thread `new Scene()` fallbacks and clean step rollback).
import {
  type CutOptions,
  type CutReport,
  type FieldHandle,
  type MeshHandle,
  Scene,
  type SceneLike,
  type SectionPlane,
} from "fast-mesh-wasm";
import { createSceneStore, type SceneStore } from "fast-mesh-wasm/store";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Item } from "../src/editor-core/state/types";
import {
  applySurfaceField,
  runBooleanCsg,
  runPlaneCut,
} from "../src/engine/workbench-ops";

function makeBoxGeometry(tx = 0): { positions: Float64Array; indices: Uint32Array } {
  const positions = Float64Array.from([
    -1 + tx, -1, -1,
    1 + tx, -1, -1,
    1 + tx, 1, -1,
    -1 + tx, 1, -1,
    -1 + tx, -1, 1,
    1 + tx, -1, 1,
    1 + tx, 1, 1,
    -1 + tx, 1, 1,
  ]);
  const indices = Uint32Array.from([
    0, 2, 1, 0, 3, 2,
    4, 5, 6, 4, 6, 7,
    0, 1, 5, 0, 5, 4,
    2, 3, 7, 2, 7, 6,
    0, 4, 7, 0, 7, 3,
    1, 2, 6, 1, 6, 5,
  ]);
  return { positions, indices };
}

function addBox(store: SceneStore, editor: Editor, name: string, tx = 0): Item {
  const { positions, indices } = makeBoxGeometry(tx);
  return editor.document.addMesh(store, {
    name,
    positions,
    indices,
    center: [tx, 0, 0],
    radius: Math.sqrt(3),
    volumeId: null,
    preset: null,
  });
}

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()?.();
  }
});

function createSpyWorkerHarness() {
  const backingScene = new Scene();
  const realStore = createSceneStore(backingScene);
  cleanups.push(() => {
    realStore.dispose();
    backingScene.free();
  });

  const stepEvents: string[] = [];
  const viewOverrides = new Map<MeshHandle, Uint32Array>();

  const booleanSpy = vi.fn(async (target: MeshHandle, _source: MeshHandle, _op: string) => {
    // Include one dead [0,0,0] slot to verify live triangle counting skips it.
    viewOverrides.set(target, Uint32Array.from([0, 1, 2, 0, 0, 0, 2, 3, 0, 4, 5, 6]));
    return target;
  });
  const cutSpy = vi.fn(async (mesh: MeshHandle, _plane: SectionPlane, _options?: CutOptions): Promise<CutReport> => {
    const removed = backingScene.addMesh(
      Float64Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      Uint32Array.from([0, 1, 2]),
    );
    return {
      kept: mesh,
      removed,
      keptTriangles: 8,
      removedTriangles: 6,
      capTriangles: 2,
    };
  });
  const removeMeshSpy = vi.fn((mesh: MeshHandle) => {
    stepEvents.push("removeMesh");
    backingScene.removeMesh(mesh);
  });

  const thicknessFieldHandle = { __field: "thickness" } as unknown as FieldHandle;
  const curvatureFieldHandle = { __field: "curvature" } as unknown as FieldHandle;

  const addThicknessFieldSpy = vi.fn(() => thicknessFieldHandle);
  const addCurvatureFieldSpy = vi.fn(() => curvatureFieldHandle);
  const fieldValuesSpy = vi.fn(async (field: FieldHandle) =>
    field === thicknessFieldHandle
      ? Float32Array.from([1.0, 2.5, 4.0])
      : Float32Array.from([-0.5, 0.25, 1.5]),
  );
  const setColoringSpy = vi.fn();
  const removeFieldSpy = vi.fn();

  const beginStepSpy = vi.fn(() => {
    stepEvents.push("beginStep");
    realStore.beginStep();
  });
  const endStepSpy = vi.fn(() => {
    stepEvents.push("endStep");
    realStore.endStep();
  });
  const cancelStepSpy = vi.fn(() => {
    stepEvents.push("cancelStep");
    realStore.cancelStep();
  });

  const workerScene = {
    status: () => ({ busy: false, pending: 0 }),
    views: (mesh: MeshHandle) => {
      const base = backingScene.views(mesh);
      const override = viewOverrides.get(mesh);
      if (!override) return base;
      return {
        ...base,
        positions: () => base.positions(),
        indices: () => override,
        colors: () => base.colors?.(),
        uvs: () => base.uvs?.(),
      };
    },
    placement: (mesh: MeshHandle) => backingScene.placement(mesh),
    matrix4: (mesh: MeshHandle) => backingScene.matrix4(mesh),
    bounds: (mesh: MeshHandle) => backingScene.bounds(mesh),
    origin: (mesh: MeshHandle) => backingScene.origin(mesh),
    onChanges: (cb: Parameters<Scene["onChanges"]>[0]) => backingScene.onChanges(cb),
    addMesh: (...args: Parameters<Scene["addMesh"]>) => backingScene.addMesh(...args),
    removeMesh: removeMeshSpy,
    repair: (...args: Parameters<Scene["repair"]>) => backingScene.repair(...args),
    edit: (...args: Parameters<Scene["edit"]>) => backingScene.edit(...args),
    setPlacement: (...args: Parameters<Scene["setPlacement"]>) => backingScene.setPlacement(...args),
    beginStep: beginStepSpy,
    endStep: endStepSpy,
    cancelStep: cancelStepSpy,
    boolean: Object.assign(booleanSpy, {
      cut: (mesh: MeshHandle, plane: SectionPlane, options?: CutOptions) => {
        stepEvents.push("boolean.cut");
        return cutSpy(mesh, plane, options);
      },
    }),
    inspect: {
      addThicknessField: addThicknessFieldSpy,
      addCurvatureField: addCurvatureFieldSpy,
      fieldValues: fieldValuesSpy,
      setColoring: setColoringSpy,
      removeField: removeFieldSpy,
    },
  } as unknown as SceneLike;

  const store = {
    scene: workerScene,
    getSnapshot: () => realStore.getSnapshot(),
    subscribe: (cb: Parameters<SceneStore["subscribe"]>[0]) => realStore.subscribe(cb),
    select: (m: MeshHandle | null) => realStore.select(m),
    addMesh: (...args: Parameters<SceneStore["addMesh"]>) => realStore.addMesh(...args),
    removeMesh: (...args: Parameters<SceneStore["removeMesh"]>) => realStore.removeMesh(...args),
    isRestorable: (mesh: MeshHandle) => realStore.isRestorable(mesh),
    beginStep: beginStepSpy,
    endStep: endStepSpy,
    cancelStep: cancelStepSpy,
    repair: (...args: Parameters<SceneStore["repair"]>) => realStore.repair(...args),
    edit: (...args: Parameters<SceneStore["edit"]>) => realStore.edit(...args),
    setPlacement: (...args: Parameters<SceneStore["setPlacement"]>) => realStore.setPlacement(...args),
    setDisplay: (...args: Parameters<SceneStore["setDisplay"]>) => realStore.setDisplay(...args),
    undo: () => realStore.undo(),
    redo: () => realStore.redo(),
    dispose: () => realStore.dispose(),
  } as unknown as SceneStore;

  const { editor } = createTestEditor();
  return {
    backingScene,
    store,
    editor,
    stepEvents,
    spies: {
      booleanSpy,
      cutSpy,
      removeMeshSpy,
      addThicknessFieldSpy,
      addCurvatureFieldSpy,
      fieldValuesSpy,
      setColoringSpy,
      removeFieldSpy,
      beginStepSpy,
      endStepSpy,
      cancelStepSpy,
    },
    handles: {
      thicknessFieldHandle,
      curvatureFieldHandle,
    },
  };
}

describe("Direct WorkerScene execution in engine/ops", () => {
  it("runBooleanCsg calls scene.boolean directly for keepOriginals true and false without temporary Scene", async () => {
    const { store, editor, spies } = createSpyWorkerHarness();
    const target = addBox(store, editor, "Target", 0);
    const source = addBox(store, editor, "Source", 0.5);

    const kept = await runBooleanCsg({
      store,
      app: editor.document,
      target,
      source,
      op: "union",
      keepOriginals: true,
    });
    expect(spies.booleanSpy).toHaveBeenCalledTimes(1);
    expect(spies.booleanSpy).toHaveBeenCalledWith(kept.mesh, source.mesh, "union");
    expect(kept.mesh).not.toBe(target.mesh);
    expect(kept.name).toBe("Target union Source");
    expect(kept.triangles).toBe(3);
    expect(editor.document.getSnapshot().items.length).toBe(3);
    expect(spies.beginStepSpy).toHaveBeenCalledTimes(1);
    expect(spies.endStepSpy).toHaveBeenCalledTimes(1);
    expect(spies.cancelStepSpy).not.toHaveBeenCalled();

    const replaced = await runBooleanCsg({
      store,
      app: editor.document,
      target,
      source,
      op: "subtract",
      keepOriginals: false,
    });
    expect(spies.booleanSpy).toHaveBeenCalledTimes(2);
    expect(spies.booleanSpy).toHaveBeenLastCalledWith(target.mesh, source.mesh, "subtract");
    expect(replaced.mesh).toBe(target.mesh);
    expect(replaced.name).toBe("Target");
    expect(replaced.triangles).toBe(3);
    expect(editor.document.getSnapshot().items.some((i) => i.mesh === source.mesh)).toBe(false);
    expect(spies.beginStepSpy).toHaveBeenCalledTimes(2);
    expect(spies.endStepSpy).toHaveBeenCalledTimes(2);
    expect(spies.cancelStepSpy).not.toHaveBeenCalled();
  });

  it("runPlaneCut calls scene.boolean.cut and scene.removeMesh(report.removed) inside one step", async () => {
    const { store, editor, stepEvents, spies } = createSpyWorkerHarness();
    const target = addBox(store, editor, "CutMe");

    const report = await runPlaneCut({
      store,
      mesh: target.mesh,
      axis: "x",
      offset: 0,
      cap: true,
      keepSide: "+",
    });

    expect(spies.cutSpy).toHaveBeenCalledTimes(1);
    expect(spies.cutSpy).toHaveBeenCalledWith(
      target.mesh,
      { origin: [0, 0, 0], normal: [1, 0, 0] },
      { cap: true },
    );
    expect(spies.removeMeshSpy).toHaveBeenCalledTimes(1);
    expect(spies.removeMeshSpy).toHaveBeenCalledWith(report.removed);
    expect(stepEvents).toEqual(["beginStep", "boolean.cut", "removeMesh", "endStep"]);
    expect({
      kept: report.kept,
      keptTriangles: report.keptTriangles,
      removedTriangles: report.removedTriangles,
      capTriangles: report.capTriangles,
    }).toEqual({
      kept: target.mesh,
      keptTriangles: 8,
      removedTriangles: 6,
      capTriangles: 2,
    });
  });

  it("applySurfaceField uses scene.inspect native fields for thickness and meanCurvature with usesOverlay: false", async () => {
    const { store, editor, spies, handles } = createSpyWorkerHarness();
    const target = addBox(store, editor, "FieldMesh");
    const setOverlaySpy = vi.spyOn(editor.document, "setSurfaceFieldValues");

    const thickness = await applySurfaceField({
      store,
      app: editor.document,
      state: {
        mode: "thickness",
        mesh: target.mesh,
        target: null,
        map: "grayscale",
        min: 0,
        max: 10,
        maxDistance: 25,
      },
      autoRange: true,
    });
    expect(setOverlaySpy).toHaveBeenCalledWith(null);
    expect(spies.addThicknessFieldSpy).toHaveBeenCalledTimes(1);
    expect(spies.addThicknessFieldSpy).toHaveBeenCalledWith(
      expect.objectContaining({ on: target.mesh, maxDistance: 25 }),
    );
    expect(spies.fieldValuesSpy).toHaveBeenCalledWith(handles.thicknessFieldHandle);
    expect(spies.setColoringSpy).toHaveBeenCalledWith(target.mesh, {
      field: handles.thicknessFieldHandle,
      map: "grayscale",
      range: [1.0, 4.0],
    });
    expect(thickness.field).toBe(handles.thicknessFieldHandle);
    expect(thickness.usesOverlay).toBe(false);
    expect(thickness.summary).toEqual({ min: 1.0, max: 4.0, mean: 2.5, count: 3 });

    const curvature = await applySurfaceField({
      store,
      app: editor.document,
      state: {
        mode: "meanCurvature",
        mesh: target.mesh,
        target: null,
        map: "coolwarm",
        min: -1,
        max: 1,
        maxDistance: 10,
      },
      autoRange: true,
    });
    expect(spies.addCurvatureFieldSpy).toHaveBeenCalledTimes(1);
    expect(spies.addCurvatureFieldSpy).toHaveBeenCalledWith(
      expect.objectContaining({ on: target.mesh }),
    );
    expect(spies.fieldValuesSpy).toHaveBeenCalledWith(handles.curvatureFieldHandle);
    expect(spies.setColoringSpy).toHaveBeenCalledWith(target.mesh, {
      field: handles.curvatureFieldHandle,
      map: "coolwarm",
      range: [-0.5, 1.5],
    });
    expect(curvature.field).toBe(handles.curvatureFieldHandle);
    expect(curvature.usesOverlay).toBe(false);
    expect(curvature.summary).toEqual({ min: -0.5, max: 1.5, mean: 0.4166666666666667, count: 3 });
  });

  it("cancels step and restores item list via app.syncMeshes when scene.boolean rejects mid-step", async () => {
    const { store, editor, spies } = createSpyWorkerHarness();
    const target = addBox(store, editor, "Target", 0);
    const source = addBox(store, editor, "Source", 0.5);
    const syncSpy = vi.spyOn(editor.document, "syncMeshes");
    spies.booleanSpy.mockRejectedValueOnce(new Error("worker boolean failed"));

    await expect(
      runBooleanCsg({
        store,
      app: editor.document,
        target,
        source,
        op: "union",
        keepOriginals: true,
      }),
    ).rejects.toThrow("worker boolean failed");

    expect(spies.beginStepSpy).toHaveBeenCalledTimes(1);
    expect(spies.cancelStepSpy).toHaveBeenCalledTimes(1);
    expect(spies.endStepSpy).not.toHaveBeenCalled();
    expect(syncSpy).toHaveBeenCalledWith(store);
    expect(editor.document.getSnapshot().items).toEqual([target, source]);
    expect(store.getSnapshot().meshes.size).toBe(2);
  });

  it("applySurfaceField removes native field handle if inspect.fieldValues rejects", async () => {
    const { store, editor, spies, handles } = createSpyWorkerHarness();
    const target = addBox(store, editor, "FieldMesh");
    spies.fieldValuesSpy.mockRejectedValueOnce(new Error("fieldValues failed"));

    await expect(
      applySurfaceField({
        store,
      app: editor.document,
        state: {
          mode: "thickness",
          mesh: target.mesh,
          target: null,
          map: "turbo",
          min: 0,
          max: 10,
          maxDistance: 20,
        },
      }),
    ).rejects.toThrow("fieldValues failed");

    expect(spies.addThicknessFieldSpy).toHaveBeenCalledTimes(1);
    expect(spies.removeFieldSpy).toHaveBeenCalledTimes(1);
    expect(spies.removeFieldSpy).toHaveBeenCalledWith(handles.thicknessFieldHandle);
    expect(spies.setColoringSpy).not.toHaveBeenCalled();
  });
});
