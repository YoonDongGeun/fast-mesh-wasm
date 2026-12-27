// The transform tool without its panel: the numbers of the selected mesh, and each
// change of one as a transaction. The engine is in a real Worker. What the fields make
// of a pointer and of keys is in `transactions/transform-fields.test.tsx`.
import type { Vec3 } from "fast-mesh-wasm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Item } from "../../src/editor-core/document/types";
import { TransformTool } from "../../src/features/transform/tools/transform-tool";
import { allDone, createWorkerEditor, type WorkerEditor } from "../helpers/worker-editor";

let w: WorkerEditor;
let tool: TransformTool;
let box: Item;
let looked: AbortController;

beforeEach(async () => {
  w = await createWorkerEditor([TransformTool]);
  tool = w.editor.toolbox.get(TransformTool)!;
  box = w.addCube("Box");
  w.editor.select(box.mesh);
  await w.settle();
  look();
});

afterEach(() => w.dispose());

/** Somebody looks at the numbers, until `looked` aborts. */
function look(): void {
  looked = new AbortController();
  tool.followMesh(looked.signal);
}

const numbers = () => tool.getSnapshot().numbers;
const placement = () => w.store.scene.placement(box.mesh);
const near = (v: readonly number[]) => v.map((c) => expect.closeTo(c, 3));

/** Moves a mesh as the gizmo does. */
async function move({ mesh }: Item, translation: Vec3): Promise<void> {
  await w.editor.runner.run({ label: "Gizmo" }, async () =>
    w.store.setPlacement(mesh, { ...w.store.scene.placement(mesh), translation }),
  );
  await w.settle();
}

describe("the numbers", () => {
  it("are those of the selected mesh, wherever it is moved", async () => {
    expect(numbers()).toEqual({ position: [0, 0, 0], rotationDeg: near([0, 0, 0]), scale: [1, 1, 1] });
    await move(box, [1, 2, 3]);
    expect(numbers().position).toEqual([1, 2, 3]);
    w.editor.undo();
    await w.settle();
    expect(numbers().position).toEqual([0, 0, 0]);

    const other = w.addCube("Other");
    await w.settle();
    await move(other, [7, 0, 0]);
    expect(numbers().position).toEqual([0, 0, 0]);
    w.editor.select(other.mesh);
    expect(numbers().position).toEqual([7, 0, 0]);
    w.editor.clearSelection();
    expect(numbers().position).toEqual([0, 0, 0]);
  });

  it("are not followed when nobody looks", async () => {
    looked.abort();
    await move(box, [1, 2, 3]);
    expect(numbers().position).toEqual([0, 0, 0]);
    look();
    expect(numbers().position).toEqual([1, 2, 3]);
  });

  it("give the scale against the size that the mesh had when somebody began to look", async () => {
    tool.scaleTo(2);
    await w.settle();
    expect(numbers().scale).toEqual(near([2, 2, 2]));
    w.editor.undo();
    await w.settle();
    expect(numbers().scale).toEqual(near([1, 1, 1]));
    w.editor.redo();
    await w.settle();
    expect(numbers().scale).toEqual(near([2, 2, 2]));
    tool.rebaseScale(box.mesh);
    expect(numbers().scale).toEqual([1, 1, 1]);
    tool.scaleTo(3);
    await w.settle();
    looked.abort();
    look();
    expect(numbers().scale).toEqual([1, 1, 1]);
  });
});

describe("a change of a number", () => {
  it("is one step from its first value to its last, and the mesh goes along", async () => {
    const { gesture, set } = tool.position;
    expect(gesture.start()).toBe(true);
    for (const x of [1, 2, 3]) {
      set(0, x);
      expect(numbers().position).toEqual([x, 0, 0]);
      await vi.waitFor(() => expect(placement().translation).toEqual([x, 0, 0]));
    }
    expect(w.editor.transactions.current?.label).toBe("Move");
    gesture.end(true);
    tool.turnZ(90);
    await w.settle();
    expect(w.counts()).toEqual(allDone("Move", "Rotate"));
    expect(w.editor.view.getSnapshot().historyStack.steps.map((s) => s.detail)).toEqual(["Box", "Box"]);
    expect(numbers()).toEqual({ position: [3, 0, 0], rotationDeg: near([0, 0, 90]), scale: near([1, 1, 1]) });
  });

  it("scales all three axes, or one of them, and the mesh only when it is let go", async () => {
    const { gesture, set } = tool.scale;
    gesture.start();
    set(0, 2);
    expect(numbers().scale).toEqual([2, 2, 2]);
    expect(w.store.scene.bounds!(box.mesh)!.max).toEqual([1, 1, 1]);
    gesture.end(true);
    expect(tool.getSnapshot().isScaling).toBe(true);
    await w.settle();
    expect(tool.getSnapshot().isScaling).toBe(false);
    expect(w.store.scene.bounds!(box.mesh)!.max).toEqual(near([2, 2, 2]));

    tool.set({ uniformScale: false });
    gesture.start();
    set(1, 1);
    gesture.end(true);
    await w.settle();
    expect(numbers().scale).toEqual(near([2, 1, 2]));
    expect(w.counts()).toEqual(allDone("Scale", "Scale"));
  });

  it("does not start on a locked mesh, or on none", async () => {
    w.editor.document.setMeshLocked(box.mesh, true);
    expect(tool.position.gesture.start()).toBe(false);
    tool.scaleTo(2);
    w.editor.clearSelection();
    expect(tool.rotation.gesture.start()).toBe(false);
    tool.turnZ(90);
    await w.settle();
    expect(w.counts()).toEqual(allDone());
  });

  it("that is cut short leaves a mesh where it is by then, at the size that it had", async () => {
    const other = w.addCube("Other");
    await w.settle();
    for (const [y, cut] of [
      [5, () => w.editor.select(other.mesh)],
      [7, () => looked.abort()],
    ] as const) {
      for (const [field, value] of [
        [tool.scale, 4],
        [tool.position, y],
      ] as const) {
        look();
        w.editor.select(box.mesh);
        field.gesture.start();
        field.set(1, value);
        cut();
        expect(w.editor.transactions.current).toBeNull();
        await w.settle();
      }
      expect(placement().translation).toEqual([0, y, 0]);
      expect(w.store.scene.bounds!(box.mesh)!.max).toEqual([1, 1, 1]);
    }
    expect(w.counts()).toEqual(allDone("Move", "Move"));
  });

  it("shows what was asked of each mesh until the engine has answered", async () => {
    const other = w.addCube("Other");
    await w.settle();
    let land!: () => void;
    void w.editor.transactions.begin({ label: "Before" })?.commit(new Promise<void>((done) => (land = done)));
    tool.turnZ(90);
    w.editor.select(other.mesh);
    expect(numbers().rotationDeg).toEqual(near([0, 0, 0]));
    w.editor.select(box.mesh);
    expect(numbers().rotationDeg).toEqual(near([0, 0, 90]));
    tool.turnZ(45);
    expect(numbers().rotationDeg).toEqual(near([0, 0, 135]));
    land();
    await w.settle();
    expect(numbers().rotationDeg).toEqual(near([0, 0, 135]));
    expect(w.counts()).toEqual(allDone("Rotate", "Rotate"));
  });

  it("says why a scale failed, until the next change", async () => {
    const { edit } = w.store;
    w.store.edit = () => Promise.reject(new Error("no room"));
    tool.scaleTo(2);
    await w.settle();
    w.store.edit = edit;
    expect(tool.getSnapshot().report).toEqual({ label: "Scale", text: "no room", error: true, mesh: box.mesh });
    expect(numbers().scale).toEqual([1, 1, 1]);
    expect(w.counts()).toEqual(allDone());
    tool.turnZ(90);
    expect(tool.getSnapshot().report).toBeNull();
    await w.settle();
  });
});
