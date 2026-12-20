// Pure headless Node E2E tests for the unified `Editor` command timeline
// (`scene`, `modeling`, `repair`, `transform`, `inspect`) on real WASM `Scene`.
// Intentionally imports NO React, DOM, or Three.js and uses no jsdom environment.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { init, type MeshHandle, Scene } from "fast-mesh-wasm";
import { createSceneStore, type SceneStore } from "fast-mesh-wasm/store";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Item } from "../src/editor-core/state/types";
import { Editor } from "../src/editor-core";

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

import type { EditorDocument } from "../src/editor-core/document/editor-document";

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
});
