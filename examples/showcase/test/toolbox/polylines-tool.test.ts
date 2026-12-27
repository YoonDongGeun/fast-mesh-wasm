// What the polyline tool does without its panel: it works on the selected
// polylines, or on the only one, with lengths that go by their size, and says
// how that went. That each is one step is in `transactions/one-shot-add`.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultLengths, PolylinesTool } from "../../src/features/polylines/tools/polylines-tool";
import { makeCurve, type Polyline } from "../../src/features/polylines/ux/polyline";
import { downloadReportText } from "../../src/io/report";
import { allDone, createWorkerEditor, type WorkerEditor } from "../helpers/worker-editor";

vi.mock("../../src/io/report", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/io/report")>()),
  downloadReportText: vi.fn(),
}));

let w: WorkerEditor;
let tool: PolylinesTool;

beforeEach(async () => {
  w = await createWorkerEditor([PolylinesTool]);
  tool = w.editor.toolbox.get(PolylinesTool)!;
});

afterEach(() => {
  vi.mocked(downloadReportText).mockReset();
  vi.restoreAllMocks();
  w.dispose();
});

/** A square of 10 mm with a point more than it needs. */
const RIM = makeCurve([0, 0, 0, 5, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0], true)!;
const LINE = makeCurve([0, 0, 5, 20, 0, 5], false)!;

/** Puts polylines there as a project does: they are not in the undo history. */
function put(curves: Record<string, typeof RIM>): Polyline[] {
  const { document } = w.editor;
  document.resetPolylines(
    Object.entries(curves).map(([name, curve]) => ({
      ...curve,
      id: document.newPolylineId(),
      name,
      color: 0xffffff,
      visible: true,
    })),
  );
  return [...polylines()];
}

const polylines = () => w.editor.document.getSnapshot().polylines;
const select = (...of: readonly Polyline[]) => w.editor.document.selectPolylines(of.map((p) => p.id));
const names = () => polylines().map((p) => p.name);
const report = () => tool.getSnapshot().report;
/** The commands that change or make something. */
const edits = () => {
  const { simplify, resample, offset, tube, extrude } = tool.commands;
  return [simplify, resample, offset, tube, extrude];
};

describe("what it works on", () => {
  it("is what is selected, or else the only one there is", () => {
    expect(tool.active).toEqual([]);
    expect(edits().map((command) => command.canExecute())).toEqual([false, false, false, false, false]);
    const [rim] = put({ Rim: RIM });
    expect(tool.active).toEqual([rim]);
    expect(edits().map((command) => command.canExecute())).toEqual([true, true, true, true, true]);
    const [, line] = put({ Rim: RIM, Line: LINE });
    expect(tool.active).toEqual([]);
    select(line);
    expect(tool.active).toEqual([line]);
  });

  it("gives the lengths, until they are typed", () => {
    const [rim, line] = put({ Rim: RIM, Line: LINE });
    select(rim);
    expect(tool.lengths).toEqual(defaultLengths(Math.hypot(10, 10), 40));
    tool.setLength("radius", 3);
    select(line);
    expect(tool.lengths).toEqual({ ...defaultLengths(20, 20), radius: 3 });
    // For both the box around them, and the length of one of them on average.
    select(rim, line);
    expect(tool.lengths).toEqual({ ...defaultLengths(Math.hypot(20, 10, 5), 30), radius: 3 });
  });

  it("is looked up anew only when it is another: the panel asks often", () => {
    const [rim] = put({ Rim: RIM });
    const { active } = tool;
    w.editor.document.setMulti([]);
    expect(tool.active).toBe(active);
    w.editor.document.setPolylineDisplay([rim.id], { name: "Edge" });
    expect(tool.active.map((p) => p.name)).toEqual(["Edge"]);
  });
});

describe("a command", () => {
  it("says what it left", async () => {
    put({ Rim: RIM });
    await tool.commands.simplify.execute();
    expect(report()).toMatchObject({ label: "Simplify Polylines", text: "5 points → 4", error: false, mesh: null });
    await w.settle();
    await tool.commands.simplify.execute();
    expect(report()).toMatchObject({ label: "Simplify Polylines", text: "nothing to change" });
    await w.settle();
    tool.setLength("spacing", 5);
    await tool.commands.resample.execute();
    expect(report()).toMatchObject({ label: "Resample Polylines", text: "4 points → 8" });
    await w.settle();
    expect(w.counts()).toEqual(allDone("Simplify Polylines", "Resample Polylines"));
  });

  it("adds the curves beside them, and selects those", async () => {
    put({ Rim: RIM });
    tool.setLength("offset", 2);
    tool.set({ corners: "sharp" });
    await tool.commands.offset.execute();
    expect(names()).toEqual(["Rim", "Rim offset"]);
    expect(tool.active.map((p) => [p.name, p.points.length / 3])).toEqual([["Rim offset", 4]]);
    expect(report()).toMatchObject({ label: "Offset Polylines", text: "1 polyline at 2 mm" });
  });

  it("makes a tube of each, as thick and as round as asked for", async () => {
    select(...put({ Rim: RIM, Line: LINE }));
    tool.setLength("radius", 0.5);
    tool.set({ sides: 8 });
    const made = await tool.commands.tube.execute();
    expect(made?.map((item) => item.name)).toEqual(["Rim tube", "Line tube"]);
    // A ring of 5 legs, and a leg with an end at both sides.
    expect(report()).toMatchObject({ label: "Tube", text: `2 tubes, ${2 * 8 * 5 + 2 * 8 + 2 * 8} triangles` });
    await w.settle();
    expect(w.editor.view.getSnapshot().historyStack.steps[0]).toMatchObject({ label: "Tube", detail: "2 polylines" });
  });

  it("tells of a tube that overlaps itself", async () => {
    const arc = Array.from({ length: 13 }, (_, k) => [Math.cos((k * Math.PI) / 12), Math.sin((k * Math.PI) / 12), 0]);
    put({ Hook: makeCurve(arc.flat(), false)! });
    tool.setLength("radius", 3);
    await tool.commands.tube.execute();
    expect(report()?.text).toBe(
      "1 tube, 416 triangles, overlapping where a curve bends tighter than the radius (12 places)",
    );
  });

  it("makes a solid of the closed ones, to one side or to both", async () => {
    put({ Rim: RIM });
    tool.setLength("depth", 4);
    const up = await tool.commands.extrude.execute();
    await w.settle();
    expect(report()).toMatchObject({ label: "Extrude", text: "1 solid, 12 triangles" });
    tool.set({ side: "both" });
    const both = await tool.commands.extrude.execute();
    await w.settle();
    // The curve lies at height 0: the first solid stands on it, the second has it in the middle.
    expect([up, both].map((made) => made![0].center)).toEqual([[5, 5, 2], [5, 5, 0]]);
  });

  it("says why it cannot, and leaves everything as it was", async () => {
    const before = put({ Line: LINE });
    await tool.commands.extrude.execute();
    await w.settle();
    const why = '"Line" is open: only closed polylines can be extruded.';
    expect(report()).toMatchObject({ label: "Extrude", text: why, error: true });
    expect(w.editor.view.getSnapshot().toast?.message).toBe(`Extrude failed: ${why}`);
    expect(polylines()).toEqual(before);
    expect(w.counts()).toEqual(allDone());
  });

  it("does nothing, and says nothing, once they are gone", async () => {
    put({ Rim: RIM });
    let land = () => {};
    void w.editor.transactions.begin({ label: "Stroke", changes: [] })?.commit(new Promise<void>((done) => (land = done)));
    const asked = tool.commands.tube.execute();
    w.editor.document.resetPolylines([]);
    land();
    await asked;
    await w.settle();
    expect(report()).toBeNull();
    expect(w.editor.view.getSnapshot().toast).toBeNull();
    expect(w.counts()).toEqual(allDone());
  });
});

describe("Export", () => {
  const saved = () => vi.mocked(downloadReportText).mock.calls.map(([, name, mime]) => [name, mime]);

  it("saves what is selected, by its name", async () => {
    const [rim] = put({ Rim: RIM, Line: LINE });
    select(rim);
    await tool.commands.exportAs.execute("svg");
    await tool.commands.exportAs.execute("dxf");
    expect(saved()).toEqual([["Rim.svg", "image/svg+xml"], ["Rim.dxf", "application/dxf"]]);
    expect(report()).toMatchObject({ label: "Export Polylines", text: "1 polyline to Rim.dxf (mm)" });
    expect(w.counts()).toEqual(allDone());
  });

  it("saves all that show when none is selected, flat in the plane asked for", async () => {
    const [, line] = put({ Rim: RIM, Line: LINE });
    tool.set({ plane: "z" });
    await tool.commands.exportAs.execute("dxf");
    expect(saved()).toEqual([["polylines.dxf", "application/dxf"]]);
    expect(report()?.text).toBe("2 polylines to polylines.dxf (mm), flattened: they span 5 mm across the plane");
    w.editor.document.setPolylineDisplay([line.id], { visible: false });
    await tool.commands.exportAs.execute("dxf");
    expect(report()?.text).toBe("1 polyline to Rim.dxf (mm)");
  });

  it("has nothing to do when none shows", () => {
    expect(tool.commands.exportAs.canExecute("svg")).toBe(false);
    const [rim, line] = put({ Rim: RIM, Line: LINE });
    expect(tool.commands.exportAs.canExecute("svg")).toBe(true);
    w.editor.document.setPolylineDisplay([rim.id, line.id], { visible: false });
    expect(tool.commands.exportAs.canExecute("svg")).toBe(false);
  });
});
