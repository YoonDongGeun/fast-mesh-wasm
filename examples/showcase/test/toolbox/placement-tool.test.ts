// The commands of the placement tool without its panel: where each puts the mesh,
// what it says of it, and what is on the mesh stays there. The engine is in a real
// Worker. The ways that take clicks are in `pick-tools.test.ts`.
import type { PlacementInput } from "fast-mesh-wasm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Item } from "../../src/editor-core/document/types";
import { readPlacedMesh } from "../../src/engine/ops/placement-ops";
import { InspectMetrologyTool } from "../../src/features/inspect/tools/inspect-metrology-tool";
import { PlacementTool } from "../../src/features/transform/tools/placement-tool";
import { planeToWorld, worldBounds } from "../../src/shared/domain/placement-math";
import { fitAt } from "../../src/shared/domain/primitive-fit";
import { allDone, createWorkerEditor, type WorkerEditor } from "../helpers/worker-editor";

let w: WorkerEditor;
let tool: PlacementTool;
let box: Item;

beforeEach(async () => {
  w = await createWorkerEditor();
  tool = w.editor.toolbox.get(PlacementTool)!;
  box = w.addCube("Box", 1, [10, 20, 30]);
  w.editor.select(box.mesh);
  await w.settle();
});

afterEach(() => w.dispose());

const said = () => tool.getSnapshot().report?.text;
const placement = () => w.store.scene.placement(box.mesh);
const near = (v: readonly number[]) => v.map((c) => expect.closeTo(c, 4));
/** Where the box lies: its lowest corner, and the one across. */
const extent = () => {
  const { min, max } = worldBounds(readPlacedMesh(w.store.scene, box.mesh))!;
  return [...min, ...max];
};

/** About Z by `angle`. */
const turned = (angle: number): number[] => [
  ...[Math.cos(angle), -Math.sin(angle), 0],
  ...[Math.sin(angle), Math.cos(angle), 0],
  ...[0, 0, 1],
];

/** Puts the box somewhere, not undoable. */
async function putAt(input: PlacementInput): Promise<void> {
  await w.editor.runner.run({ label: "Move" }, async () => w.store.setPlacement(box.mesh, input));
  await w.settle();
  w.store.clearHistory();
  await w.settle();
}

describe("to the origin", () => {
  for (const [name, up, translation, way] of [
    ["center", "z", [-10, -20, -30], "37.4 mm"],
    ["bottom", "z", [-10, -20, -29], "36.6 mm"],
    ["bottom", "y", [-10, -19, -30], "36.9 mm"],
  ] as const) {
    it(`moves the ${name} of the mesh there, with ${up} up, as one step`, async () => {
      tool.set({ up });
      const command = tool.commands[name];
      await command.execute();
      await w.settle();
      expect(placement().translation).toEqual(near(translation));
      expect(w.counts()).toEqual(allDone(command.label));
      expect(w.editor.view.getSnapshot().historyStack.steps[0].detail).toBe("Box");
      expect(tool.getSnapshot().report).toEqual({
        label: command.label,
        text: `Moved by ${way}`,
        error: false,
        mesh: box.mesh,
      });

      await command.execute();
      await w.settle();
      expect(said()).toBe("Already there");
      expect(w.counts()).toEqual(allDone(command.label));

      w.editor.undo();
      await w.settle();
      expect(placement().translation).toEqual([0, 0, 0]);
    });
  }

  it("is for the selected mesh only", async () => {
    w.editor.clearSelection();
    for (const command of [tool.commands.center, tool.commands.bottom, tool.commands.applyTransform]) {
      expect(command.canExecute(), command.label).toBe(false);
      expect(await command.execute()).toBeUndefined();
    }
    await w.settle();
    expect(w.counts()).toEqual(allDone());
    expect(tool.getSnapshot().report).toBeNull();
  });
});

describe("apply transform", () => {
  it("bakes the placement into the vertices as one step, and has nothing to do then", async () => {
    await putAt({ rotation: turned(Math.PI / 2), translation: [5, -7, 2], scale: [2, 1, 1] });
    const [placed, lies] = [placement(), extent()];
    const { applyTransform } = tool.commands;
    expect(await applyTransform.execute()).toBe(true);
    await w.settle();
    expect(said()).toBe("The placement is now the identity");
    expect(placement()).toEqual({ rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [0, 0, 0], scale: [1, 1, 1] });
    expect(extent()).toEqual(near(lies));
    expect(w.counts()).toEqual(allDone("Apply Transform"));

    expect(await applyTransform.execute()).toBe(false);
    await w.settle();
    expect(said()).toBe("The placement already is the identity");
    expect(w.counts()).toEqual(allDone("Apply Transform"));

    w.editor.undo();
    await w.settle();
    expect(placement()).toEqual(placed);
    expect(extent()).toEqual(near(lies));
  });

  it("leaves a mesh that is far from its origin a translation, and says so", async () => {
    box = w.addCube("Far");
    w.editor.select(box.mesh);
    await w.settle();
    await putAt({ rotation: turned(Math.PI / 2), translation: [1e5, 0, 0] });
    expect(await tool.commands.applyTransform.execute()).toBe(true);
    await w.settle();
    expect(said()).toBe("Only a translation is left: the mesh is too far from its origin to do without");
    expect(placement().rotation).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    expect(placement().translation[0]).not.toBe(0);

    expect(await tool.commands.applyTransform.execute()).toBe(false);
    expect(said()).toBe("Already only a translation: the mesh is too far from its origin to do without");
  });

  it("leaves the symmetry plane and what was fitted where they are, and so do its undo and redo", async () => {
    await putAt({ rotation: turned(Math.PI / 5), translation: [5, -3, 2] });
    const { document } = w.editor;
    document.setSymmetry({ mesh: box.mesh, point: [10, 20, 30], normal: [1, 0, 0], errorRms: 0, score: 1 });
    const metrologyTool = w.editor.toolbox.get(InspectMetrologyTool)!;
    metrologyTool.set({ kind: "plane" });
    await metrologyTool.commands.fitPrimitive.execute();
    await putAt({ rotation: turned(1), translation: [-4, 7, 1] });

    /** Both planes in the world: which way they face, and how far from its origin they are. */
    const planes = () => {
      const { metrology, symmetry } = document.getSnapshot();
      const matrix = w.store.scene.matrix4(box.mesh);
      const plane = planeToWorld(matrix, symmetry!.point, symmetry!.normal);
      const { primitive } = fitAt(metrology.fittedPrimitive!, matrix).report;
      const face = primitive as Extract<typeof primitive, { kind: "plane" }>;
      return [
        [plane.point, plane.normal],
        [face.origin, face.normal],
      ].flatMap(([p, n]) => [...n, p[0] * n[0] + p[1] * n[1] + p[2] * n[2]]);
    };
    const same = planes().map((c) => expect.closeTo(c, 3));
    expect(await tool.commands.applyTransform.execute()).toBe(true);
    await w.settle();
    expect(planes()).toEqual(same);
    for (const step of ["undo", "redo"] as const) {
      w.editor[step]();
      await w.settle();
      expect(planes(), step).toEqual(same);
    }
  });
});
