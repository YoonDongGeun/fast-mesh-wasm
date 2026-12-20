// @vitest-environment jsdom
// Unit & integration tests for Editor CommandRunner, commandBus, selection getters,
// undo/redo busy guard, registerCommand/getCommand, and editor-core/react hooks.
import type { MeshHandle, Scene } from "fast-mesh-wasm";
import type { EditorCommand } from "fast-mesh-wasm/editor";
import { createSceneStore } from "fast-mesh-wasm/store";
import { act, createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useCommandRunner, useEditor, useEditorStore } from "../src/editor-core/react";
import { createTestEditor, renderWithEditor } from "./helpers/editor-harness";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function createSpyScene() {
  let nextId = 0;
  let canUndoVal = false;
  let canRedoVal = false;
  const live = new Set<MeshHandle>();
  const undoSpy = vi.fn(() => []);
  const redoSpy = vi.fn(() => []);
  const scene = {
    addMesh: () => {
      const h = { __mesh: ++nextId } as unknown as MeshHandle;
      live.add(h);
      return h;
    },
    removeMesh: (m: MeshHandle) => {
      live.delete(m);
    },
    onChanges: () => () => {},
    onHistory: () => () => {},
    onPermanent: () => () => {},
    historyBudget: () => 0,
    setHistoryBudget: () => {},
    canUndo: () => canUndoVal,
    canRedo: () => canRedoVal,
    undo: undoSpy,
    redo: redoSpy,
    beginStep: () => {},
    endStep: () => {},
    cancelStep: () => {},
    clearHistory: () => {},
    recordEntry: () => {},
    meshes: () => [...live],
  } as unknown as Scene;
  return {
    scene,
    undoSpy,
    redoSpy,
    setCanUndo: (v: boolean) => {
      canUndoVal = v;
    },
    setCanRedo: (v: boolean) => {
      canRedoVal = v;
    },
  };
}

const cleanups: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
});

describe("Editor runner, selection getters, undo guard, and command registry", () => {
  it("exposes runner, mirrors busy, and reflects selection + multi on selectedMesh/selectedItem/selectedItems", () => {
    const { store, editor } = createTestEditor();
    cleanups.push(() => editor.dispose());

    expect(editor.runner).toBeDefined();
    expect(editor.busy).toBe(false);
    expect(editor.selectedMesh).toBeNull();
    expect(editor.selectedItem).toBeNull();
    expect(editor.selectedItems).toEqual([]);

    const pos = new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const idx = new Uint32Array([0, 1, 2]);
    const itemA = editor.document.addMesh(store, { name: "A", positions: pos, indices: idx, center: [0, 0, 0], radius: 1, volumeId: null, preset: null });
    const itemB = editor.document.addMesh(store, { name: "B", positions: pos, indices: idx, center: [0, 0, 0], radius: 1, volumeId: null, preset: null });

    editor.select(itemA.mesh);
    expect(editor.selectedMesh).toBe(itemA.mesh);
    expect(editor.selectedItem).toBe(itemA);
    expect(editor.selectedItems).toEqual([itemA]);

    editor.select(itemB.mesh, true);
    expect(editor.selectedMesh).toBe(itemA.mesh);
    expect(editor.selectedItem).toBe(itemA);
    expect(editor.selectedItems).toEqual([itemA, itemB]);

    // Direct store.select without updating multi still resolves selectedMesh/selectedItem/selectedItems cleanly.
    store.select(itemB.mesh);
    expect(editor.selectedMesh).toBe(itemB.mesh);
    expect(editor.selectedItem).toBe(itemB);
    expect(editor.selectedItems).toEqual([itemB]);

    editor.clearSelection();
    expect(editor.selectedMesh).toBeNull();
    expect(editor.selectedItem).toBeNull();
    expect(editor.selectedItems).toEqual([]);

    // Direct store.select(null) with stale multi returns [] instead of unselected multi items.
    editor.select(itemA.mesh, false);
    editor.select(itemB.mesh, true);
    store.select(null);
    expect(editor.selectedMesh).toBeNull();
    expect(editor.selectedItem).toBeNull();
    expect(editor.selectedItems).toEqual([]);

    // Duplicate handles in multi are deduplicated in click order.
    store.select(itemA.mesh);
    editor.document.setMulti([itemA.mesh, itemA.mesh, itemB.mesh, itemA.mesh]);
    expect(editor.selectedItems).toEqual([itemA, itemB]);
  });

  it("guards undo() and redo() while runner.busy is true", async () => {
    const spy = createSpyScene();
    const store = createSceneStore(spy.scene);
    const { editor } = createTestEditor({ store });
    cleanups.push(() => editor.dispose());

    const undoStoreSpy = vi.spyOn(store, "undo");
    const redoStoreSpy = vi.spyOn(store, "redo");

    let resolveRun!: () => void;
    const pending = editor.runner.run({ id: "test:async", label: "Async Op" }, () => {
      return new Promise<void>((res) => {
        resolveRun = res;
      });
    });

    expect(editor.busy).toBe(true);
    expect(editor.runner.busy).toBe(true);

    editor.undo();
    editor.redo();
    expect(undoStoreSpy).not.toHaveBeenCalled();
    expect(redoStoreSpy).not.toHaveBeenCalled();

    resolveRun();
    await pending;
    expect(editor.busy).toBe(false);

    editor.undo();
    editor.redo();
    expect(undoStoreSpy).toHaveBeenCalledTimes(1);
    expect(redoStoreSpy).toHaveBeenCalledTimes(1);
  });

  it("registers and auto-unregisters commands on AbortSignal or editor.dispose()", () => {
    const { editor } = createTestEditor();
    cleanups.push(() => editor.dispose());

    const cmdA: EditorCommand = {
      id: "cmd:a",
      label: "Command A",
      canExecute: () => true,
      execute: () => {},
    };
    const cmdB: EditorCommand<[number], number> = {
      id: "cmd:b",
      label: "Command B",
      canExecute: (n) => n > 0,
      execute: (n) => n * 2,
    };

    const ac = new AbortController();
    const unregA = editor.registerCommand(cmdA, ac.signal);
    editor.registerCommand(cmdB as EditorCommand<readonly unknown[], unknown>);

    expect(editor.getCommand("cmd:a")).toBe(cmdA);
    expect(editor.getCommand("cmd:b")).toBe(cmdB);

    ac.abort();
    expect(editor.getCommand("cmd:a")).toBeUndefined();
    expect(editor.getCommand("cmd:b")).toBe(cmdB);
    unregA();

    editor.dispose();
    expect(editor.getCommand("cmd:b")).toBeUndefined();
  });

  it("sets a warn toast on workspace automatically when a runner command errors", () => {
    const { editor } = createTestEditor();
    cleanups.push(() => editor.dispose());

    editor.runner.runSync({ id: "cmd:fail", label: "Remesh" }, () => {
      throw new Error("Non-manifold edge");
    });

    const toast = editor.workspace.getSnapshot().toast;
    expect(toast).not.toBeNull();
    expect(toast?.kind).toBe("warn");
    expect(toast?.message).toContain("Remesh");
    expect(toast?.message).toContain("Non-manifold edge");
  });

  it("disposes runner and commandBus on editor.dispose() and syncs meshes on cancel", async () => {
    const { editor } = createTestEditor();
    const syncSpy = vi.spyOn(editor.document, "syncMeshes");

    editor.commandBus.dispatch("repair:denoise", { openTool: "repair" });

    let cancelled = false;
    const pending = editor.runner.run({ id: "cmd:cancel", label: "Cancelable" }, async (ctx) => {
      await new Promise<void>((res) => {
        ctx.signal.addEventListener("abort", () => {
          cancelled = true;
          res();
        });
      });
    });

    editor.dispose();
    await pending;

    expect(cancelled).toBe(true);
    expect(editor.runner.disposed).toBe(true);
    expect(syncSpy).toHaveBeenCalled();
    expect(editor.commandBus.dispatch("repair:denoise")).toBe(false);
  });

  it("wires useCommandRunner and useEditorStore React helpers", async () => {
    let latestBusy = false;
    let latestLabel: string | null = null;
    let latestTab = "";

    function Probe() {
      const ed = useEditor();
      const snap = useCommandRunner();
      const nullSnap = useCommandRunner(null);
      const tab = useEditorStore(ed.workspace, (s) => s.activeTab);
      latestBusy = snap.busy;
      latestLabel = snap.activeLabel;
      latestTab = `${tab}:${nullSnap.busy}`;
      return createElement("div", null, `${snap.busy}:${tab}`);
    }

    const rendered = await renderWithEditor(createElement(Probe));
    cleanups.push(() => rendered.unmount());

    expect(latestBusy).toBe(false);
    expect(latestLabel).toBeNull();
    expect(latestTab).toBe("home:false");

    let resolveRun!: () => void;
    let runPromise!: Promise<void | undefined>;
    await act(async () => {
      runPromise = rendered.editor.runner.run({ id: "ui:op", label: "Smooth Mesh" }, () => {
        return new Promise<void>((res) => {
          resolveRun = res;
        });
      });
    });
    expect(latestBusy).toBe(true);
    expect(latestLabel).toBe("Smooth Mesh");

    await act(async () => {
      rendered.editor.workspace.setActiveTab("repair");
    });
    expect(latestTab).toBe("repair:false");

    await act(async () => {
      resolveRun();
      await runPromise;
    });
    expect(latestBusy).toBe(false);
    expect(latestLabel).toBeNull();
  });
});
