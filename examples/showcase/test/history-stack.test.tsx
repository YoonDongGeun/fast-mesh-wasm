// @vitest-environment jsdom
// The History rows follow the engine's undo history: a row per step, named by
// its transaction, the cursor moved by undo and redo, and the bar that jumps between
// them.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { MeshHandle } from "fast-mesh-wasm";
import { SceneProvider } from "fast-mesh-wasm/react";
import { createSceneStore, type SceneStore } from "fast-mesh-wasm/store";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { init, Scene } from "../../../packages/fast-mesh-wasm/dist/web.js";
import type { Editor } from "../src/editor-core";
import { installHistoryTracker } from "../src/editor-core/history-stack";
import { EditorProvider } from "../src/editor-core/react";
import { HistoryBar } from "../src/shell/ui/HistoryBar";
import { createTestEditor } from "./helpers/editor-harness";
import { ball } from "./helpers/stroke-script";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() =>
  init(readFileSync(resolve(__dirname, "../../../packages/fast-mesh-wasm/dist/wasm/fast_mesh_wasm_bg.wasm"))),
);

let scene: Scene;
let store: SceneStore;
let editor: Editor;
let mesh: MeshHandle;

beforeEach(() => {
  scene = new Scene();
  store = createSceneStore(scene);
  ({ editor } = createTestEditor({ store }));
  mesh = editor.document.addMesh(store, {
    name: "Skull",
    positions: Float64Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    indices: Uint32Array.from([0, 1, 2]),
    center: [0, 0, 0],
    radius: 1,
    volumeId: null,
    preset: null,
  }).mesh;
  store.clearHistory();
});

afterEach(() => {
  editor.dispose();
  store.dispose();
  scene.free();
});

const moveTo = (x: number) => store.setPlacement(mesh, { translation: [x, 0, 0], rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1] });
const x = () => scene.placement(mesh).translation[0];
/** A transaction named `label` that moves the mesh to `to`. */
const edit = (label: string, to: number, detail?: string) => editor.runner.runSync({ label, detail }, () => moveTo(to));
const history = () => editor.view.getSnapshot().historyStack;
const rows = () => history().steps.map(({ label, detail }) => [label, detail]);

describe("the History rows", () => {
  it("are the steps, named by their transactions, and the cursor follows undo and redo", () => {
    edit("Move", 1, "Skull");
    edit("Arrange on Plate", 2);
    expect(rows()).toEqual([["Move", "Skull"], ["Arrange on Plate", undefined]]);
    expect(history().cursor).toBe(2);
    store.undo();
    expect([history().cursor, x()]).toEqual([1, 1]);
    store.undo();
    store.redo();
    expect([history().cursor, x()]).toEqual([1, 1]);
    // A new step drops what was undone.
    edit("Rotate", 3, "Skull");
    expect(rows()).toEqual([["Move", "Skull"], ["Rotate", "Skull"]]);
    expect(history().cursor).toBe(2);
  });

  it("show a step that went past the transactions too, so that undo and the rows agree", () => {
    moveTo(1);
    expect(rows()).toEqual([["Edit", undefined]]);
  });

  it("keep out what was cancelled, and start over with the history", () => {
    edit("Move", 1);
    expect(() =>
      editor.runner.runSync({ label: "Broken", rethrow: true }, () => {
        moveTo(5);
        throw new Error("no room");
      }),
    ).toThrow("no room");
    expect([rows(), x()]).toEqual([[["Move", undefined]], 1]);
    store.clearHistory();
    expect(history()).toEqual({ steps: [], cursor: 0 });
  });

  it("lose an undone step that is too large for the undo memory: it cannot be redone", () => {
    edit("Move", 1);
    const { positions, indices } = ball();
    editor.runner.runSync({ label: "Add Mesh" }, () => store.addMesh(positions, indices, { undoable: true }));
    store.setHistoryBudget(10_000);
    expect(rows()).toHaveLength(2);
    store.undo();
    expect(store.getSnapshot().redoCount).toBe(0);
    expect([rows(), history().cursor]).toEqual([[["Move", undefined]], 1]);
  });

  it("are written until the tracker is taken off", () => {
    const written: string[] = [];
    const nothing = () => {};
    const off = installHistoryTracker(store, {
      pushHistoryStep: (label) => void written.push(label),
      moveHistoryCursor: nothing,
      trimHistoryRedo: nothing,
      resetHistoryStack: nothing,
    });
    edit("Move", 1);
    off();
    edit("Rotate", 2);
    expect(written).toEqual(["Move"]);
  });
});

describe("the History bar", () => {
  it("jumps to the step that is clicked, back and forth", async () => {
    edit("Move", 1);
    edit("Rotate", 2);
    edit("Scale", 3);
    editor.view.setHistoryOpen(true);
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () =>
      root.render(
        <SceneProvider store={store}>
          <EditorProvider editor={editor}>
            <HistoryBar />
          </EditorProvider>
        </SceneProvider>,
      ),
    );
    const chip = (n: number) => host.querySelector<HTMLButtonElement>(`[data-history-step="${n}"]`)!;
    expect(host.querySelectorAll(".history-chip")).toHaveLength(4); // The start and three steps.

    await act(async () => chip(1).click());
    expect([history().cursor, x()]).toEqual([1, 1]);
    expect(chip(2).classList.contains("is-undone")).toBe(true);
    await act(async () => chip(3).click());
    expect([history().cursor, x()]).toEqual([3, 3]);
    await act(async () => chip(0).click());
    expect([history().cursor, x()]).toEqual([0, 0]);

    await act(async () => root.unmount());
    host.remove();
  });
});
