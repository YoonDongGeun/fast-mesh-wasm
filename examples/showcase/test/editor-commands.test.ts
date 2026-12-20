// Pure headless Node E2E tests for the unified `Editor` command timeline
// (`scene`, `modeling`, `repair`, `transform`, `inspect`) on real WASM `Scene`.
// Intentionally imports NO React, DOM, or Three.js and uses no jsdom environment.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Worker } from "node:worker_threads";
import { init, type MeshHandle, Scene } from "fast-mesh-wasm";
import { createSceneStore, type HistoryEvent, type SceneStore } from "fast-mesh-wasm/store";
import { createWorkerScene, type WorkerLike, type WorkerScene } from "fast-mesh-wasm/worker";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Editor } from "../src/editor-core";
import type { EditorDocument } from "../src/editor-core/document/editor-document";
import type { Item } from "../src/editor-core/state/types";

const cleanups: (() => void)[] = [];

beforeAll(async () => {
  const candidates = [
    resolve(process.cwd(), "../../packages/fast-mesh-wasm/dist/wasm/fast_mesh_wasm_bg.wasm"),
    resolve(process.cwd(), "packages/fast-mesh-wasm/dist/wasm/fast_mesh_wasm_bg.wasm"),
  ];
  const wasmPath = candidates.find((p) => existsSync(p));
  if (!wasmPath) {
    throw new Error(`Missing prebuilt Wasm binary in: ${candidates.join(", ")}`);
  }
  await init(readFileSync(wasmPath));
});

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()!();
  }
});

function setup() {
  const scene = new Scene();
  const store = createSceneStore(scene);
  const editor = new Editor({ store });
  cleanups.push(() => {
    editor.dispose();
    store.dispose();
    scene.free();
  });
  return { scene, store, state: editor.document, editor };
}

class NodeWorker implements WorkerLike {
  readonly worker: Worker;
  readonly #message: ((e: { data: unknown }) => void)[] = [];
  readonly #error: ((e: unknown) => void)[] = [];

  constructor() {
    this.worker = new Worker(
      new URL("../../../packages/fast-mesh-wasm/test/harness/node-worker.mjs", import.meta.url),
      { workerData: { serve: true } },
    );
    this.worker.on("message", (data) => {
      for (const l of [...this.#message]) l({ data });
    });
    this.worker.on("error", (err) => {
      const ev = { message: err instanceof Error ? err.message : String(err) };
      for (const l of [...this.#error]) l(ev);
    });
  }

  postMessage(msg: unknown, transfer?: Transferable[]): void {
    this.worker.postMessage(msg, transfer as never);
  }

  addEventListener(type: "message" | "error", listener: (e: never) => void): void {
    (type === "message" ? this.#message : this.#error).push(listener as never);
  }

  removeEventListener(type: "message" | "error", listener: (e: never) => void): void {
    const list = type === "message" ? this.#message : this.#error;
    const i = list.indexOf(listener as never);
    if (i >= 0) list.splice(i, 1);
  }

  terminate(): void {
    void this.worker.terminate();
  }
}

async function setupWorker() {
  const worker: WorkerScene = await createWorkerScene({
    createWorker: () => new NodeWorker(),
  });
  const store = createSceneStore(worker);
  const editor = new Editor({ store });
  cleanups.push(() => {
    editor.dispose();
    store.dispose();
    worker.terminate();
  });
  return { worker, store, state: editor.document, editor };
}

async function settleWorker(store: SceneStore, worker: WorkerScene, mesh: MeshHandle): Promise<void> {
  store.commitFrame();
  await worker.bounds(mesh);
  store.commitFrame();
  await new Promise((r) => setTimeout(r, 10));
  store.commitFrame();
}

function addOffsetSphere(
  store: SceneStore,
  state: EditorDocument,
  name: string,
  tx: number,
  radius = 5,
): Item {
  const { positions, indices } = makeSphereGeometry(radius, 10, 12);
  for (let i = 0; i < positions.length; i += 3) {
    positions[i] += tx;
  }
  return state.addMesh(store, {
    name,
    positions,
    indices,
    center: [tx, 0, 0],
    radius,
    volumeId: null,
    preset: null,
  });
}

/** Watertight, outward-wound UV sphere centered at (0, 0, 0) spanning [-radius, +radius] on Y. */
function makeSphereGeometry(radius = 5, latBands = 10, lonBands = 12): {
  positions: Float64Array;
  indices: Uint32Array;
} {
  const positions: number[] = [];
  const indices: number[] = [];

  // North pole (index 0)
  positions.push(0, radius, 0);

  for (let i = 1; i < latBands; i++) {
    const phi = (i / latBands) * Math.PI;
    const y = radius * Math.cos(phi);
    const r = radius * Math.sin(phi);
    for (let j = 0; j < lonBands; j++) {
      const theta = (j / lonBands) * Math.PI * 2;
      positions.push(r * Math.cos(theta), y, r * Math.sin(theta));
    }
  }

  // South pole
  const southIndex = 1 + (latBands - 1) * lonBands;
  positions.push(0, -radius, 0);

  // Top cap
  for (let j = 0; j < lonBands; j++) {
    const curr = 1 + j;
    const next = 1 + ((j + 1) % lonBands);
    indices.push(0, next, curr);
  }

  // Interior bands
  for (let i = 0; i < latBands - 2; i++) {
    const rowA = 1 + i * lonBands;
    const rowB = rowA + lonBands;
    for (let j = 0; j < lonBands; j++) {
      const jNext = (j + 1) % lonBands;
      const a = rowA + j;
      const b = rowA + jNext;
      const c = rowB + jNext;
      const d = rowB + j;
      indices.push(a, b, d, b, c, d);
    }
  }

  // Bottom cap
  const lastRow = 1 + (latBands - 2) * lonBands;
  for (let j = 0; j < lonBands; j++) {
    const curr = lastRow + j;
    const next = lastRow + ((j + 1) % lonBands);
    indices.push(southIndex, curr, next);
  }

  return {
    positions: Float64Array.from(positions),
    indices: Uint32Array.from(indices),
  };
}

function addSphere(store: SceneStore, state: EditorDocument, name = "Sphere"): Item {
  const { positions, indices } = makeSphereGeometry(5, 10, 12);
  return state.addMesh(store, {
    name,
    positions,
    indices,
    center: [0, 0, 0],
    radius: 5,
    volumeId: null,
    preset: null,
  });
}

function countLiveTriangles(scene: Scene, mesh: MeshHandle): number {
  const indices = scene.views(mesh).indices();
  let count = 0;
  for (let k = 0; k + 2 < indices.length; k += 3) {
    if (indices[k] !== 0 || indices[k + 1] !== 0 || indices[k + 2] !== 0) {
      count++;
    }
  }
  return count;
}

function itemOf(editor: Editor, mesh: MeshHandle): Item {
  const found = editor.document.getSnapshot().items.find((i) => i.mesh === mesh);
  if (!found) {
    throw new Error("Expected mesh item to exist in sceneState");
  }
  return found;
}

function captureSnapshot(editor: Editor, scene: Scene, mesh: MeshHandle) {
  const item = itemOf(editor, mesh);
  return {
    tris: countLiveTriangles(scene, mesh),
    loops: scene.analyze(mesh).loops.length,
    name: item.name,
    locked: item.locked,
  };
}

describe("headless editor command timeline E2E", () => {
  it("runs sync metadata + lock guards + async modeling/repair ops on one unified undo/redo timeline", async () => {
    const { scene, store, state, editor } = setup();
    const sphere = addSphere(store, state, "Sphere");
    editor.select(sphere.mesh);

    const snapshots: ReturnType<typeof captureSnapshot>[] = [];
    const s0 = captureSnapshot(editor, scene, sphere.mesh);
    expect(s0.tris).toBe(216);
    expect(s0.loops).toBe(0);
    expect(s0.name).toBe("Sphere");
    expect(s0.locked).toBe(false);
    expect(editor.workspace.getSnapshot().historyStack.cursor).toBe(0);
    snapshots.push(s0);

    // 1. Synchronous rename -> lock (Review Focus #1).
    editor.commands.scene.rename.execute("Crown");
    expect(editor.busy).toBe(false);
    const s1 = captureSnapshot(editor, scene, sphere.mesh);
    expect(s1).toEqual({ ...s0, name: "Crown" });
    expect(editor.workspace.getSnapshot().historyStack.cursor).toBe(1);
    snapshots.push(s1);

    editor.commands.scene.setLocked.execute(true);
    expect(editor.busy).toBe(false);
    const s2 = captureSnapshot(editor, scene, sphere.mesh);
    expect(s2).toEqual({ ...s1, locked: true });
    expect(editor.workspace.getSnapshot().historyStack.cursor).toBe(2);
    snapshots.push(s2);

    // 2. Lock guards block mutating commands while keeping unlock allowed (Review Focus #3).
    expect(editor.commands.modeling.simplify.canExecute()).toBe(false);
    expect(editor.commands.transform.moveToOriginBottom.canExecute()).toBe(false);
    expect(editor.commands.scene.setLocked.canExecute(false)).toBe(true);

    // 3. Unlock -> simplify -> uncapped planeCut -> autoRepair (each step genuinely mutates).
    editor.commands.scene.setLocked.execute(false);
    expect(editor.busy).toBe(false);
    const s3 = captureSnapshot(editor, scene, sphere.mesh);
    expect(s3).toEqual({ ...s2, locked: false });
    expect(editor.workspace.getSnapshot().historyStack.cursor).toBe(3);
    snapshots.push(s3);

    await editor.commands.modeling.simplify.execute({ targetTriangles: 20 });
    expect(editor.busy).toBe(false);
    const s4 = captureSnapshot(editor, scene, sphere.mesh);
    expect(s4.tris).toBeLessThan(s3.tris);
    expect(s4.tris).toBeGreaterThan(0);
    expect(editor.workspace.getSnapshot().historyStack.cursor).toBe(4);
    snapshots.push(s4);

    // Leave the cut uncapped so it creates a genuine open boundary for autoRepair to fill.
    editor.commands.modeling.patch({ cutCap: false });
    await editor.commands.modeling.planeCut.execute({ axis: "y", offset: 0 });
    expect(editor.busy).toBe(false);
    const s5 = captureSnapshot(editor, scene, sphere.mesh);
    expect(s5.tris).not.toBe(s4.tris);
    expect(s5.loops).toBeGreaterThan(0);
    expect(editor.workspace.getSnapshot().historyStack.cursor).toBe(5);
    snapshots.push(s5);

    await editor.commands.repair.autoRepair.execute();
    expect(editor.busy).toBe(false);
    const s6 = captureSnapshot(editor, scene, sphere.mesh);
    expect(s6.tris).toBeGreaterThan(s5.tris);
    expect(s6.loops).toBe(0);
    expect(editor.workspace.getSnapshot().historyStack.cursor).toBe(6);
    snapshots.push(s6);

    expect(editor.workspace.getSnapshot().historyStack.steps).toHaveLength(6);

    // 4. Undo backward across every single step and verify geometry + metadata match exactly.
    for (let cursor = snapshots.length - 2; cursor >= 0; cursor--) {
      editor.undo();
      expect(editor.workspace.getSnapshot().historyStack.cursor).toBe(cursor);
      expect(captureSnapshot(editor, scene, sphere.mesh)).toEqual(snapshots[cursor]);
    }
    expect(scene.canUndo()).toBe(false);

    // Redo forward across every single step and verify geometry + metadata match exactly.
    for (let cursor = 1; cursor < snapshots.length; cursor++) {
      editor.redo();
      expect(editor.workspace.getSnapshot().historyStack.cursor).toBe(cursor);
      expect(captureSnapshot(editor, scene, sphere.mesh)).toEqual(snapshots[cursor]);
    }
    expect(scene.canRedo()).toBe(false);
  });

  it("blocks re-entrant commands and undo/redo while an async command is mid-flight", async () => {
    const { scene, store, state, editor } = setup();
    const sphere = addSphere(store, state, "Initial");
    editor.select(sphere.mesh);

    // Build a cursor position where both undo() and redo() are available.
    editor.commands.scene.rename.execute("StepOne");
    editor.commands.scene.rename.execute("StepTwo");
    editor.undo();
    expect(itemOf(editor, sphere.mesh).name).toBe("StepOne");
    expect(editor.workspace.getSnapshot().historyStack.cursor).toBe(1);
    expect(scene.canUndo()).toBe(true);
    expect(scene.canRedo()).toBe(true);
    const trisBefore = countLiveTriangles(scene, sphere.mesh);

    let release!: () => void;
    const pending = editor.runner.run({ id: "test:inflight", label: "In-flight op" }, () => {
      return new Promise<void>((res) => {
        release = res;
      });
    });

    expect(editor.runner.busy).toBe(true);
    expect(editor.busy).toBe(true);

    // Re-entrant commands across all domains report canExecute() === false and are ignored.
    expect(editor.commands.scene.rename.canExecute("Blocked")).toBe(false);
    expect(editor.commands.modeling.simplify.canExecute()).toBe(false);
    expect(editor.commands.repair.autoRepair.canExecute()).toBe(false);
    expect(editor.commands.transform.moveToOriginBottom.canExecute()).toBe(false);
    expect(editor.commands.inspect.measureSelected.canExecute()).toBe(false);

    expect(editor.commands.scene.rename.execute("Blocked")).toBeUndefined();
    expect(await editor.commands.modeling.simplify.execute({ targetTriangles: 20 })).toBeUndefined();
    expect(await editor.commands.repair.autoRepair.execute()).toBeUndefined();
    expect(editor.commands.transform.moveToOriginBottom.execute()).toBeUndefined();
    expect(await editor.commands.inspect.measureSelected.execute()).toBeUndefined();

    // Both undo() and redo() are blocked while busy.
    editor.undo();
    editor.redo();
    expect(itemOf(editor, sphere.mesh).name).toBe("StepOne");
    expect(countLiveTriangles(scene, sphere.mesh)).toBe(trisBefore);
    expect(editor.workspace.getSnapshot().historyStack.cursor).toBe(1);

    release();
    await pending;

    expect(editor.runner.busy).toBe(false);
    expect(editor.commands.scene.rename.canExecute("AfterHold")).toBe(true);

    // Once idle, undo/redo work normally again.
    editor.undo();
    expect(itemOf(editor, sphere.mesh).name).toBe("Initial");
    editor.redo();
    expect(itemOf(editor, sphere.mesh).name).toBe("StepOne");
  });

  it("recovers from a thrown error inside an async command with cancelStep rollback and warn toast", async () => {
    const { scene, store, state, editor } = setup();
    const sphere = addSphere(store, state, "Original");
    editor.select(sphere.mesh);

    const trisBefore = countLiveTriangles(scene, sphere.mesh);
    const cursorBefore = editor.workspace.getSnapshot().historyStack.cursor;
    const emittedToasts: { message: string; kind: string }[] = [];
    let lastToast = editor.workspace.getSnapshot().toast;
    const unsubToast = editor.workspace.subscribe(() => {
      const next = editor.workspace.getSnapshot().toast;
      if (next !== lastToast) {
        lastToast = next;
        if (next !== null) {
          emittedToasts.push({ message: next.message, kind: next.kind });
        }
      }
    });
    const cancelSpy = vi.spyOn(store, "cancelStep");

    let midFlightTris = 0;
    try {
      const res = await editor.runner.run(
        { id: "test:throw", label: "Exploding command" },
        async (ctx) => {
          state.renameMesh(sphere.mesh, "PartialName");
          ctx.recordEntry({
            undo: () => state.renameMesh(sphere.mesh, "Original"),
            redo: () => state.renameMesh(sphere.mesh, "PartialName"),
          });
          await store.repair(sphere.mesh, { op: "subdivide", method: "loop", levels: 1 });
          midFlightTris = countLiveTriangles(scene, sphere.mesh);
          throw new Error("boom during async op");
        },
      );

      expect(res).toBeUndefined();
      expect(midFlightTris).toBeGreaterThan(trisBefore);
      expect(cancelSpy).toHaveBeenCalledTimes(1);
      expect(countLiveTriangles(scene, sphere.mesh)).toBe(trisBefore);
      expect(itemOf(editor, sphere.mesh).name).toBe("Original");
      expect(editor.workspace.getSnapshot().historyStack.cursor).toBe(cursorBefore);
      expect(editor.runner.busy).toBe(false);
      expect(editor.runner.getSnapshot().lastError?.id).toBe("test:throw");
      expect(editor.runner.getSnapshot().lastError?.message).toBe("boom during async op");
      expect(emittedToasts).toContainEqual({
        kind: "warn",
        message: "Exploding command failed: boom during async op",
      });

      // Subsequent commands succeed cleanly after recovery.
      editor.commands.scene.rename.execute("Recovered");
      await editor.commands.modeling.simplify.execute({ targetTriangles: 20 });
      expect(editor.busy).toBe(false);
      expect(itemOf(editor, sphere.mesh).name).toBe("Recovered");
      expect(countLiveTriangles(scene, sphere.mesh)).toBeLessThan(trisBefore);
      expect(editor.workspace.getSnapshot().historyStack.cursor).toBe(cursorBefore + 2);
    } finally {
      cancelSpy.mockRestore();
      unsubToast();
    }
  });

  it("cancels an in-flight async command cleanly on editor.dispose() and rolls back partial changes", async () => {
    const { scene, store, state, editor } = setup();
    const sphere = addSphere(store, state, "BeforeDispose");
    editor.select(sphere.mesh);

    const trisBefore = countLiveTriangles(scene, sphere.mesh);
    const cursorBefore = editor.workspace.getSnapshot().historyStack.cursor;
    const cancelSpy = vi.spyOn(store, "cancelStep");
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);

    let markStarted!: () => void;
    const started = new Promise<void>((res) => {
      markStarted = res;
    });
    let aborted = false;
    let midFlightTris = 0;

    try {
      const pending = editor.runner.run(
        { id: "test:dispose-inflight", label: "Long command" },
        async (ctx) => {
          state.renameMesh(sphere.mesh, "TransientName");
          ctx.recordEntry({
            undo: () => state.renameMesh(sphere.mesh, "BeforeDispose"),
            redo: () => state.renameMesh(sphere.mesh, "TransientName"),
          });
          await store.repair(sphere.mesh, { op: "subdivide", method: "loop", levels: 1 });
          midFlightTris = countLiveTriangles(scene, sphere.mesh);
          markStarted();
          await new Promise<void>((res) => {
            if (ctx.signal.aborted) {
              aborted = true;
              res();
              return;
            }
            ctx.signal.addEventListener(
              "abort",
              () => {
                aborted = true;
                res();
              },
              { once: true },
            );
          });
        },
      );

      await started;
      expect(editor.runner.busy).toBe(true);
      expect(midFlightTris).toBeGreaterThan(trisBefore);

      editor.dispose();
      const settled = await pending;
      await new Promise<void>((res) => setTimeout(res, 0));

      expect(settled).toBeUndefined();
      expect(aborted).toBe(true);
      expect(cancelSpy).toHaveBeenCalledTimes(1);
      expect(countLiveTriangles(scene, sphere.mesh)).toBe(trisBefore);
      expect(itemOf(editor, sphere.mesh).name).toBe("BeforeDispose");
      expect(editor.workspace.getSnapshot().historyStack.cursor).toBe(cursorBefore);
      expect(editor.runner.busy).toBe(false);
      expect(editor.runner.disposed).toBe(true);
      expect(editor.disposed).toBe(true);
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
      cancelSpy.mockRestore();
    }
  });

  it("drops 0-change command steps so historyStack.cursor stays synchronized with scene.canUndo()", async () => {
    const { scene, store, state, editor } = setup();
    const sphere = addSphere(store, state, "Sphere");
    editor.select(sphere.mesh);

    expect(scene.canUndo()).toBe(false);
    expect(editor.workspace.getSnapshot().historyStack.steps).toHaveLength(0);
    expect(editor.workspace.getSnapshot().historyStack.cursor).toBe(0);

    // Asking to simplify a 216-tri sphere to 99999 triangles produces a 0-change report.
    const report = await editor.commands.modeling.simplify.execute({ targetTriangles: 99999 });
    expect(report).toBeDefined();
    expect(report?.collapsed).toBe(0);
    expect(report?.trianglesRemoved).toBe(0);
    expect(scene.canUndo()).toBe(false);
    expect(editor.workspace.getSnapshot().historyStack.steps).toHaveLength(0);
    expect(editor.workspace.getSnapshot().historyStack.cursor).toBe(0);

    // After a real edit, another 0-change command still leaves cursor and steps unchanged.
    editor.commands.scene.rename.execute("Renamed");
    expect(scene.canUndo()).toBe(true);
    expect(editor.workspace.getSnapshot().historyStack.steps).toHaveLength(1);
    expect(editor.workspace.getSnapshot().historyStack.cursor).toBe(1);

    await editor.commands.modeling.simplify.execute({ targetTriangles: 99999 });
    expect(editor.workspace.getSnapshot().historyStack.steps).toHaveLength(1);
    expect(editor.workspace.getSnapshot().historyStack.cursor).toBe(1);

    editor.undo();
    expect(scene.canUndo()).toBe(false);
    expect(editor.workspace.getSnapshot().historyStack.cursor).toBe(0);
    expect(itemOf(editor, sphere.mesh).name).toBe("Sphere");
  });

  it("commits 0 history steps for direct store.scene 0-change ops on real WASM Scene", async () => {
    const { scene, store, state, editor } = setup();
    const sphere = addSphere(store, state, "Sphere");
    editor.select(sphere.mesh);

    // 1. Direct store.scene.boolean.cut missing the mesh completely (offset = 500 > radius 5).
    // Note: boolean.cut throws INVALID_ARGUMENT when the plane misses the mesh;
    // closing the step afterward must still commit 0 history entries.
    store.beginStep();
    expect(() =>
      store.scene.boolean!.cut(
        sphere.mesh,
        { origin: [0, 500, 0], normal: [0, 1, 0] },
        { cap: true },
      ),
    ).toThrow(/plane does not cut the mesh/);
    store.endStep();

    expect(scene.undoCount()).toBe(0);
    expect(scene.canUndo()).toBe(false);
    expect(store.getSnapshot().undoCount).toBe(0);
    expect(editor.workspace.getSnapshot().historyStack.steps).toHaveLength(0);
    expect(editor.workspace.getSnapshot().historyStack.cursor).toBe(0);

    // 2. Command-level planeCut missing the mesh completely rolls back cleanly with 0 history steps.
    await editor.commands.modeling.planeCut.execute({ axis: "y", offset: 500, cap: true });
    expect(scene.undoCount()).toBe(0);
    expect(scene.canUndo()).toBe(false);
    expect(editor.workspace.getSnapshot().historyStack.steps).toHaveLength(0);
    expect(editor.workspace.getSnapshot().historyStack.cursor).toBe(0);

    // 3. Direct store.scene.repair (real WASM Scene) 0-change ops: fillHoles on watertight sphere + simplify with huge target.
    const holeReport = scene.repair(sphere.mesh, { op: "fillHoles", maxEdges: 100 });
    expect(holeReport.filled).toHaveLength(0);
    const simReport = scene.repair(sphere.mesh, {
      op: "simplify",
      targetTriangles: 99999,
      preserveBoundary: true,
    });
    expect(simReport.trianglesRemoved).toBe(0);
    expect(scene.undoCount()).toBe(0);
    expect(scene.canUndo()).toBe(false);
    expect(store.getSnapshot().undoCount).toBe(0);
    expect(editor.workspace.getSnapshot().historyStack.steps).toHaveLength(0);
    expect(editor.workspace.getSnapshot().historyStack.cursor).toBe(0);

    // 4. store.repair inside beginStep({ skipEmpty: true }) also suppresses 0-change commits.
    store.beginStep({ label: "No-op simplify", skipEmpty: true });
    const skippedSim = await store.repair(sphere.mesh, {
      op: "simplify",
      targetTriangles: 99999,
      preserveBoundary: true,
    });
    store.endStep();
    await store.settleStep();
    expect(skippedSim.trianglesRemoved).toBe(0);
    expect(scene.undoCount()).toBe(0);
    expect(scene.canUndo()).toBe(false);
    expect(store.getSnapshot().undoCount).toBe(0);
    expect(editor.workspace.getSnapshot().historyStack.steps).toHaveLength(0);
    expect(editor.workspace.getSnapshot().historyStack.cursor).toBe(0);
  });

  it("commits 0 history steps on real WASM WorkerScene and emits commit strictly before immediate editor.undo()", async () => {
    const { worker, store, state, editor } = await setupWorker();
    const events: HistoryEvent[] = [];
    const unsub = store.onHistory((ev) => events.push(ev));
    cleanups.push(unsub);

    const sphere = addSphere(store, state, "WorkerSphere");
    editor.select(sphere.mesh);
    await settleWorker(store, worker, sphere.mesh);
    await vi.waitFor(() => {
      store.commitFrame();
      expect(countLiveTriangles(worker as unknown as Scene, sphere.mesh)).toBe(216);
    });
    const trisBefore = countLiveTriangles(worker as unknown as Scene, sphere.mesh);

    // 1. Direct WorkerScene planeCut missing the mesh throws and closing the step commits 0 history steps.
    store.beginStep();
    await expect(
      worker.boolean.cut(
        sphere.mesh,
        { origin: [0, 500, 0], normal: [0, 1, 0] },
        { cap: true },
      ),
    ).rejects.toThrow(/plane does not cut the mesh/);
    store.endStep();
    await store.settleStep();
    await settleWorker(store, worker, sphere.mesh);

    expect(worker.undoCount).toBe(0);
    expect(worker.canUndo).toBe(false);
    expect(store.getSnapshot().undoCount).toBe(0);
    expect(editor.workspace.getSnapshot().historyStack.steps).toHaveLength(0);
    expect(editor.workspace.getSnapshot().historyStack.cursor).toBe(0);

    // 2. Command-level 0-change planeCut missing the mesh.
    await editor.commands.modeling.planeCut.execute({ axis: "y", offset: 500, cap: true });
    await settleWorker(store, worker, sphere.mesh);
    expect(worker.undoCount).toBe(0);
    expect(worker.canUndo).toBe(false);
    expect(editor.workspace.getSnapshot().historyStack.steps).toHaveLength(0);
    expect(editor.workspace.getSnapshot().historyStack.cursor).toBe(0);

    // 3. Direct WorkerScene store.scene.repair 0-change ops: fillHoles + simplify with huge target.
    const holeReport = await worker.repair(sphere.mesh, { op: "fillHoles", maxEdges: 100 });
    expect(holeReport.filled).toHaveLength(0);
    const simReport = await worker.repair(sphere.mesh, {
      op: "simplify",
      targetTriangles: 99999,
      preserveBoundary: true,
    });
    expect(simReport.trianglesRemoved).toBe(0);
    await settleWorker(store, worker, sphere.mesh);
    expect(worker.undoCount).toBe(0);
    expect(worker.canUndo).toBe(false);
    expect(editor.workspace.getSnapshot().historyStack.steps).toHaveLength(0);
    expect(editor.workspace.getSnapshot().historyStack.cursor).toBe(0);

    // 4. WorkerScene store.repair inside beginStep({ skipEmpty: true }) suppresses 0-change commits via stepsEnded.
    store.beginStep({ label: "Worker no-op simplify", skipEmpty: true });
    const skippedSim = await store.repair(sphere.mesh, {
      op: "simplify",
      targetTriangles: 99999,
      preserveBoundary: true,
    });
    store.endStep();
    await store.settleStep();
    await settleWorker(store, worker, sphere.mesh);
    expect(skippedSim.trianglesRemoved).toBe(0);
    expect(worker.undoCount).toBe(0);
    expect(worker.canUndo).toBe(false);
    expect(store.getSnapshot().undoCount).toBe(0);
    expect(editor.workspace.getSnapshot().historyStack.steps).toHaveLength(0);
    expect(editor.workspace.getSnapshot().historyStack.cursor).toBe(0);

    // 4. Real mutating command followed immediately by editor.undo() (no timer delay).
    const mutated = await editor.commands.modeling.simplify.execute({ targetTriangles: 40 });
    expect(mutated).toBeDefined();
    expect(mutated!.trianglesRemoved).toBeGreaterThan(0);
    editor.undo();

    const commitIdx = events.findIndex((e) => e.type === "commit");
    const undoIdx = events.findIndex((e) => e.type === "undo");
    expect(commitIdx).toBeGreaterThanOrEqual(0);
    expect(undoIdx).toBeGreaterThan(commitIdx);

    await vi.waitFor(() => {
      store.commitFrame();
      expect(worker.canUndo).toBe(false);
      expect(worker.canRedo).toBe(true);
    });
    expect(worker.undoCount).toBe(0);
    expect(worker.redoCount).toBe(1);
    expect(store.getSnapshot().undoCount).toBe(0);
    expect(store.getSnapshot().redoCount).toBe(1);
    expect(editor.workspace.getSnapshot().historyStack.cursor).toBe(0);
    expect(countLiveTriangles(worker as unknown as Scene, sphere.mesh)).toBe(trisBefore);
  });

  it("runs modeling.extrudeFaces headlessly on the unified timeline with undo/redo", async () => {
    const { scene, store, state, editor } = setup();
    const sphere = addSphere(store, state, "ExtrudeTarget");
    editor.select(sphere.mesh);

    const trisBefore = countLiveTriangles(scene, sphere.mesh);
    const positionsBefore = scene.views(sphere.mesh).positions().slice();
    expect(editor.commands.modeling.extrudeFaces.canExecute({ triangles: [0, 1, 2], distance: 1.5 })).toBe(true);
    expect(editor.commands.modeling.extrudeFaces.canExecute({ triangles: [], distance: 1.5 })).toBe(false);

    const result = await editor.commands.modeling.extrudeFaces.execute({
      triangles: [0, 1, 2],
      distance: 1.5,
      direction: "region",
    });
    expect(result).toBeDefined();
    const trisAfter = countLiveTriangles(scene, sphere.mesh);
    const positionsAfter = scene.views(sphere.mesh).positions().slice();
    expect(trisAfter).toBeGreaterThan(trisBefore);
    expect(editor.workspace.getSnapshot().historyStack.cursor).toBe(1);
    expect(scene.undoCount()).toBe(1);

    editor.undo();
    expect(editor.workspace.getSnapshot().historyStack.cursor).toBe(0);
    expect(scene.undoCount()).toBe(0);
    expect(scene.redoCount()).toBe(1);
    expect(countLiveTriangles(scene, sphere.mesh)).toBe(trisBefore);
    const undonePositions = scene.views(sphere.mesh).positions();
    expect(undonePositions.subarray(0, positionsBefore.length)).toEqual(positionsBefore);
    for (let i = positionsBefore.length; i < undonePositions.length; i++) {
      expect(undonePositions[i]).toBe(0);
    }

    editor.redo();
    expect(editor.workspace.getSnapshot().historyStack.cursor).toBe(1);
    expect(scene.undoCount()).toBe(1);
    expect(scene.redoCount()).toBe(0);
    expect(countLiveTriangles(scene, sphere.mesh)).toBe(trisAfter);
    expect(scene.views(sphere.mesh).positions()).toEqual(positionsAfter);
  });

  it("atomically clears symmetry, surfaceField (mesh & distance target), metrology, boolPair, and alignPair on delete", async () => {
    const { scene, store, state, editor } = setup();
    const sphereA = addOffsetSphere(store, state, "SphereA", 0);
    const sphereB = addOffsetSphere(store, state, "SphereB", 15);
    const sphereC = addOffsetSphere(store, state, "SphereC", 30);

    // Case 1: sphereA is bound simultaneously across every dependent slot (and as surfaceField.mesh).
    editor.select(sphereA.mesh);
    editor.document.setSymmetry({
      mesh: sphereA.mesh,
      point: [0, 0, 0],
      normal: [1, 0, 0],
      errorRms: 0.01,
      score: 0.99,
    });
    const appliedThickness = await editor.commands.inspect.applySurfaceField.execute({
      mesh: sphereA.mesh,
      mode: "thickness",
      autoRange: true,
    });
    expect(appliedThickness).toBeDefined();
    editor.document.setSurfaceFieldValues({
      mesh: sphereA.mesh,
      values: Float32Array.from([1, 2, 3]),
      map: "turbo",
      min: 0,
      max: 5,
    });
    expect(await editor.commands.inspect.fitPrimitive.execute({ mesh: sphereA.mesh, kind: "sphere" })).toBeDefined();
    expect(await editor.commands.inspect.sliceContours.execute({ mesh: sphereA.mesh, normal: [0, 1, 0], count: 2 })).toBeDefined();
    expect(await editor.commands.inspect.measureSelected.execute(sphereA.mesh)).toBeDefined();
    editor.document.setBoolPair({ target: sphereA.mesh, source: sphereB.mesh });
    editor.document.setAlignPair({ moving: sphereA.mesh, fixed: sphereB.mesh });

    const preA = editor.document.getSnapshot();
    expect(preA.symmetry?.mesh).toBe(sphereA.mesh);
    expect(preA.surfaceField.mesh).toBe(sphereA.mesh);
    expect(preA.activeField.mesh).toBe(sphereA.mesh);
    expect(preA.surfaceFieldValues?.mesh).toBe(sphereA.mesh);
    expect(preA.lastFieldSummary).not.toBeNull();
    expect(preA.metrology.fittedPrimitive?.mesh).toBe(sphereA.mesh);
    expect(preA.metrology.contourSlices?.mesh).toBe(sphereA.mesh);
    expect(preA.metrology.measure?.mesh).toBe(sphereA.mesh);
    expect(preA.boolPair).toEqual({ target: sphereA.mesh, source: sphereB.mesh });
    expect(preA.alignPair).toEqual({ moving: sphereA.mesh, fixed: sphereB.mesh });

    let notificationsA = 0;
    const unsubA = editor.document.subscribe(() => {
      notificationsA++;
    });
    try {
      editor.document.removeMesh(store, sphereA, { undoable: true });
    } finally {
      unsubA();
    }

    expect(notificationsA).toBe(1);
    const postA = editor.document.getSnapshot();
    expect(postA.items.map((i) => i.mesh)).toEqual([sphereB.mesh, sphereC.mesh]);
    expect(postA.symmetry).toBeNull();
    expect(postA.surfaceField.mode).toBe("none");
    expect(postA.surfaceField.mesh).toBeNull();
    expect(postA.surfaceField.target).toBeNull();
    expect(postA.surfaceFieldValues).toBeNull();
    expect(postA.activeField).toEqual({ mesh: null, field: null, target: null });
    expect(postA.lastFieldSummary).toBeNull();
    expect(postA.metrology.fittedPrimitive).toBeNull();
    expect(postA.metrology.contourSlices).toBeNull();
    expect(postA.metrology.measure).toBeNull();
    expect(postA.boolPair).toEqual({ target: null, source: sphereB.mesh });
    expect(postA.alignPair).toEqual({ moving: null, fixed: sphereB.mesh });

    // Case 2: sphereC is the distance surfaceField target (and boolPair.source / alignPair.fixed),
    // while metrology belongs to surviving sphereB.
    const appliedDistance = await editor.commands.inspect.applySurfaceField.execute({
      mesh: sphereB.mesh,
      mode: "distance",
      target: sphereC.mesh,
      autoRange: true,
    });
    expect(appliedDistance).toBeDefined();
    expect(await editor.commands.inspect.measureSelected.execute(sphereB.mesh)).toBeDefined();
    editor.document.setBoolPair({ target: sphereB.mesh, source: sphereC.mesh });
    editor.document.setAlignPair({ moving: sphereB.mesh, fixed: sphereC.mesh });

    let notificationsC = 0;
    const unsubC = editor.document.subscribe(() => {
      notificationsC++;
    });
    try {
      editor.document.removeMesh(store, sphereC, { undoable: true });
    } finally {
      unsubC();
    }

    expect(notificationsC).toBe(1);
    const postC = editor.document.getSnapshot();
    expect(postC.items.map((i) => i.mesh)).toEqual([sphereB.mesh]);
    expect(postC.surfaceField.mode).toBe("none");
    expect(postC.surfaceField.target).toBeNull();
    expect(postC.surfaceFieldValues).toBeNull();
    expect(postC.activeField).toEqual({ mesh: null, field: null, target: null });
    expect(postC.lastFieldSummary).toBeNull();
    expect(postC.boolPair).toEqual({ target: sphereB.mesh, source: null });
    expect(postC.alignPair).toEqual({ moving: sphereB.mesh, fixed: null });
    expect(postC.metrology.measure?.mesh).toBe(sphereB.mesh);
    expect([...store.getSnapshot().meshes.keys()]).toEqual([sphereB.mesh]);
  });
});
