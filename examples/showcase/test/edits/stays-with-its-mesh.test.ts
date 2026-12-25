// The engine answers in world coordinates, and a little later. What it finds on
// a mesh is kept with the mesh: where it was moved meanwhile, or had yet to
// come back from, makes no difference.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Item } from "../../src/editor-core/document/editor-document";
import { createWorkerEditor, type WorkerEditor } from "../helpers/worker-editor";

const AS_IT_IS = [1, 0, 0, 0, 1, 0, 0, 0, 1];

let w: WorkerEditor;
let item: Item;

beforeEach(async () => {
  w = await createWorkerEditor();
  item = w.addCube("Cube", 1, [3, 0, 0]);
  await w.settle();
});

afterEach(() => w.dispose());

function move(x: number): void {
  w.editor.runner.runSync({ label: "Move" }, () =>
    w.store.setPlacement(item.mesh, { rotation: AS_IT_IS, translation: [x, x, x] }),
  );
}

describe("the symmetry plane", () => {
  const detect = () => w.editor.commands.transform.detectSymmetry.execute(item.mesh);

  /** Where the plane goes through the mesh: how far from its middle, along its normal. */
  const offMiddle = () => {
    const { point, normal } = w.editor.document.getSnapshot().symmetry!;
    return Math.abs(point.reduce((sum, c, k) => sum + c * normal[k], 0));
  };

  it("of a mesh that is moved before the answer", async () => {
    const asked = detect();
    w.store.setPlacement(item.mesh, { rotation: AS_IT_IS, translation: [5, 6, 7] });
    await asked;
    expect(offMiddle()).toBeCloseTo(0, 5);
  });

  it("of a mesh on its way back from where it was, and of one that is moved once it is back", async () => {
    for (const further of [() => {}, () => move(7)]) {
      move(5);
      await w.settle();
      w.editor.undo();
      expect(w.store.stepPending).toBe(true);
      further();
      await detect();
      expect(offMiddle()).toBeCloseTo(0, 5);
      await w.settle();
    }
  });
});
