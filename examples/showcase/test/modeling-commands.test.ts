// Integration tests for headless `ModelingCommands` (`editor.commands.modeling`)
// backed by real WASM `Scene`, `createSceneStore`, `AppState`, and `Editor`.
import { init, type MeshHandle, Scene } from "fast-mesh-wasm";
import { createSceneStore } from "fast-mesh-wasm/store";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { AppState } from "../src/app/state/app-state";
import {
  Editor,
  isVoxelOffset,
  offsetBlocked,
  pickOtherMesh,
  simplifyTargetFor,
} from "../src/editor-core";
import { inOneStep } from "../src/engine/ops/mesh-snapshot";

function makeBoxGeometry(
  hx: number,
  hy: number,
  hz: number,
  cx = 0,
  cy = 0,
  cz = 0,
  omitBottomZ = false,
): { positions: Float64Array; indices: Uint32Array } {
  const x0 = cx - hx;
  const x1 = cx + hx;
  const y0 = cy - hy;
  const y1 = cy + hy;
  const z0 = cz - hz;
  const z1 = cz + hz;
  const positions = Float64Array.from([
    x0, y0, z0,
    x1, y0, z0,
    x1, y1, z0,
    x0, y1, z0,
    x0, y0, z1,
    x1, y0, z1,
    x1, y1, z1,
    x0, y1, z1,
  ]);
  const tris = [
    ...(omitBottomZ ? [] : [0, 2, 1, 0, 3, 2]), // -Z
    4, 5, 6, 4, 6, 7, // +Z
    0, 1, 5, 0, 5, 4, // -Y
    2, 3, 7, 2, 7, 6, // +Y
    0, 4, 7, 0, 7, 3, // -X
    1, 2, 6, 1, 6, 5, // +X
  ];
  return { positions, indices: Uint32Array.from(tris) };
}

function countLiveTriangles(editor: Editor, mesh: MeshHandle): number {
  const indices = editor.store.scene.views(mesh).indices();
  let count = 0;
  for (let k = 0; k + 2 < indices.length; k += 3) {
    if (indices[k] !== 0 || indices[k + 1] !== 0 || indices[k + 2] !== 0) {
      count++;
    }
  }
  return count;
}

function historySnapshot(editor: Editor) {
  return editor.workspace.getSnapshot().historyStack;
}

const editors: Editor[] = [];

beforeAll(async () => {
  await init();
});

afterEach(() => {
  while (editors.length > 0) {
    editors.pop()!.dispose();
  }
});

function makeSceneEditor() {
  const scene = new Scene();
  const store = createSceneStore(scene);
  const state = new AppState();
  const editor = new Editor({ store, state });
  editors.push(editor);
  return { scene, store, state, editor };
}

function addBox(
  editor: Editor,
  name: string,
  opts: { hx?: number; hy?: number; hz?: number; cx?: number; cy?: number; cz?: number; omitBottomZ?: boolean } = {},
) {
  const hx = opts.hx ?? 5;
  const hy = opts.hy ?? 5;
  const hz = opts.hz ?? 5;
  const cx = opts.cx ?? 0;
  const cy = opts.cy ?? 0;
  const cz = opts.cz ?? 0;
  const { positions, indices } = makeBoxGeometry(hx, hy, hz, cx, cy, cz, opts.omitBottomZ ?? false);
  return editor.state.addMesh(editor.store, {
    name,
    positions,
    indices,
    center: [cx, cy, cz],
    radius: Math.hypot(hx, hy, hz),
    volumeId: null,
    preset: null,
  });
}

describe("ModelingCommands", () => {
  it("guards simplify on empty selection, locked mesh, and busy runner; simplifies and undoes cleanly", async () => {
    const { editor } = makeSceneEditor();
    const modeling = editor.commands.modeling;

    expect(modeling.simplify.canExecute()).toBe(false);

    const box = addBox(editor, "Block");
    editor.select(box.mesh);

    // Subdivide first so we have plenty of triangles (12 -> 48) before simplifying down to 8.
    await modeling.subdivide.execute({ iterations: 1 });
    const subdividedTris = countLiveTriangles(editor, box.mesh);
    expect(subdividedTris).toBeGreaterThan(12);

    // Lock blocks canExecute() and execute().
    editor.commands.scene.setLocked.execute(true);
    expect(modeling.simplify.canExecute({ targetTriangles: 8 })).toBe(false);
    const stepsWhileLocked = historySnapshot(editor).steps.length;
    await modeling.simplify.execute({ targetTriangles: 8 });
    expect(countLiveTriangles(editor, box.mesh)).toBe(subdividedTris);
    expect(historySnapshot(editor).steps).toHaveLength(stepsWhileLocked);

    // Unlock restores simplify execution.
    editor.commands.scene.setLocked.execute(false);
    expect(modeling.simplify.canExecute({ targetTriangles: 8 })).toBe(true);

    const stepsBeforeSimplify = historySnapshot(editor).steps.length;
    await modeling.simplify.execute({ targetTriangles: 8 });
    const afterTris = countLiveTriangles(editor, box.mesh);
    expect(afterTris).toBeLessThan(subdividedTris);
    expect(modeling.state.getSnapshot().report?.label).toBe("Simplify");
    expect(modeling.state.getSnapshot().report?.error).toBeUndefined();
    expect(historySnapshot(editor).steps).toHaveLength(stepsBeforeSimplify + 1);

    editor.undo();
    expect(countLiveTriangles(editor, box.mesh)).toBe(subdividedTris);
    expect(historySnapshot(editor).cursor).toBe(stepsBeforeSimplify);
  });

  it("cuts a mesh via planeCut in 1 undo step and updates report", async () => {
    const { editor } = makeSceneEditor();
    const modeling = editor.commands.modeling;
    const box = addBox(editor, "CutBox");
    editor.select(box.mesh);

    const beforeTris = countLiveTriangles(editor, box.mesh);
    const stepsBefore = historySnapshot(editor).steps.length;

    expect(modeling.planeCut.canExecute({ axis: "y", offset: 0 })).toBe(true);
    await modeling.planeCut.execute({ axis: "y", offset: 0 });

    const report = modeling.state.getSnapshot().report;
    expect(report?.label).toBe("Plane cut");
    expect(report?.error).toBeUndefined();
    expect(report?.text).toContain("Kept");
    expect(historySnapshot(editor).steps).toHaveLength(stepsBefore + 1);
    expect(historySnapshot(editor).cursor).toBe(stepsBefore + 1);

    editor.undo();
    expect(countLiveTriangles(editor, box.mesh)).toBe(beforeTris);
    expect(historySnapshot(editor).cursor).toBe(stepsBefore);
  });

  it("runs boolean CSG in 1 undo step and clears stale boolTarget/boolSource on removal without throwing UNKNOWN_MESH", async () => {
    const { editor, store } = makeSceneEditor();
    const modeling = editor.commands.modeling;

    const a = addBox(editor, "BoxA", { cx: 0, cy: 0, cz: 0 });
    const b = addBox(editor, "BoxB", { cx: 3, cy: 0, cz: 0 });
    editor.select(a.mesh);

    editor.document.setBoolPair({ target: a.mesh, source: b.mesh });
    modeling.patch({ boolOp: "union", keepOriginals: true });
    expect(modeling.boolean.canExecute()).toBe(true);

    const stepsBefore = historySnapshot(editor).steps.length;
    await modeling.boolean.execute();

    expect(editor.sceneState.getSnapshot().items).toHaveLength(3);
    expect(historySnapshot(editor).steps).toHaveLength(stepsBefore + 1);
    expect(modeling.state.getSnapshot().report?.label).toBe("Boolean");
    expect(modeling.state.getSnapshot().report?.error).toBeUndefined();

    // Undo removes the boolean result mesh cleanly.
    editor.undo();
    expect(editor.sceneState.getSnapshot().items).toHaveLength(2);
    expect(historySnapshot(editor).cursor).toBe(stepsBefore);

    // Removing boolSource clears the stale handle immediately via EditorDocument.
    editor.document.setBoolPair({ target: a.mesh, source: b.mesh });
    editor.state.removeMesh(store, b, { undoable: false });
    expect(editor.document.getSnapshot().boolPair.source).toBeNull();
    expect(modeling.boolean.canExecute()).toBe(false);
    await expect(modeling.boolean.execute()).resolves.toBeUndefined();

    // Removing boolTarget via store.removeMesh clears stale handle immediately without UNKNOWN_MESH.
    const c = addBox(editor, "BoxC", { cx: 6, cy: 0, cz: 0 });
    editor.document.setBoolPair({ target: a.mesh, source: c.mesh });
    store.removeMesh(a.mesh);
    expect(editor.document.getSnapshot().boolPair.target).toBeNull();
    expect(modeling.boolean.canExecute()).toBe(false);
    await expect(modeling.boolean.execute()).resolves.toBeUndefined();
  });

  it("records undoable history steps for offset, shell, subdivide, remesh, convexHull, extrudeBase, and batchBoolean", async () => {
    const { editor } = makeSceneEditor();
    const modeling = editor.commands.modeling;

    // Closed box for offset, shell, subdivide, remesh, convexHull.
    const box = addBox(editor, "Solid");
    editor.select(box.mesh);

    const beforeOffsetTris = countLiveTriangles(editor, box.mesh);
    const steps0 = historySnapshot(editor).steps.length;

    await modeling.offset.execute({ distance: 0.5, algorithm: "normal" });
    expect(modeling.state.getSnapshot().report?.label).toBe("Offset");
    expect(modeling.state.getSnapshot().report?.error).toBeUndefined();
    expect(historySnapshot(editor).steps).toHaveLength(steps0 + 1);
    editor.undo();
    expect(historySnapshot(editor).cursor).toBe(steps0);

    await modeling.shell.execute({ thickness: 0.5 });
    expect(modeling.state.getSnapshot().report?.label).toBe("Shell");
    expect(modeling.state.getSnapshot().report?.error).toBeUndefined();
    expect(countLiveTriangles(editor, box.mesh)).toBeGreaterThan(beforeOffsetTris);
    editor.undo();
    expect(countLiveTriangles(editor, box.mesh)).toBe(beforeOffsetTris);

    await modeling.subdivide.execute({ iterations: 1 });
    expect(modeling.state.getSnapshot().report?.label).toBe("Subdivide");
    expect(modeling.state.getSnapshot().report?.error).toBeUndefined();
    expect(countLiveTriangles(editor, box.mesh)).toBeGreaterThan(beforeOffsetTris);
    editor.undo();
    expect(countLiveTriangles(editor, box.mesh)).toBe(beforeOffsetTris);

    const remeshCursorBefore = historySnapshot(editor).cursor;
    await modeling.remesh.execute({ targetEdge: 5, iterations: 2 });
    expect(modeling.state.getSnapshot().report?.label).toBe("Isotropic remesh");
    expect(modeling.state.getSnapshot().report?.error).toBeUndefined();
    expect(countLiveTriangles(editor, box.mesh)).toBeGreaterThan(beforeOffsetTris);
    expect(historySnapshot(editor).steps).toHaveLength(remeshCursorBefore + 1);
    expect(historySnapshot(editor).cursor).toBe(remeshCursorBefore + 1);
    editor.undo();
    expect(historySnapshot(editor).cursor).toBe(remeshCursorBefore);
    expect(countLiveTriangles(editor, box.mesh)).toBe(beforeOffsetTris);

    const itemsBeforeHull = editor.sceneState.getSnapshot().items.length;
    await modeling.convexHull.execute();
    expect(modeling.state.getSnapshot().report?.label).toBe("Convex hull");
    expect(modeling.state.getSnapshot().report?.error).toBeUndefined();
    expect(editor.sceneState.getSnapshot().items).toHaveLength(itemsBeforeHull + 1);
    editor.undo();
    expect(editor.sceneState.getSnapshot().items).toHaveLength(itemsBeforeHull);

    // Open box (missing -Z cap) for extrudeBase.
    const open = addBox(editor, "OpenTray", { cx: 20, omitBottomZ: true });
    editor.select(open.mesh);
    const openTris = countLiveTriangles(editor, open.mesh);
    await modeling.extrudeBase.execute({ direction: "-z", distance: 2 });
    expect(modeling.state.getSnapshot().report?.label).toBe("Extrude base");
    expect(modeling.state.getSnapshot().report?.error).toBeUndefined();
    expect(countLiveTriangles(editor, open.mesh)).toBeGreaterThan(openTris);
    editor.undo();
    expect(countLiveTriangles(editor, open.mesh)).toBe(openTris);

    // Batch boolean over overlapping boxes.
    const other = addBox(editor, "Overlap", { cx: 3, cy: 0, cz: 0 });
    editor.select(box.mesh, false);
    editor.select(other.mesh, true);
    const itemsBeforeBatch = editor.sceneState.getSnapshot().items.length;
    const cursorBeforeBatch = historySnapshot(editor).cursor;
    await modeling.batchBoolean.execute({ op: "union", keepInputs: true, method: "manifold" });
    expect(modeling.state.getSnapshot().report?.label).toBe("Multi-mesh boolean");
    expect(modeling.state.getSnapshot().report?.error).toBeUndefined();
    expect(editor.sceneState.getSnapshot().items).toHaveLength(itemsBeforeBatch + 1);
    expect(historySnapshot(editor).steps).toHaveLength(cursorBeforeBatch + 1);
    expect(historySnapshot(editor).cursor).toBe(cursorBeforeBatch + 1);
    editor.undo();
    expect(editor.sceneState.getSnapshot().items).toHaveLength(itemsBeforeBatch);
    expect(historySnapshot(editor).cursor).toBe(cursorBeforeBatch);
  });

  it("blocks modeling commands while runner.busy is true and rolls back cleanly on batchBoolean empty result", async () => {
    const { editor } = makeSceneEditor();
    const modeling = editor.commands.modeling;
    const a = addBox(editor, "FarA", { cx: 0 });
    const b = addBox(editor, "FarB", { cx: 50 });

    editor.select(a.mesh, false);
    editor.select(b.mesh, true);
    const stepsBefore = historySnapshot(editor).steps.length;

    // Disjoint intersection throws empty result -> clean rollback, error report, busy cleared.
    await modeling.batchBoolean.execute({ op: "intersect", keepInputs: true });
    expect(editor.busy).toBe(false);
    expect(modeling.state.getSnapshot().report?.error).toBe(true);
    expect(historySnapshot(editor).steps).toHaveLength(stepsBefore);
    expect(editor.sceneState.getSnapshot().items).toHaveLength(2);

    // Busy lock blocks all commands.
    let release!: () => void;
    const pending = editor.runner.run({ id: "hold", label: "Hold" }, () => new Promise<void>((res) => { release = res; }));
    expect(modeling.simplify.canExecute()).toBe(false);
    expect(modeling.planeCut.canExecute()).toBe(false);
    expect(modeling.offset.canExecute()).toBe(false);
    expect(modeling.shell.canExecute()).toBe(false);
    expect(modeling.subdivide.canExecute()).toBe(false);
    expect(modeling.remesh.canExecute()).toBe(false);
    expect(modeling.convexHull.canExecute()).toBe(false);
    expect(modeling.extrudeBase.canExecute()).toBe(false);
    expect(modeling.boolean.canExecute({ target: a.mesh, source: b.mesh })).toBe(false);
    expect(modeling.batchBoolean.canExecute()).toBe(false);

    release();
    await pending;
    expect(editor.busy).toBe(false);
    expect(modeling.simplify.canExecute()).toBe(true);
  });

  it("rolls back planeCut errors inside runner without throwing double-cancel StepNotOpen", async () => {
    const { editor, store } = makeSceneEditor();
    const modeling = editor.commands.modeling;
    const box = addBox(editor, "Box");
    editor.select(box.mesh);

    const origCut = store.scene.boolean!.cut;
    const failingBoolean = Object.assign(store.scene.boolean!, {
      cut: () => {
        throw new Error("Simulated cut failure");
      },
    });
    expect(failingBoolean).toBe(store.scene.boolean);

    const stepsBefore = historySnapshot(editor).steps.length;
    try {
      await modeling.planeCut.execute({ axis: "y", offset: 0 });
    } finally {
      store.scene.boolean!.cut = origCut;
    }

    expect(editor.busy).toBe(false);
    expect(modeling.state.getSnapshot().report?.label).toBe("Plane cut");
    expect(modeling.state.getSnapshot().report?.error).toBe(true);
    expect(modeling.state.getSnapshot().report?.text).toContain("Simulated cut failure");
    expect(historySnapshot(editor).steps).toHaveLength(stepsBefore);
    // Allow any setTimeout-scheduled reportListenerError to surface if double-cancel occurred.
    await new Promise((res) => setTimeout(res, 20));
  });

  it("exports pure modeling helpers and cleans up subscriptions on dispose()", () => {
    const { editor, store } = makeSceneEditor();
    const a = addBox(editor, "HelperA", { cx: 0 });
    const b = addBox(editor, "HelperB", { cx: 10 });
    const items = editor.sceneState.getSnapshot().items;

    expect(pickOtherMesh(items, a.mesh, null)).toBe(b.mesh);
    expect(pickOtherMesh(items, a.mesh, a.mesh)).toBe(b.mesh);
    expect(pickOtherMesh([a], a.mesh, null)).toBe(a.mesh);
    expect(pickOtherMesh([], null, null)).toBeNull();

    expect(simplifyTargetFor(100, 25)).toBe(25);
    expect(simplifyTargetFor(0, 50)).toBe(1);

    expect(isVoxelOffset("bvhSdf")).toBe(true);
    expect(isVoxelOffset("fhEdt")).toBe(true);
    expect(isVoxelOffset("auto")).toBe(false);
    expect(isVoxelOffset("normal")).toBe(false);
    expect(offsetBlocked("auto", 0, "")).toBe(true);
    expect(offsetBlocked("bvhSdf", 0, "")).toBe(false);
    expect(offsetBlocked("fhEdt", 0.5, "0")).toBe(true);

    // After dispose(), patch() is ignored cleanly.
    const modeling = editor.commands.modeling;
    modeling.dispose();
    modeling.patch({ boolOp: "subtract" });
    expect(modeling.state.getSnapshot().boolOp).toBe("union");
    // Document remains the single owner of boolPair across mesh removal.
    editor.document.setBoolPair({ target: a.mesh, source: b.mesh });
    store.removeMesh(b.mesh);
    expect(editor.document.getSnapshot().boolPair.source).toBeNull();
  });

  it("allows locked inputs for read-only modeling ops and blocks destructive writes on locked meshes", async () => {
    const { editor } = makeSceneEditor();
    const modeling = editor.commands.modeling;
    const a = addBox(editor, "LockedA", { cx: 0 });
    const b = addBox(editor, "UnlockedB", { cx: 3 });

    editor.commands.scene.setLocked.execute(true, a.mesh);
    editor.select(a.mesh, false);
    editor.select(b.mesh, true);

    // boolean: keepOriginals=true copies target without mutating either input -> allowed with locked target or source.
    expect(modeling.boolean.canExecute({ target: a.mesh, source: b.mesh, keepOriginals: true })).toBe(true);
    expect(modeling.boolean.canExecute({ target: b.mesh, source: a.mesh, keepOriginals: true })).toBe(true);
    expect(modeling.boolean.canExecute({ target: a.mesh, source: b.mesh, keepOriginals: false })).toBe(false);
    expect(modeling.boolean.canExecute({ target: b.mesh, source: a.mesh, keepOriginals: false })).toBe(false);

    const stepsBeforeBlockedBool = historySnapshot(editor).steps.length;
    await modeling.boolean.execute({ target: a.mesh, source: b.mesh, keepOriginals: false });
    expect(editor.sceneState.getSnapshot().items).toHaveLength(2);
    expect(historySnapshot(editor).steps).toHaveLength(stepsBeforeBlockedBool);

    await modeling.boolean.execute({ target: a.mesh, source: b.mesh, keepOriginals: true });
    expect(editor.sceneState.getSnapshot().items).toHaveLength(3);
    expect(modeling.state.getSnapshot().report?.error).toBeUndefined();
    editor.undo();
    expect(editor.sceneState.getSnapshot().items).toHaveLength(2);

    // batchBoolean: keepInputs=true allowed with locked primary/input; keepInputs=false blocked.
    expect(modeling.batchBoolean.canExecute({ inputs: [a.mesh, b.mesh], keepInputs: true })).toBe(true);
    expect(modeling.batchBoolean.canExecute({ inputs: [a.mesh, b.mesh], keepInputs: false })).toBe(false);
    const cursorBeforeBlockedBatch = historySnapshot(editor).cursor;
    await modeling.batchBoolean.execute({ inputs: [a.mesh, b.mesh], keepInputs: false });
    expect(editor.sceneState.getSnapshot().items).toHaveLength(2);
    expect(historySnapshot(editor).cursor).toBe(cursorBeforeBlockedBatch);

    await modeling.batchBoolean.execute({ inputs: [a.mesh, b.mesh], keepInputs: true });
    expect(editor.sceneState.getSnapshot().items).toHaveLength(3);
    expect(modeling.state.getSnapshot().report?.error).toBeUndefined();
    editor.undo();
    expect(editor.sceneState.getSnapshot().items).toHaveLength(2);

    // convexHull never mutates source meshes -> allowed even when sources are locked.
    editor.commands.scene.setLocked.execute(true, b.mesh);
    expect(modeling.convexHull.canExecute({ sources: [a.mesh, b.mesh] })).toBe(true);
    await modeling.convexHull.execute({ sources: [a.mesh, b.mesh] });
    expect(editor.sceneState.getSnapshot().items).toHaveLength(3);
    expect(modeling.state.getSnapshot().report?.label).toBe("Convex hull");
    expect(modeling.state.getSnapshot().report?.error).toBeUndefined();
    editor.undo();
    expect(editor.sceneState.getSnapshot().items).toHaveLength(2);
  });

  it("unsubscribes onHistory when store.beginStep throws inside runInOneStep", async () => {
    const { editor, store } = makeSceneEditor();
    const modeling = editor.commands.modeling;
    const box = addBox(editor, "BeginThrow");
    editor.select(box.mesh);

    const unsubSpy = vi.fn();
    const origOnHistory = store.onHistory.bind(store);
    const onHistorySpy = vi.spyOn(store, "onHistory").mockImplementation((listener) => {
      const realUnsub = origOnHistory(listener);
      return () => {
        unsubSpy();
        realUnsub();
      };
    });
    const beginStepSpy = vi.spyOn(store, "beginStep").mockImplementationOnce(() => {
      throw new Error("Simulated beginStep failure");
    });

    try {
      await modeling.planeCut.execute({ axis: "y", offset: 0 });
      expect(onHistorySpy).toHaveBeenCalledTimes(1);
      expect(unsubSpy).toHaveBeenCalledTimes(1);
      expect(editor.busy).toBe(false);
      expect(modeling.state.getSnapshot().report?.error).toBe(true);
      expect(modeling.state.getSnapshot().report?.text).toContain("Simulated beginStep failure");
    } finally {
      beginStepSpy.mockRestore();
      onHistorySpy.mockRestore();
    }
  });

  it("cancels an open runInOneStep step immediately on editor.dispose() without double-cancelling", async () => {
    const { editor, store } = makeSceneEditor();
    const modeling = editor.commands.modeling;
    const box = addBox(editor, "DisposeMidCut");
    editor.select(box.mesh);

    const cancelSpy = vi.spyOn(store, "cancelStep");
    const origCut = store.scene.boolean!.cut;
    let resolveCut!: (value: Awaited<ReturnType<typeof origCut>>) => void;
    let cutStarted!: () => void;
    const started = new Promise<void>((res) => {
      cutStarted = res;
    });
    store.scene.boolean!.cut = ((...args: Parameters<typeof origCut>) => {
      cutStarted();
      return new Promise((res) => {
        resolveCut = res;
      });
    }) as typeof origCut;

    try {
      const pending = modeling.planeCut.execute({ axis: "y", offset: 0 });
      await started;

      editor.dispose();
      // Must be cancelled immediately on dispose, BEFORE the pending promise settles.
      expect(cancelSpy).toHaveBeenCalledTimes(1);

      resolveCut({
        kept: box.mesh,
        removed: box.mesh,
        keptTriangles: 12,
        removedTriangles: 0,
        capTriangles: 0,
      });
      const result = await pending;
      expect(result).toBeUndefined();
      // Must never double-cancel when the deferred call finally settles.
      expect(cancelSpy).toHaveBeenCalledTimes(1);
    } finally {
      store.scene.boolean!.cut = origCut;
      cancelSpy.mockRestore();
    }
  });

  it("extrudes selected faces headlessly via modeling.extrudeFaces in 1 undo step and blocks when locked or empty", async () => {
    const { editor } = makeSceneEditor();
    const modeling = editor.commands.modeling;
    const box = addBox(editor, "ExtrudeFaceBox");
    editor.select(box.mesh);

    // No faces selected -> blocked.
    expect(modeling.extrudeFaces.canExecute()).toBe(false);
    const stepsEmpty = historySnapshot(editor).steps.length;
    expect(await modeling.extrudeFaces.execute()).toBeUndefined();
    expect(historySnapshot(editor).steps).toHaveLength(stepsEmpty);

    // Select two faces on the box.
    editor.toolState.updateWave6((w) => ({
      ...w,
      select: { ...w.select, selectedByMesh: { ...w.select.selectedByMesh, [box.id]: new Uint32Array([0, 1]) } },
    }));
    const beforeTris = countLiveTriangles(editor, box.mesh);

    // Locked mesh -> blocked.
    editor.commands.scene.setLocked.execute(true);
    expect(modeling.extrudeFaces.canExecute()).toBe(false);
    const stepsLocked = historySnapshot(editor).steps.length;
    expect(await modeling.extrudeFaces.execute({ distance: 1, direction: "region" })).toBeUndefined();
    expect(countLiveTriangles(editor, box.mesh)).toBe(beforeTris);
    expect(historySnapshot(editor).steps).toHaveLength(stepsLocked);

    // Unlocked mesh with selected faces -> executes in 1 undo step.
    editor.commands.scene.setLocked.execute(false);
    expect(modeling.extrudeFaces.canExecute()).toBe(true);
    const cursorBefore = historySnapshot(editor).cursor;
    const result = await modeling.extrudeFaces.execute({ distance: 1, direction: "region" });
    expect(result).toBeDefined();
    expect(countLiveTriangles(editor, box.mesh)).toBeGreaterThan(beforeTris);
    expect(modeling.state.getSnapshot().report?.label).toBe("Extrude faces");
    expect(modeling.state.getSnapshot().report?.error).toBeUndefined();
    expect(historySnapshot(editor).steps).toHaveLength(cursorBefore + 1);
    expect(historySnapshot(editor).cursor).toBe(cursorBefore + 1);

    editor.undo();
    expect(countLiveTriangles(editor, box.mesh)).toBe(beforeTris);
    expect(historySnapshot(editor).cursor).toBe(cursorBefore);
  });

  it("inOneStep does not call store.cancelStep when store.beginStep throws", async () => {
    const { store } = makeSceneEditor();
    const cancelSpy = vi.spyOn(store, "cancelStep");
    const beginSpy = vi.spyOn(store, "beginStep").mockImplementationOnce(() => {
      throw new Error("beginStep exploded");
    });

    try {
      await expect(inOneStep(store, null, async () => 42)).rejects.toThrow("beginStep exploded");
      expect(cancelSpy).toHaveBeenCalledTimes(0);
    } finally {
      beginSpy.mockRestore();
      cancelSpy.mockRestore();
    }
  });

  it("cancels boolean, batchBoolean, and planeCut cleanly on editor.dispose() without double-cancelling", async () => {
    // 1. boolean
    {
      const { editor, store } = makeSceneEditor();
      const a = addBox(editor, "BoolA", { cx: 0 });
      const b = addBox(editor, "BoolB", { cx: 3 });
      editor.select(a.mesh);
      const cancelSpy = vi.spyOn(store, "cancelStep");
      const origBoolDesc = Object.getOwnPropertyDescriptor(store.scene, "boolean");
      const origBool = store.scene.boolean!;
      let resolveBool!: (m: MeshHandle) => void;
      let started!: () => void;
      const startedP = new Promise<void>((res) => {
        started = res;
      });
      const stubBool = Object.assign(
        () => {
          started();
          return new Promise<MeshHandle>((res) => {
            resolveBool = res;
          });
        },
        { cut: origBool.cut, booleanBatch: origBool.booleanBatch },
      );
      Object.defineProperty(store.scene, "boolean", {
        value: stubBool,
        configurable: true,
        writable: true,
      });
      try {
        const pending = editor.commands.modeling.boolean.execute({
          target: a.mesh,
          source: b.mesh,
          op: "union",
          keepOriginals: true,
        });
        await startedP;
        editor.dispose();
        expect(cancelSpy).toHaveBeenCalledTimes(1);
        resolveBool(a.mesh);
        expect(await pending).toBeUndefined();
        expect(cancelSpy).toHaveBeenCalledTimes(1);
      } finally {
        if (origBoolDesc) {
          Object.defineProperty(store.scene, "boolean", origBoolDesc);
        } else {
          delete (store.scene as { boolean?: unknown }).boolean;
        }
        cancelSpy.mockRestore();
      }
    }

    // 2. batchBoolean
    {
      const { editor, store } = makeSceneEditor();
      const a = addBox(editor, "BatchA", { cx: 0 });
      const b = addBox(editor, "BatchB", { cx: 3 });
      const scratch = addBox(editor, "Scratch", { cx: 99 });
      editor.select(a.mesh, false);
      editor.select(b.mesh, true);
      const cancelSpy = vi.spyOn(store, "cancelStep");
      const origBool = store.scene.boolean!;
      const origBatch = origBool.booleanBatch;
      let resolveBatch!: (m: MeshHandle) => void;
      let started!: () => void;
      const startedP = new Promise<void>((res) => {
        started = res;
      });
      origBool.booleanBatch = (() => {
        started();
        return new Promise<MeshHandle>((res) => {
          resolveBatch = res;
        });
      }) as typeof origBatch;
      try {
        const pending = editor.commands.modeling.batchBoolean.execute({
          inputs: [a.mesh, b.mesh],
          op: "union",
          keepInputs: true,
        });
        await startedP;
        editor.dispose();
        expect(cancelSpy).toHaveBeenCalledTimes(1);
        resolveBatch(scratch.mesh);
        expect(await pending).toBeUndefined();
        expect(cancelSpy).toHaveBeenCalledTimes(1);
      } finally {
        origBool.booleanBatch = origBatch;
        cancelSpy.mockRestore();
      }
    }

    // 3. planeCut
    {
      const { editor, store } = makeSceneEditor();
      const box = addBox(editor, "PlaneCutDispose");
      editor.select(box.mesh);
      const cancelSpy = vi.spyOn(store, "cancelStep");
      const origCut = store.scene.boolean!.cut;
      let resolveCut!: (value: Awaited<ReturnType<typeof origCut>>) => void;
      let started!: () => void;
      const startedP = new Promise<void>((res) => {
        started = res;
      });
      store.scene.boolean!.cut = (() => {
        started();
        return new Promise((res) => {
          resolveCut = res;
        });
      }) as typeof origCut;
      try {
        const pending = editor.commands.modeling.planeCut.execute({ axis: "y", offset: 0 });
        await startedP;
        editor.dispose();
        expect(cancelSpy).toHaveBeenCalledTimes(1);
        resolveCut({
          kept: box.mesh,
          removed: box.mesh,
          keptTriangles: 12,
          removedTriangles: 0,
          capTriangles: 0,
        });
        expect(await pending).toBeUndefined();
        expect(cancelSpy).toHaveBeenCalledTimes(1);
      } finally {
        store.scene.boolean!.cut = origCut;
        cancelSpy.mockRestore();
      }
    }
  });
});
