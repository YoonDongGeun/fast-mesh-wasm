// @vitest-environment jsdom
// The engine answers in world coordinates, and a little later. What it finds on
// a mesh is kept with the mesh: where it was moved meanwhile, or had yet to
// come back from, makes no difference, and where it is moved later it goes too.
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Item } from "../../src/editor-core/document/editor-document";
import { InspectMetrologyTool } from "../../src/features/inspect/tools/inspect-metrology-tool";
import { PrimitiveFitControls } from "../../src/features/inspect/ui/PrimitiveFitControls";
import { AlignTool } from "../../src/features/transform/tools/align-tool";
import { PlacementTool } from "../../src/features/transform/tools/placement-tool";
import { blobbySphere } from "../../src/io/demo";
import { bounds } from "../../src/io/mesh-data";
import { mountPanel } from "../helpers/one-transaction";
import { createWorkerEditor, type WorkerEditor } from "../helpers/worker-editor";

let w: WorkerEditor;
let item: Item;

beforeEach(async () => {
  w = await createWorkerEditor();
  item = w.addCube("Cube", 1, [3, 0, 0]);
  await w.settle();
});

afterEach(() => w.dispose());

/** Moves a mesh as the gizmo does: whatever command runs, once what came before has landed. */
async function move({ mesh }: Item, ...translation: [number, number, number]): Promise<void> {
  const transaction = w.editor.transactions.begin({ label: "Move" })!;
  await transaction.ready;
  w.store.setPlacement(mesh, { rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation });
  await transaction.commit();
}

describe("the symmetry plane", () => {
  beforeEach(() => w.editor.select(item.mesh));
  const detect = () => w.editor.toolbox.get(AlignTool)!.commands.detectSymmetry.execute();

  /** Where the plane goes through the mesh: how far from its middle, along its normal. */
  const offMiddle = () => {
    const { point, normal } = w.editor.document.getSnapshot().symmetry!;
    return Math.abs(point.reduce((sum, c, k) => sum + c * normal[k], 0));
  };

  it("of a mesh that is moved before the answer", async () => {
    const asked = detect();
    void move(item, 5, 6, 7);
    await asked;
    expect(offMiddle()).toBeCloseTo(0, 5);
  });

  it("of a mesh on its way back from where it was, and of one that is moved once it is back", async () => {
    const toOrigin = () => w.editor.toolbox.get(PlacementTool)!.commands.center.execute();
    for (const further of [() => {}, toOrigin]) {
      await move(item, 5, 5, 5);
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

describe("the primitive fitted to a mesh", () => {
  const ALIGN = "[data-action=inspect-align-datum]";

  it("goes with it in the panel, which aligns that mesh only", async () => {
    const mesh = blobbySphere([3, 0, 0], 1, 32, 16, 0);
    const ball = w.editor.document.addMesh(w.store, {
      name: "Ball",
      ...mesh,
      ...bounds(mesh.positions),
      volumeId: null,
      preset: null,
    });
    w.editor.select(ball.mesh);
    const panel = await mountPanel(w, <PrimitiveFitControls />);
    const middle = () => /Center: \((.*?)\)/.exec(panel.host.textContent ?? "")?.[1].split(", ").map(Number);
    const at = (...point: number[]) => point.map((c) => expect.closeTo(c, 3));
    const tool = w.editor.toolbox.get(InspectMetrologyTool)!;
    await act(async () => {
      tool.set({ kind: "sphere" });
      await tool.commands.fitPrimitive.execute();
    });
    expect(middle()).toEqual(at(3, 0, 0));
    expect(panel.button(ALIGN)?.matches(":disabled")).toBe(false);
    await act(async () => {
      await move(ball, 5, 6, 7);
      await w.settle();
    });
    expect(middle()).toEqual(at(8, 6, 7));
    await panel.click(ALIGN);
    await act(() => w.settle());
    expect(middle()).toEqual(at(0, 0, 0));
    expect(w.store.scene.placement(ball.mesh).translation).toEqual(at(-3, 0, 0));

    await act(async () => w.editor.select(item.mesh));
    expect(panel.button(ALIGN)?.matches(":disabled")).toBe(true);
    expect(panel.host.textContent).toContain("Fitted to Ball: select that one to align it.");
    await panel.close();
  });
});
