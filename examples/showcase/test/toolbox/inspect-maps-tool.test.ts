// The Color Maps tool without its panel: the surface field, which the document
// keeps, and the inspect maps, which follow the changes of their mesh. The engine
// is in a real Worker. How a map is read and coloured is in `inspect-maps.test.ts`.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Item } from "../../src/editor-core/document/types";
import { InspectMapsTool, MAP_REFRESH_MS } from "../../src/features/inspect/tools/inspect-maps-tool";
import { hold } from "../helpers/hold";
import { lookFromFront } from "../helpers/pointer";
import { allDone, createWorkerEditor, type WorkerEditor } from "../helpers/worker-editor";

let w: WorkerEditor;
let tool: InspectMapsTool;
let box: Item;

beforeEach(async () => {
  w = await createWorkerEditor([InspectMapsTool]);
  tool = w.editor.toolbox.get(InspectMapsTool)!;
  box = w.addCube("Box");
  w.editor.select(box.mesh);
  await w.settle();
});

afterEach(() => {
  vi.restoreAllMocks();
  w.dispose();
});

const doc = () => w.editor.document.getSnapshot();
const report = () => tool.getSnapshot().report;

async function addOther(): Promise<Item> {
  const other = w.addCube("Other", 1, [5, 0, 0]);
  await w.settle();
  return other;
}

describe("the surface field", () => {
  const apply: InspectMapsTool["commands"]["applyField"]["execute"] = (...args) =>
    tool.commands.applyField.execute(...args);
  const can: InspectMapsTool["commands"]["applyField"]["canExecute"] = (...args) =>
    tool.commands.applyField.canExecute(...args);
  const names = () => [tool.fieldItem?.name, tool.fieldTarget?.name];
  const NO_FIELD = { surfaceField: { mode: "none" }, activeField: { mesh: null, field: null }, lastFieldSummary: null };

  it("colours a mesh, a locked one too, over the range of what it finds, with nothing to undo", async () => {
    const other = await addOther();
    w.editor.document.setMeshLocked(box.mesh, true);
    const found = await apply({ mode: "distance" });
    await w.settle();
    expect(doc().surfaceField).toMatchObject({ mode: "distance", mesh: box.mesh, target: other.mesh, min: 3, max: 5 });
    expect(doc().lastFieldSummary).toMatchObject({ min: 3, max: 5, mean: 4, count: 8 });
    expect(doc().lastFieldSummary).toEqual(found!.summary);
    expect(w.counts()).toEqual(allDone());
    // The colours are there to see: there is no more to say.
    expect(report()).toBeNull();
  });

  it("is the distance to another mesh only", async () => {
    await apply({ mode: "thickness" });
    const { surfaceField } = doc();
    expect(can({ mode: "distance" })).toBe(false);
    expect(await apply({ mode: "distance" })).toBeUndefined();
    const other = await addOther();
    expect([can({ mode: "distance", target: box.mesh }), can({ mode: "distance" })]).toEqual([false, true]);
    expect(await apply({ mode: "distance", target: box.mesh })).toBeUndefined();
    expect(doc().surfaceField).toBe(surfaceField);
    expect(doc().lastFieldSummary).not.toBeNull();
    await apply({ mode: "distance" });
    expect(doc().surfaceField.target).toBe(other.mesh);
  });

  it("is of the mesh it was asked for, whichever is selected, until another is picked", async () => {
    const other = await addOther();
    await apply({ mode: "distance" });
    w.editor.select(other.mesh);
    expect(names()).toEqual(["Box", "Other"]);
    await apply({ mesh: other.mesh });
    expect(names()).toEqual(["Other", "Box"]);
    expect(doc().surfaceField).toMatchObject({ mode: "distance", mesh: other.mesh, target: box.mesh });

    tool.clearField();
    await apply({ mode: "thickness", mesh: box.mesh });
    w.editor.commands.remove.execute([box.mesh]);
    await w.settle();
    // The one that is selected takes its place.
    expect(names()).toEqual(["Other", undefined]);
  });

  it("is only coloured anew with another colour map or range", async () => {
    const asked = vi.spyOn(w.scene.inspect, "fieldValues");
    await apply({ mode: "thickness" });
    const { field } = doc().activeField;
    const { min, max } = doc().lastFieldSummary!;
    const colour = vi.spyOn(w.scene.inspect, "setColoring");
    tool.styleField({ map: "viridis" });
    tool.styleField({ min: 0.5 });
    tool.styleField({ max: 4 });
    expect(colour).toHaveBeenLastCalledWith(box.mesh, { field, map: "viridis", range: [0.5, 4] });
    tool.fitFieldRange();
    expect(colour).toHaveBeenLastCalledWith(box.mesh, { field, map: "viridis", range: [min, max] });
    expect(doc().surfaceField).toMatchObject({ map: "viridis", min, max });
    // One value alone has no range: it gets one.
    w.editor.document.setLastFieldSummary({ min: 2, max: 2, mean: 2, count: 8 });
    tool.fitFieldRange();
    expect(colour).toHaveBeenLastCalledWith(box.mesh, { field, map: "viridis", range: [2, 3] });
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it("is looked for again with another limit, and keeps its range", async () => {
    await addOther();
    await apply({ mode: "distance" });
    tool.styleField({ min: 1, max: 2 });
    await tool.setFieldLimit(4);
    expect(doc().surfaceField).toMatchObject({ mode: "distance", maxDistance: 4, min: 1, max: 2 });
    // What is farther away has no value.
    expect(doc().lastFieldSummary).toMatchObject({ min: 3, max: 3, count: 4 });
    await tool.setFieldLimit(0);
    expect(doc().surfaceField.maxDistance).toBe(0.01);
  });

  it("goes with its mesh, and with the mesh it is measured to", async () => {
    const other = await addOther();
    await apply({ mode: "distance" });
    w.editor.commands.remove.execute([other.mesh]);
    await w.settle();
    expect(doc()).toMatchObject({ ...NO_FIELD, surfaceField: { mode: "none", target: null } });
    // Also if something still held on to that mesh, the engine is not asked about it.
    const show = vi.spyOn(w.store, "setDisplay");
    w.editor.document.setSurfaceField({ mode: "distance", mesh: box.mesh, target: other.mesh });
    tool.styleField({ map: "viridis" });
    expect(show).not.toHaveBeenCalled();
    tool.clearField();

    await apply({ mode: "thickness" });
    w.editor.commands.remove.execute([box.mesh]);
    await w.settle();
    expect(doc()).toMatchObject(NO_FIELD);
  });

  it("says why there is none, and leaves none behind", async () => {
    vi.spyOn(w.scene.inspect, "fieldValues").mockRejectedValueOnce(new Error("no room"));
    await apply({ mode: "thickness" });
    expect(report()).toEqual({ label: "Apply Surface Field", text: "no room", error: true, mesh: box.mesh });
    expect(w.editor.view.getSnapshot().toast?.message).toBe("Apply Surface Field failed: no room");
    expect(doc()).toMatchObject(NO_FIELD);
    await apply({ mode: "thickness" });
    expect(report()).toBeNull();
    expect(doc().surfaceField.mode).toBe("thickness");
  });

  it("is taken off, but not from under a command that runs", async () => {
    await apply({ mode: "gaussianCurvature" });
    expect(doc().surfaceFieldValues?.mesh).toBe(box.mesh);
    let finish = () => {};
    const other = w.editor.runner.run(
      { label: "Another", recordHistory: false },
      () => new Promise<void>((resolve) => (finish = resolve)),
    );
    tool.clearField();
    expect(doc().surfaceField.mode).toBe("gaussianCurvature");
    finish();
    await other;
    tool.clearField();
    expect(doc()).toMatchObject({ ...NO_FIELD, surfaceFieldValues: null });
  });
});

describe("an inspect map", () => {
  const PULL = { op: "setPositions", vertices: [6], positions: Float64Array.from([1, 1, 4]) } as const;
  const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const error = () => tool.getSnapshot().error;

  /** Shows the map of the settings with `change`. */
  async function show(change: Parameters<InspectMapsTool["setMap"]>[0] = {}) {
    tool.setMap(change);
    tool.showMap();
    await vi.waitFor(() => expect(tool.getSnapshot()).toMatchObject({ busy: false }));
    expect([error(), tool.shownMap]).toEqual([null, expect.anything()]);
    return tool.shownMap!;
  }

  /** Pulls a corner of the box, as a tool of the editor would. */
  async function pull(): Promise<void> {
    await w.editor.runner.run({ label: "Pull" }, async () => void (await w.store.edit(box.mesh, [PULL])));
    await w.settle();
  }

  it("colours the selected mesh, and is only coloured anew for a tolerance", async () => {
    const other = await addOther();
    const asked = vi.spyOn(w.scene.inspect, "meshDeviation");
    expect(await show()).toMatchObject({ request: { mesh: box.mesh, reference: other.mesh, signed: false } });
    expect(doc().surfaceFieldValues).toMatchObject({ mesh: box.mesh, map: "coolwarm" });
    tool.setMap({ toleranceOn: true, tolerance: 0.25 });
    expect(doc().surfaceFieldValues?.band).toMatchObject({ lo: -0.25, hi: 0.25 });
    expect(asked).toHaveBeenCalledTimes(1);
    tool.setMap({ signed: true });
    await vi.waitFor(() => expect(tool.shownMap?.request).toMatchObject({ signed: true }));
    expect(asked).toHaveBeenCalledTimes(2);
    expect(doc().surfaceFieldValues?.band).toMatchObject({ lo: -0.25, hi: 0.25 });
    expect(w.counts()).toEqual(allDone());
  });

  it("needs a mesh, and a deviation a second one", async () => {
    expect(tool.reference).toBeNull();
    tool.showMap();
    expect(error()).toBe("Load a second mesh to measure the deviation against.");
    w.editor.select(null);
    tool.showMap();
    expect(error()).toBe("Select a mesh to map.");
    expect(tool.getSnapshot()).toMatchObject({ map: null, busy: false });
    const other = await addOther();
    w.editor.select(other.mesh);
    expect(tool.reference).toBe(box.mesh);
    await show();
  });

  it("goes by the threshold of its measure, and by which way is up in the view", async () => {
    tool.setMap({ kind: "quality", threshold: 3 });
    tool.setMap({ metric: "minAngleDeg" });
    expect(tool.getSnapshot().settings.threshold).toBe(10);
    lookFromFront(w.editor);
    expect(await show({ kind: "overhang" })).toMatchObject({ request: { direction: [0, 0, 1] } });
    expect(await show({ buildFrom: "viewUp" })).toMatchObject({ request: { direction: [0, 1, 0] } });
  });

  it("follows the changes of its mesh once they settle", async () => {
    w.editor.openTool("inspectMaps");
    const first = await show({ kind: "quality" });
    w.editor.pointer.setDragging(true);
    await pull();
    await wait(2 * MAP_REFRESH_MS);
    expect(tool.shownMap).toBe(first);
    w.editor.pointer.setDragging(false);
    await vi.waitFor(() => expect(tool.shownMap).not.toBe(first));
    expect(tool.shownMap).toMatchObject({ request: first.request });
    expect(tool.shownMap!.readout).not.toEqual(first.readout);
  });

  it("stays when the tool is closed, and follows what changed meanwhile when it is opened again", async () => {
    w.editor.openTool("inspectMaps");
    const first = await show({ kind: "quality" });
    w.editor.closeTool();
    await pull();
    await wait(2 * MAP_REFRESH_MS);
    expect(tool.shownMap).toBe(first);
    w.editor.openTool("inspectMaps");
    await vi.waitFor(() => expect(tool.shownMap).not.toBe(first));
    expect(tool.shownMap!.readout).not.toEqual(first.readout);
  });

  it("goes with its mesh and with its reference, also while the tool is closed", async () => {
    for (const goes of ["Box", "Other"]) {
      const other = w.addCube("Other", 1.5);
      await w.settle();
      await show({ kind: "deviation" });
      w.editor.commands.remove.execute([(goes === "Box" ? box : other).mesh]);
      await w.settle();
      expect([tool.shownMap, doc().surfaceFieldValues], goes).toEqual([null, null]);
      w.editor.undo();
      await w.settle();
      expect(tool.shownMap, goes).toBeNull();
      w.editor.commands.remove.execute([other.mesh]);
      w.editor.select(box.mesh);
      await w.settle();
    }
  });

  it("has a bar beside the view that says what its colours mean, for as long as it shows", async () => {
    const bar = () => doc().activeColorbar;
    await show({ kind: "quality" });
    expect(bar()).toMatchObject({ title: "Quality", unit: "", ticks: ["10", "1"], band: { label: "above 10" } });
    await addOther();
    await show({ kind: "deviation", toleranceOn: true, tolerance: 25.4 });
    expect(bar()).toMatchObject({ title: "Deviation", unit: "mm", band: { label: "within 25.4 mm" } });
    w.editor.view.setUnits("in");
    expect(bar()).toMatchObject({ unit: "in", band: { label: "within 1 in" } });
    // Another colouring takes its place.
    await tool.commands.applyField.execute({ mode: "thickness" });
    expect(bar()).toBeNull();
    await show({ kind: "quality" });
    expect(bar()).not.toBeNull();
    w.editor.commands.remove.execute([box.mesh]);
    await w.settle();
    expect(bar()).toBeNull();
  });

  it("is given up when it is cleared, and when another is asked for", async () => {
    const asked = hold(w, "triangleQuality");
    tool.setMap({ kind: "quality" });
    tool.showMap();
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    expect(tool.getSnapshot().busy).toBe(true);
    tool.clearMap();
    expect(tool.getSnapshot().busy).toBe(false);
    asked[0].answer();
    await w.settle();
    expect(tool.shownMap).toBeNull();

    tool.showMap();
    await vi.waitFor(() => expect(asked).toHaveLength(2));
    tool.setMap({ threshold: 5 });
    tool.showMap();
    await vi.waitFor(() => expect(asked).toHaveLength(3));
    asked[2].answer();
    await vi.waitFor(() => expect(tool.shownMap?.request).toMatchObject({ threshold: 5 }));
    asked[1].answer();
    await w.settle();
    expect(tool.shownMap?.request).toMatchObject({ threshold: 5 });
    tool.clearMap();
    expect([tool.shownMap, doc().surfaceFieldValues]).toEqual([null, null]);
  });

  it("is looked for no further once a mesh of it has gone; one of other meshes is", async () => {
    const other = await addOther();
    const quality = await show({ kind: "quality" });
    const asked = hold(w, "meshDeviation");
    tool.setMap({ kind: "deviation" });
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    w.editor.commands.remove.execute([other.mesh]);
    expect(tool.getSnapshot().busy).toBe(false);
    asked[0].answer();
    await w.settle();
    expect([error(), tool.shownMap]).toEqual([null, quality]);

    const [third, fourth] = [w.addCube("Third", 1.5), w.addCube("Fourth", 2)];
    w.editor.select(third.mesh);
    await w.settle();
    tool.setMap({ reference: fourth.mesh });
    await vi.waitFor(() => expect(asked).toHaveLength(2)); // For the box still, which shows one.
    tool.showMap();
    await vi.waitFor(() => expect(asked).toHaveLength(3));
    w.editor.commands.remove.execute([box.mesh]);
    expect([tool.shownMap, tool.getSnapshot().busy]).toEqual([null, true]);
    asked[2].answer();
    await vi.waitFor(() => expect(tool.shownMap?.request).toMatchObject({ mesh: third.mesh, reference: fourth.mesh }));
  });

  it("says why there is none", async () => {
    vi.spyOn(w.scene.inspect, "triangleQuality").mockRejectedValueOnce(new Error("no room"));
    tool.setMap({ kind: "quality" });
    tool.showMap();
    await vi.waitFor(() => expect(error()).toBe("no room"));
    expect(tool.getSnapshot()).toMatchObject({ busy: false, map: null });
    await show();
  });
});
