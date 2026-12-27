// What the export tool saves, without its panel: a mesh, the contours of the
// section, the collision summary, and a height map with the scale of it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/io/report", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/io/report")>()),
  downloadBytes: vi.fn(),
  downloadReportText: vi.fn(),
}));
vi.mock("../../src/io/export", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/io/export")>()),
  downloadMesh: vi.fn(),
}));

import type { Item } from "../../src/editor-core/document/types";
import { inspect } from "../../src/editor-core/state/readouts";
import { ExportTool } from "../../src/features/home/tools/export-tool";
import { addSection, moveSection } from "../../src/features/inspect/ux/section-clip";
import { downloadMesh } from "../../src/io/export";
import { downloadBytes, downloadReportText } from "../../src/io/report";
import { lookFromFront } from "../helpers/pointer";
import { allDone, createWorkerEditor, type WorkerEditor } from "../helpers/worker-editor";

let w: WorkerEditor;
let tool: ExportTool;

beforeEach(async () => {
  w = await createWorkerEditor([ExportTool]);
  tool = w.editor.toolbox.get(ExportTool)!;
});

afterEach(() => {
  inspect.collision.readouts = null;
  vi.clearAllMocks();
  w.dispose();
});

const report = () => tool.getSnapshot().report;
const commands = () => tool.commands;
/** The files saved as text: their name, their kind and what is in them. */
const texts = () => vi.mocked(downloadReportText).mock.calls.map(([text, name, mime]) => ({ name, mime, text }));

describe("a mesh", () => {
  it("is the one picked, else the selected one, else the first", async () => {
    expect(commands().mesh.canExecute()).toBe(false);
    const [a, b, c] = ["A", "B", "C"].map((name, k) => w.addCube(name, 1, [4 * k, 0, 0]));
    await w.settle();
    const saved = async () => {
      await commands().mesh.execute();
      const [scene, mesh, name, format] = vi.mocked(downloadMesh).mock.lastCall!;
      expect(scene).toBe(w.scene);
      return { mesh, name, format };
    };
    expect(await saved()).toEqual({ mesh: a.mesh, name: "A", format: "stl" });
    expect(report()).toMatchObject({ label: "Export Mesh", text: "A.stl", error: false, mesh: a.mesh });
    w.store.select(b.mesh);
    expect(await saved()).toEqual({ mesh: b.mesh, name: "B", format: "stl" });
    tool.set({ picked: c.mesh, format: "obj" });
    expect(await saved()).toEqual({ mesh: c.mesh, name: "C", format: "obj" });
    expect(report()?.text).toBe("C.obj");
    expect(w.counts()).toEqual(allDone());
    w.editor.document.removeMesh(w.store, c);
    expect(tool.item?.name).toBe("B");
    expect(tool.getSnapshot().picked).toBeNull();
  });

  it("says why it could not be saved", async () => {
    w.addCube("A");
    await w.settle();
    vi.mocked(downloadMesh).mockImplementationOnce(() => {
      throw new Error("no triangles");
    });
    await commands().mesh.execute();
    expect(report()).toMatchObject({ label: "Export Mesh", text: "no triangles", error: true });
  });
});

describe("the section", () => {
  it("is saved as a drawing of its contours", async () => {
    expect(commands().section.canExecute("dxf")).toBe(false);
    addSection(w.editor, w.addCube("Box"));
    await w.settle();
    await commands().section.execute("dxf");
    expect(report()).toMatchObject({ label: "Export Section", text: "section.dxf", error: false, mesh: null });
    await commands().section.execute("svg");
    expect(report()?.text).toBe("section.svg");
    expect(texts()).toEqual([
      { name: "section.dxf", mime: "application/dxf", text: expect.stringContaining("LWPOLYLINE") },
      { name: "section.svg", mime: "image/svg+xml", text: expect.stringContaining("<polygon") },
    ]);
    moveSection(w.editor, { origin: [0, 0, 50], normal: [0, 0, 1] });
    await w.settle();
    await commands().section.execute("svg");
    expect(report()).toMatchObject({ text: "The section has no contours to export yet.", error: true });
    expect(texts()).toHaveLength(2);
  });
});

describe("the collision summary", () => {
  it("is saved in the display unit, once there is one", async () => {
    const [a, b] = [w.addCube("A"), w.addCube("B", 1, [30, 0, 0])];
    await w.settle();
    await commands().collisions.execute();
    const missing = "There is no collision summary yet: pick a pair or tick a group first.";
    expect(report()).toMatchObject({ label: "Export Collision Summary", text: missing, error: true });
    w.editor.document.pick("a", a.mesh);
    w.editor.document.pick("b", b.mesh);
    w.editor.view.setUnits("in");
    inspect.collision.readouts = {
      penetration: null,
      bound: Infinity,
      gap: 50.8,
      intersects: false,
      contacts: { a: 0, b: 0 },
    };
    await commands().collisions.execute();
    expect(texts()).toEqual([
      {
        name: "collision-summary.csv",
        mime: "text/csv",
        text: "mesh_a,mesh_b,min_gap_in,intersects,max_depth_in\nA,B,2,no,\n",
      },
    ]);
    expect(report()).toMatchObject({ text: "collision-summary.csv", error: false });
  });
});

describe("a height map", () => {
  const images = () => vi.mocked(downloadBytes).mock.calls.map(([, name]) => name);
  let box: Item;

  beforeEach(async () => {
    box = w.addCube("Box", 1, [0, 10, 0]);
    await w.settle();
    tool.setHeightMap({ resolution: 32 });
    w.editor.openTool("export");
  });

  it("is an image, and a file with its scale; a command may run meanwhile", async () => {
    const saving = tool.saveHeightMap();
    expect(tool.getSnapshot().progress).toBe(0);
    expect(w.editor.runner.busy).toBe(false);
    // One at a time.
    await tool.saveHeightMap();
    expect(images()).toEqual([]);
    await saving;
    expect(images()).toEqual(["Box-height-map.png"]);
    expect(texts().map(({ name }) => name)).toEqual(["Box-height-map.json"]);
    expect(JSON.parse(texts()[0].text)).toMatchObject({ width: 32, height: 32, heightRange: 2, meshes: ["Box"] });
    expect(tool.getSnapshot()).toMatchObject({
      progress: null,
      report: {
        label: "Export Height Map",
        text: "32 × 32 px · 0.0625 mm per pixel · heights 0 to 2 mm",
        error: false,
        mesh: box.mesh,
      },
    });
    expect(w.counts()).toEqual(allDone());
  });

  it("is given up when it is cancelled, and when the tool is left", async () => {
    for (const giveUp of [() => tool.cancelHeightMap(), () => w.editor.closeTool()]) {
      const saving = tool.saveHeightMap();
      giveUp();
      await saving;
      expect(tool.getSnapshot()).toMatchObject({ progress: null, report: null });
    }
    expect([...images(), ...texts()]).toEqual([]);
  });

  it("shows the picked mesh, or all that show", async () => {
    const [far, hidden] = [w.addCube("Far", 1, [6, 10, 0]), w.addCube("Hidden", 1, [0, 10, 60])];
    await w.settle();
    w.store.setDisplay(hidden.mesh, { visible: false });
    tool.set({ picked: far.mesh });
    await tool.saveHeightMap();
    tool.set({ source: "visible" });
    await tool.saveHeightMap();
    expect(texts().map(({ text }) => (JSON.parse(text) as { meshes: string[] }).meshes)).toEqual([
      ["Far"],
      ["Box", "Far"],
    ]);
    expect(images()).toEqual(["Far-height-map.png", "meshes-height-map.png"]);
    for (const { mesh } of [box, far]) {
      w.store.setDisplay(mesh, { visible: false });
    }
    await tool.saveHeightMap();
    expect(report()).toMatchObject({ text: "There is no mesh to show.", error: true });
  });

  it("starts a range of its own at that of the meshes, and has none for another view", async () => {
    await tool.setOwnRange(true);
    expect(tool.getSnapshot().heightMap.range).toEqual([9, 11]);
    tool.setHeightMap({ range: [9, 5] });
    await tool.saveHeightMap();
    expect(images()).toEqual([]);
    tool.setHeightMap({ resolution: 16 });
    expect(tool.getSnapshot().heightMap.range).toEqual([9, 5]);
    tool.setHeightMap({ view: "left" });
    expect(tool.getSnapshot().heightMap.range).toBeNull();
    // The view may change while the engine is asked.
    const asking = tool.setOwnRange(true);
    tool.setHeightMap({ view: "top" });
    await asking;
    expect(tool.getSnapshot().heightMap.range).toBeNull();
    await tool.setOwnRange(true);
    await tool.setOwnRange(false);
    expect(tool.getSnapshot().heightMap.range).toBeNull();
  });

  it("is seen from the camera, if there is one", async () => {
    tool.setHeightMap({ view: "camera" });
    await tool.saveHeightMap();
    expect(report()).toMatchObject({ text: "There is no camera to look from yet.", error: true });
    lookFromFront(w.editor, 40);
    await tool.saveHeightMap();
    expect(JSON.parse(texts()[0].text)).toMatchObject({ normal: [0, 0, 1], up: [0, 1, 0] });
    expect(report()?.error).toBe(false);
  });
});
