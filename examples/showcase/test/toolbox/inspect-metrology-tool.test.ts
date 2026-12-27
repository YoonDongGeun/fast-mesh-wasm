// What the metrology tool finds without its panel: a primitive fitted to a mesh,
// which can be put on an axis with it, and slices through a mesh. The engine is
// in a real Worker. What is clicked on a mesh, and the cuts along a path, are in
// `inspect-tools.test.ts`.
import type { Vec3 } from "fast-mesh-wasm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Item } from "../../src/editor-core/document/types";
import { readPlacedMesh } from "../../src/engine/ops/placement-ops";
import { InspectMetrologyTool } from "../../src/features/inspect/tools/inspect-metrology-tool";
import { PlacementTool } from "../../src/features/transform/tools/placement-tool";
import { worldBounds } from "../../src/shared/domain/placement-math";
import { allDone, createWorkerEditor, type WorkerEditor } from "../helpers/worker-editor";

let w: WorkerEditor;
let tool: InspectMetrologyTool;
let bar: Item;

beforeEach(async () => {
  w = await createWorkerEditor([InspectMetrologyTool, PlacementTool]);
  tool = w.editor.toolbox.get(InspectMetrologyTool)!;
  bar = await addBar("Bar");
});

afterEach(() => {
  vi.restoreAllMocks();
  w.dispose();
});

const doc = () => w.editor.document.getSnapshot();
const metrology = () => doc().metrology;
const report = () => tool.getSnapshot().report;
const near = (v: readonly number[]) => v.map((c) => expect.closeTo(c, 3));

/** A closed cylinder around the y axis, 2 mm in radius and 6 mm high, and selects it. */
async function addBar(name: string): Promise<Item> {
  const SIDES = 24;
  const points: number[] = [];
  const triangles: number[] = [];
  for (let k = 0; k < SIDES; k++) {
    const angle = (k / SIDES) * 2 * Math.PI;
    const [x, z] = [2 * Math.cos(angle), 2 * Math.sin(angle)];
    points.push(x, -3, z, x, 3, z);
    const [low, high] = [2 * k, 2 * k + 1];
    const [nextLow, nextHigh] = [2 * ((k + 1) % SIDES), 2 * ((k + 1) % SIDES) + 1];
    triangles.push(low, nextHigh, nextLow, low, high, nextHigh);
    triangles.push(2 * SIDES, low, nextLow, 2 * SIDES + 1, nextHigh, high);
  }
  points.push(0, -3, 0, 0, 3, 0);
  const item = w.editor.document.addMesh(w.store, {
    name,
    positions: Float64Array.from(points),
    indices: Uint32Array.from(triangles),
    center: [0, 0, 0],
    radius: Math.hypot(2, 3),
    volumeId: null,
    preset: null,
  });
  w.editor.select(item.mesh);
  await w.settle();
  return item;
}

async function putAt({ mesh }: Item, translation: Vec3, angle = 0): Promise<void> {
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  await w.editor.runner.run({ label: "Move" }, async () =>
    w.store.setPlacement(mesh, { rotation: [cos, -sin, 0, sin, cos, 0, 0, 0, 1], translation }),
  );
  await w.settle();
}

describe("a fitted primitive", () => {
  const boxOf = ({ mesh }: Item) => {
    const box = worldBounds(readPlacedMesh(w.store.scene, mesh))!;
    return [...box.min, ...box.max];
  };
  const align = async () => {
    const placement = await tool.commands.alignToFit.execute();
    await w.settle();
    return placement;
  };
  beforeEach(() => tool.set({ kind: "cylinder", datumAxis: "posX" }));

  it("is found on a mesh, a locked one too, with nothing to undo", async () => {
    w.editor.document.setMeshLocked(bar.mesh, true);
    w.editor.document.setMetrology({ showPrimitiveOverlay: false });
    const asked = vi.spyOn(w.scene.inspect, "fitPrimitive");
    const found = await tool.commands.fitPrimitive.execute();
    await w.settle();
    expect(asked).toHaveBeenLastCalledWith(bar.mesh, { kind: "cylinder" });
    expect(found!.primitive.kind).toBe("cylinder");
    expect(metrology()).toMatchObject({ fittedPrimitive: { mesh: bar.mesh }, showPrimitiveOverlay: true });
    expect(metrology().fittedPrimitive!.report).toBe(found);
    expect(w.counts()).toEqual(allDone());
    // Its numbers are there to see: there is no more to say.
    expect(report()).toBeNull();
    tool.clearFit();
    expect(metrology().fittedPrimitive).toBeNull();
  });

  it("is put on an axis with its mesh as one step, which a lock holds", async () => {
    expect(tool.commands.alignToFit.canExecute()).toBe(false);
    await tool.commands.fitPrimitive.execute();
    expect(tool.commands.alignToFit.canExecute()).toBe(true);
    w.editor.document.setMeshLocked(bar.mesh, true);
    expect(tool.commands.alignToFit.canExecute()).toBe(false);
    expect(await align()).toBeUndefined();
    expect(w.counts()).toEqual(allDone());
    w.editor.document.setMeshLocked(bar.mesh, false);

    expect(await align()).toBeDefined();
    expect(boxOf(bar).map(Math.abs)).toEqual(near([3, 2, 2, 3, 2, 2]));
    expect(w.counts()).toEqual(allDone("Align to Fitted Primitive"));
    expect(w.editor.view.getSnapshot().historyStack.steps[0].detail).toBe("Bar");
    expect(report()).toEqual({
      label: "Align to Fitted Primitive",
      text: "The cylinder is at the origin, along +X",
      error: false,
      mesh: bar.mesh,
    });
    w.editor.undo();
    await w.settle();
    expect(boxOf(bar)).toEqual(near([-2, -3, -2, 2, 3, 2]));
  });

  it("is where its mesh is by then", async () => {
    /** Where a new bar lies along X once `between` came after the fit. */
    const alongX = async (between: (item: Item) => unknown) => {
      const item = await addBar("Another");
      await tool.commands.fitPrimitive.execute();
      await between(item);
      await w.settle();
      tool.set({ datumAxis: "posX" });
      expect(await align()).toBeDefined();
      return boxOf(item);
    };
    const alongZ = () => {
      tool.set({ datumAxis: "posZ" });
      return align();
    };
    const same = near(await alongX(() => {}));
    expect(await alongX(alongZ)).toEqual(same);
    expect(await alongX(align)).toEqual(same);
    expect(await alongX((item) => putAt(item, [5, -3, 2], 1))).toEqual(same);
    expect(
      await alongX(async () => {
        await alongZ();
        await w.editor.toolbox.get(PlacementTool)!.commands.applyTransform.execute();
      }),
    ).toEqual(same);
  });

  it("is no matter for another mesh than its own, and goes with that", async () => {
    await tool.commands.fitPrimitive.execute();
    const other = await addBar("Other");
    const before = boxOf(other);
    expect(tool.commands.alignToFit.canExecute()).toBe(false);
    expect(await align()).toBeUndefined();
    expect(boxOf(other)).toEqual(before);
    w.editor.commands.remove.execute([bar.mesh]);
    await w.settle();
    expect(metrology().fittedPrimitive).toBeNull();
  });

  it("says why there is none", async () => {
    vi.spyOn(w.scene.inspect, "fitPrimitive").mockRejectedValueOnce(new Error("no room"));
    await tool.commands.fitPrimitive.execute();
    expect(report()).toMatchObject({ label: "Fit Primitive", text: "no room", error: true });
    expect(metrology().fittedPrimitive).toBeNull();
  });
});

describe("the slices", () => {
  const slice = () => tool.commands.sliceContours.execute();
  const keep = async () => {
    await tool.commands.keepContours.execute();
    await w.settle();
  };

  it("go through the middle of the mesh as it lies, or beside it along their normal", async () => {
    const one = vi.spyOn(w.scene.inspect, "sliceContours");
    const several = vi.spyOn(w.scene.inspect, "sliceContourStack");
    await putAt(bar, [10, 20, 30]);
    w.editor.document.setMeshLocked(bar.mesh, true);
    await slice();
    expect(one).toHaveBeenLastCalledWith(bar.mesh, near([10, 20, 30]), [0, 0, 1]);
    tool.setContours({ axis: "y", offset: 1.5 });
    await slice();
    expect(one).toHaveBeenLastCalledWith(bar.mesh, near([10, 21.5, 30]), [0, 1, 0]);
    tool.setContours({ axis: "custom", normal: [0, 3, 4], offset: 5 });
    await slice();
    expect(one).toHaveBeenLastCalledWith(bar.mesh, near([10, 23, 34]), near([0, 0.6, 0.8]));
    expect(several).not.toHaveBeenCalled();

    tool.setContours({ axis: "y", offset: -1, count: 3, step: 0.5 });
    w.editor.document.setMetrology({ showContoursOverlay: false });
    const slices = await slice();
    expect(several).toHaveBeenLastCalledWith(bar.mesh, near([10, 19, 30]), [0, 1, 0], 0.5, 3);
    expect(slices).toHaveLength(3);
    expect(metrology()).toMatchObject({ contourSlices: { mesh: bar.mesh }, showContoursOverlay: true });
    expect(metrology().contourSlices!.slices).toBe(slices);
    expect(w.counts()).toEqual(allDone("Move"));
    expect(report()).toBeNull();
  });

  it("take only numbers that make sense", () => {
    const { contours } = tool.getSnapshot();
    const typed = (change: Parameters<InspectMetrologyTool["setContours"]>[0]) => {
      tool.setContours(change);
      return tool.getSnapshot().contours;
    };
    expect([0, 2.4, 250].map((count) => typed({ count }).count)).toEqual([1, 2, 100]);
    expect(typed({ step: 0 }).step).toBe(0.001);
    const before = typed({ count: 4, step: 2, offset: -3, normal: [1, 2, 3] });
    expect(typed({ count: Number.NaN, step: Number.NaN, offset: Number.NaN, normal: [1, Number.NaN, 3] })).toEqual(before);
    expect(before).toEqual({ ...contours, count: 4, step: 2, offset: -3, normal: [1, 2, 3] });
  });

  it("are kept as polylines named after the mesh that was sliced, as one step", async () => {
    expect(tool.commands.keepContours.canExecute()).toBe(false);
    tool.setContours({ axis: "y", count: 2 });
    await slice();
    w.editor.document.setMeshLocked(bar.mesh, true);
    await addBar("Other");
    await keep();
    expect(doc().polylines.map((p) => p.name)).toEqual(["Bar contour 1", "Bar contour 2"]);
    expect(report()).toMatchObject({ label: "Keep Contours", text: 'Kept 2 polylines, "Bar contour 1" to "Bar contour 2".' });
    expect(w.counts()).toEqual(allDone("Keep Contours"));
    expect(w.editor.view.getSnapshot().historyStack.steps[0].detail).toBe("Bar contour");

    tool.clearContours();
    expect([metrology().contourSlices, report()]).toEqual([null, null]);
    expect(doc().polylines).toHaveLength(2);
  });

  it("are nothing to keep beside the mesh, and go with it", async () => {
    tool.setContours({ offset: 50 });
    await slice();
    expect(metrology().contourSlices!.slices).toHaveLength(1);
    expect(tool.commands.keepContours.canExecute()).toBe(false);
    w.editor.commands.remove.execute([bar.mesh]);
    await w.settle();
    expect(metrology().contourSlices).toBeNull();
    expect(tool.commands.sliceContours.canExecute()).toBe(false);
  });
});
