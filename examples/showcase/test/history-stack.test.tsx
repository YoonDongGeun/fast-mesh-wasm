import { createTestEditor } from "./helpers/editor-harness";
// @vitest-environment jsdom
import type { MeshHandle, Scene } from "fast-mesh-wasm";
import { SceneProvider } from "fast-mesh-wasm/react";
import { createSceneStore, SceneStore } from "fast-mesh-wasm/store";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { installHistoryTracker } from "../src/editor-core/history-stack";
import { EditorProvider } from "../src/editor-core/react";
import { HistoryBar } from "../src/shell/ui/HistoryBar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const cleanups: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const fn of cleanups.splice(0).reverse()) {
    await fn();
  }
});

function createHistoryMockScene() {
  let nextId = 0;
  let undoCount = 0;
  let redoCount = 0;
  let stepDepth = 0;
  const listeners = new Set<(c: unknown[]) => void>();

  const pushStep = () => {
    if (stepDepth === 0) {
      undoCount += 1;
      redoCount = 0;
    }
  };

  const scene = {
    addMesh: () => ({ __mesh: ++nextId }) as unknown as MeshHandle,
    removeMesh: () => {},
    onChanges: (fn: (c: unknown[]) => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    setPlacement: () => {
      pushStep();
    },
    drag: () => ({
      move: () => {},
      active: true,
      end: () => pushStep(),
      cancel: () => {},
    }),
    repair: async () => {
      pushStep();
      return {};
    },
    beginStep: () => {
      stepDepth += 1;
    },
    endStep: () => {
      stepDepth = Math.max(0, stepDepth - 1);
      if (stepDepth === 0) {
        undoCount += 1;
        redoCount = 0;
      }
    },
    cancelStep: () => {
      stepDepth = 0;
    },
    clearHistory: () => {
      stepDepth = 0;
      undoCount = 0;
      redoCount = 0;
    },
    recordEntry: () => {
      pushStep();
    },
    onPermanent: () => () => {},
    undo: () => {
      if (undoCount > 0) {
        undoCount -= 1;
        redoCount += 1;
      }
    },
    redo: () => {
      if (redoCount > 0) {
        redoCount -= 1;
        undoCount += 1;
      }
    },
    canUndo: () => undoCount > 0,
    canRedo: () => redoCount > 0,
  } as unknown as Scene;

  return scene;
}

describe("HistoryStackTracker & HistoryBar", () => {
  it("tracks placements, drags, repairs, step coalescing, undo/redo, and redo branch truncation", async () => {
    const store = createSceneStore(createHistoryMockScene());
    const { editor } = createTestEditor({ store, followStore: false, trackHistory: false });
    const uninstall = installHistoryTracker(store, editor);

    const item = editor.document.addMesh(store, {
      name: "Skull",
      positions: Float64Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      indices: Uint32Array.from([0, 1, 2]),
      center: [0, 0, 0],
      radius: 1,
      volumeId: null,
      preset: null,
    });

    // 1. Placement
    store.setPlacement(item.mesh, { translation: [1, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] });
    expect(editor.workspace.getSnapshot().historyStack.steps.map((s) => s.label)).toEqual(["Transform"]);
    expect(editor.workspace.getSnapshot().historyStack.cursor).toBe(1);

    // 2. Drag cancel records nothing; drag end records Transform
    const cancelledDrag = store.drag(item.mesh);
    cancelledDrag.move({ translation: [2, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] });
    cancelledDrag.cancel();
    expect(editor.workspace.getSnapshot().historyStack.steps.length).toBe(1);

    const committedDrag = store.drag(item.mesh);
    committedDrag.end();
    expect(editor.workspace.getSnapshot().historyStack.steps.length).toBe(2);

    // 3. Coalesced beginStep / endStep pushes 1 combined step
    store.beginStep();
    await store.repair(item.mesh, { op: "planeCut", plane: { normal: [0, 1, 0], offset: 0 }, cap: true, keepSide: "+" } as never);
    store.setPlacement(item.mesh, { translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] });
    store.endStep();
    expect(editor.workspace.getSnapshot().historyStack.steps.map((s) => s.label)).toEqual([
      "Transform",
      "Transform",
      "Plane Cut",
    ]);
    expect(editor.workspace.getSnapshot().historyStack.cursor).toBe(3);

    // 4. Undo moves cursor back; new edit truncates redo branch
    store.undo();
    store.undo();
    expect(editor.workspace.getSnapshot().historyStack.cursor).toBe(1);

    await store.repair(item.mesh, { op: "simplify", targetTriangles: 1 } as never);
    expect(editor.workspace.getSnapshot().historyStack.steps.map((s) => s.label)).toEqual(["Transform", "Simplify"]);
    expect(editor.workspace.getSnapshot().historyStack.cursor).toBe(2);

    uninstall();
    store.dispose();
  });

  it("renders HistoryBar chips and jumps directly to clicked steps via undo/redo", async () => {
    const store = createSceneStore(createHistoryMockScene());
    const { editor } = createTestEditor({ store, followStore: false, trackHistory: false });
    const uninstall = installHistoryTracker(store, editor);

    const item = editor.document.addMesh(store, {
      name: "Part",
      positions: Float64Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      indices: Uint32Array.from([0, 1, 2]),
      center: [0, 0, 0],
      radius: 1,
      volumeId: null,
      preset: null,
    });

    store.setPlacement(item.mesh, { translation: [1, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] });
    await store.repair(item.mesh, { op: "weld", tolerance: 0.01 } as never);
    await store.repair(item.mesh, { op: "fillHoles" } as never);
    editor.workspace.setHistoryOpen(true);

    const container = document.createElement("div");
    document.body.appendChild(container);
    let root!: Root;
    await act(async () => {
      root = createRoot(container);
      root.render(createElement(SceneProvider, { store }, createElement(EditorProvider, { editor }, createElement(HistoryBar, {}))));
    });
    cleanups.push(async () => {
      await act(async () => root.unmount());
      container.remove();
      editor.dispose();
      uninstall();
      store.dispose();
    });

    expect(container.querySelector("[data-history-tray]")).not.toBeNull();
    expect(container.querySelectorAll(".history-chip").length).toBe(4); // Initial + 3 steps

    // Jump back to step 1 (Transform) => 2 undos
    const step1 = container.querySelector('[data-history-step="1"]') as HTMLButtonElement;
    await act(async () => {
      step1.click();
    });
    expect(editor.workspace.getSnapshot().historyStack.cursor).toBe(1);
    expect(container.querySelector('[data-history-step="2"]')?.classList.contains("is-undone")).toBe(true);

    // Jump forward to step 3 (Fill Holes) => 2 redos
    const step3 = container.querySelector('[data-history-step="3"]') as HTMLButtonElement;
    await act(async () => {
      step3.click();
    });
    expect(editor.workspace.getSnapshot().historyStack.cursor).toBe(3);
  });

  it("ignores housekeeping repair ops and coalesces multi-dab sculpt strokes into 1 labeled step", async () => {
    const store = createSceneStore(createHistoryMockScene());
    const { editor } = createTestEditor({ store, followStore: false, trackHistory: false });
    const uninstall = installHistoryTracker(store, editor);

    const item = editor.document.addMesh(store, {
      name: "SculptTarget",
      positions: new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      indices: new Uint32Array([0, 1, 2]),
      center: [0, 0, 0],
      radius: 1,
      volumeId: null,
      preset: null,
    });

    // Housekeeping ops captured at stroke start must not pollute the history stack.
    await store.repair(item.mesh, { op: "captureRestSizes", onlyIfMissing: true } as never);
    await store.repair(item.mesh, { op: "captureStrokeState", onlyIfMissing: false } as never);
    expect(editor.workspace.getSnapshot().historyStack.steps).toEqual([]);

    // Holding down sculpt brush paints many dabs inside one beginStep/endStep -> 1 step.
    store.beginStep();
    editor.workspace.setPendingHistoryLabel("Sculpt · Inflate (Vertex)", item.name);
    for (let i = 0; i < 12; i++) {
      await store.repair(item.mesh, { op: "sculptDab", brush: "inflate" } as never);
    }
    store.endStep();

    const snap = editor.workspace.getSnapshot().historyStack;
    expect(snap.steps.length).toBe(1);
    expect(snap.steps[0].label).toBe("Sculpt · Inflate (Vertex)");
    expect(snap.steps[0].detail).toBe("SculptTarget");
    expect(snap.cursor).toBe(1);

    // One undo reverts the entire stroke.
    store.undo();
    expect(editor.workspace.getSnapshot().historyStack.cursor).toBe(0);

    uninstall();
    store.dispose();
  });

  it("does not monkey-patch SceneStore methods and supports step meta, cancel, clear, and reinstall", async () => {
    const store = createSceneStore(createHistoryMockScene());
    const { editor } = createTestEditor({ store, followStore: false, trackHistory: false });
    const stopFollow = editor.document.follow(store);
    const uninstall = installHistoryTracker(store, editor);

    const methods = [
      "beginStep",
      "endStep",
      "cancelStep",
      "clearHistory",
      "undo",
      "redo",
      "drag",
      "setPlacement",
      "addMesh",
      "removeMesh",
      "repair",
      "sculpt",
      "edit",
      "recordEntry",
    ] as const;

    for (const name of methods) {
      expect(Object.getOwnPropertyDescriptor(store, name)).toBeUndefined();
      expect(store[name]).toBe(SceneStore.prototype[name]);
    }

    // Double-install is guarded via WeakSet (no duplicate steps)
    const noopUninstall = installHistoryTracker(store, editor);

    const item = editor.document.addMesh(store, {
      name: "Crown",
      positions: new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      indices: new Uint32Array([0, 1, 2]),
      center: [0, 0, 0],
      radius: 1,
      volumeId: null,
      preset: null,
    });

    // beginStep(meta) supplies label/detail directly
    store.beginStep({ label: "Align Crown", detail: "Crown" });
    store.setPlacement(item.mesh, { translation: [1, 2, 3], rotation: [0, 0, 0, 1], scale: [1, 1, 1] });
    store.endStep();
    expect(editor.workspace.getSnapshot().historyStack.steps.map((s) => ({ label: s.label, detail: s.detail }))).toEqual([
      { label: "Align Crown", detail: "Crown" },
    ]);

    // cancelStep discards buffered ops and clears pending label
    store.beginStep();
    editor.workspace.setPendingHistoryLabel("Cancelled Op", "Crown");
    store.setPlacement(item.mesh, { translation: [4, 5, 6], rotation: [0, 0, 0, 1], scale: [1, 1, 1] });
    store.cancelStep();
    expect(editor.workspace.getSnapshot().historyStack.steps).toHaveLength(1);
    expect(editor.workspace.consumePendingHistoryLabel()).toBeNull();

    // removeMesh preserves mesh name even after app.follow removes item from items
    editor.document.removeMesh(store, item);
    expect(editor.workspace.getSnapshot().historyStack.steps.at(-1)).toMatchObject({
      label: "Remove Mesh",
      detail: "Crown",
    });

    // clearHistory resets the timeline
    store.clearHistory();
    expect(editor.workspace.getSnapshot().historyStack).toEqual({ steps: [], cursor: 0 });

    // Calling the duplicate no-op uninstall does not remove the active tracker
    noopUninstall();
    store.recordEntry({ undo: () => {}, redo: () => {} });
    expect(editor.workspace.getSnapshot().historyStack.steps.map((s) => s.label)).toEqual(["Scene Edit"]);

    // Real uninstall removes tracking, and reinstalling works cleanly
    uninstall();
    store.recordEntry({ undo: () => {}, redo: () => {} });
    expect(editor.workspace.getSnapshot().historyStack.steps).toHaveLength(1);

    const reinstall = installHistoryTracker(store, editor);
    store.recordEntry({ undo: () => {}, redo: () => {} });
    expect(editor.workspace.getSnapshot().historyStack.steps).toHaveLength(2);

    reinstall();
    stopFollow();
    store.dispose();
  });
});
