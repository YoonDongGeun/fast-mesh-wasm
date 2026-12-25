// The sculpt tool without a pointer: what each brush asks the engine for (#177),
// how large and how strong it is, which mesh it works on (#229), and what of that
// is saved. The pointer is in `sculpt-input.test.ts`, whole strokes are in
// `../stroke-ops.test.tsx`.
import type { MeshHandle, Vec3 } from "fast-mesh-wasm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toolHint, toolViewport } from "../../src/editor-core";
import type { Item } from "../../src/editor-core/document/types";
import { type ToolViewport, toolTarget } from "../../src/editor-core/showcase-tool";
import { DabBrushTool } from "../../src/features/sculpt/tools/brush-tool";
import { SculptTool } from "../../src/features/sculpt/tools/sculpt-tool";
import { METHOD_OPTIONS } from "../../src/features/sculpt/ux/sculpt-brush";
import type { BrushId } from "../../src/shared/domain/sculpt-types";
import { defaultSettings, type SculptMethods } from "../../src/shared/ux/settings";
import { cube, createWorkerEditor, type WorkerEditor } from "../helpers/worker-editor";

let w: WorkerEditor;
let tool: SculptTool;

beforeEach(async () => {
  w = await createWorkerEditor();
  tool = w.editor.toolbox.get(SculptTool)!;
});

afterEach(() => {
  vi.restoreAllMocks();
  w.dispose();
});

/** A cube around `x`, which the panels take to be `radius` large. */
const addMesh = (name: string, radius: number, x = 0): Item => {
  const shape = { ...cube(1, [x, 0, 0]), center: [x, 0, 0] as Vec3, radius };
  return w.editor.document.addMesh(w.store, { ...shape, name, volumeId: null, preset: null });
};

const settings = () => tool.getSnapshot();
const isOn = () => w.editor.toolbox.getSnapshot();

describe("a dab", () => {
  const AT: Vec3 = [1, 2, 3];
  /** Along this the stroke goes. */
  const ALONG: Vec3 = [0, 1, 0];
  let mesh: MeshHandle;

  beforeEach(() => {
    ({ mesh } = addMesh("Ball", 2));
  });

  const dab = (id: BrushId, share = 1, tangent?: Vec3) => {
    const brush = tool.brush(id);
    if (!(brush instanceof DabBrushTool)) {
      throw new Error(`${id} lays no dabs`);
    }
    return brush.brushOn(mesh).dab(AT, share, tangent);
  };
  /** `closeTo` for the numbers that are products. */
  const about = (value: number) => expect.closeTo(value, 9);

  // The radius is a quarter of the mesh's: 0.5. Each strength is as it comes.
  it.each<[BrushId, object]>([
    ["inflate", { op: "inflate", strength: 0.1 * 0.5, method: "averageNormal" }],
    ["deflate", { op: "inflate", strength: -0.1 * 0.5, method: "averageNormal" }],
    ["smooth", { op: "smooth", strength: 0.5, cycles: 2, method: "laplacian" }],
    ["flatten", { op: "flatten", strength: 0.5, mode: "both" }],
    ["scrape", { op: "flatten", strength: 0.5, mode: "peaks" }],
    ["fill", { op: "flatten", strength: 0.5, mode: "valleys" }],
    ["crease", { op: "crease", strength: -0.15 * 0.5, pinch: 0.5 }],
    ["pinch", { op: "crease", strength: 0, pinch: 0.5 }],
    ["clay", { op: "clay", strength: 0.5, profile: "round" }],
    ["clayStrips", { op: "clay", strength: 0.5, profile: "strips" }],
    ["twist", { op: "twist", strength: 0.5, method: "vortex" }],
  ])("of %s says what it is, where, how large and how strong", (id, own) => {
    expect(dab(id)).toEqual({ center: AT, radius: 0.5, falloff: "smooth", ...own });
  });

  it.each<[BrushId, number, object]>([
    ["inflate", 0.2, { strength: 0.2 * 0.5 * 0.5 }],
    ["deflate", 0.2, { strength: -0.2 * 0.5 * 0.5 }],
    ["smooth", 0.6, { strength: 0.3 }],
    ["flatten", 1, { strength: 0.5 }],
    ["crease", 0.2, { strength: -0.2 * 0.5 * 0.5, pinch: 0.25 }],
    ["pinch", 0.8, { strength: 0, pinch: 0.4 }],
    ["clay", 0.6, { strength: 0.3 }],
    ["twist", 0.5, { strength: 0.25 }],
  ])("of %s at strength %d takes its share of that along a stroke", (id, strength, own) => {
    tool.brush(id).setStrength(strength);
    expect(dab(id, 0.5)).toMatchObject(
      Object.fromEntries(Object.entries(own).map(([key, value]) => [key, about(value as number)])),
    );
  });

  it("lies along the stroke with Strips, and with no other", () => {
    expect(dab("clayStrips", 1, ALONG)).toMatchObject({ op: "clay", profile: "strips", tangent: ALONG });
    expect(dab("clay", 1, ALONG)).not.toHaveProperty("tangent");
    expect(dab("inflate", 1, ALONG)).not.toHaveProperty("tangent");
  });

  it.each<[keyof SculptMethods, readonly BrushId[]]>([
    ["inflate", ["inflate", "deflate"]],
    ["smooth", ["smooth"]],
    ["twist", ["twist"]],
  ])("goes by the method that is picked for %s", (key, ids) => {
    for (const { value } of METHOD_OPTIONS[key]) {
      tool.setMethods({ [key]: value });
      expect(ids.map((id) => dab(id))).toEqual(ids.map(() => expect.objectContaining({ method: value })));
    }
  });

  it("has the falloff, the filter and the mirrors of all brushes", () => {
    tool.set({ falloff: "linear" });
    tool.setSymmetry({ x: true, z: true });
    tool.setFilter({ kind: "peaksOnly", threshold: 0.1, contrast: 0.6 });
    const everywhere = { falloff: "linear", symmetry: { x: true, y: false, z: true } };
    const peaks = { kind: "peaksOnly", threshold: 0.1, contrast: 0.6 };
    for (const id of ["inflate", "smooth", "crease", "clayStrips", "twist"] as const) {
      expect(dab(id)).toMatchObject({ ...everywhere, filter: peaks });
    }
    tool.setFilter({ kind: "normalAngle", maxAngleDeg: 30 });
    expect(dab("twist")).toMatchObject({ ...everywhere, filter: { kind: "normalAngle", maxAngleDeg: 30 } });
  });
});

describe("the size", () => {
  it("is a quarter of any mesh at first, and stays in proportion", () => {
    const [small, large] = [addMesh("Small", 1), addMesh("Large", 3, 5)];
    expect([tool.radiusOn(small.mesh), tool.radiusOn(large.mesh)]).toEqual([0.25, 0.75]);
    tool.setSize(0.5);
    expect([tool.radiusOn(small.mesh), tool.radiusOn(large.mesh)]).toEqual([0.5, 1.5]);
    // Without a mesh there is something to show all the same.
    expect(tool.radiusOn(null)).toBe(0.5);
  });

  it("can be given as a radius on the mesh to work on", () => {
    const large = addMesh("Large", 4);
    w.editor.openTool("sculpt", "inflate");
    tool.setRadius(1);
    expect(settings().size).toBe(0.25);
    expect(tool.radiusOn(large.mesh)).toBe(1);
    // A cleared field gives 0: there is a brush left.
    tool.setRadius(0);
    expect(settings().size).toBe(0.001);
  });

  it("of the mask is its own", () => {
    const { mesh } = addMesh("Small", 2);
    tool.setSize(0.5);
    expect(tool.masking.radiusOn(mesh)).toBe(0.5);
    tool.masking.setSize(0.1);
    expect([tool.masking.radiusOn(mesh), tool.radiusOn(mesh)]).toEqual([0.2, 1]);
  });
});

describe("the mesh to work on", () => {
  let a: Item;
  let b: Item;
  beforeEach(() => {
    [a, b] = [addMesh("Alpha", 1), addMesh("Beta", 3, 5)];
  });
  const hide = (item: Item) => w.store.setDisplay(item.mesh, { visible: false });
  const lock = (item: Item, locked = true) => w.editor.document.setMeshLocked(item.mesh, locked);

  it("is the selected one, or else the first that may be sculpted", () => {
    w.editor.openTool("sculpt", null);
    expect(settings().target).toBe(a.mesh);
    w.editor.select(b.mesh);
    expect(settings().target).toBe(b.mesh);
    // It stays when nothing is selected any more.
    w.editor.select(null);
    expect(settings().target).toBe(b.mesh);
    lock(b);
    expect(settings().target).toBe(a.mesh);
  });

  it("is another when it is hidden or locked, and the brush goes on with that one", () => {
    w.editor.select(a.mesh);
    w.editor.openTool("sculpt", "smooth");
    hide(a);
    expect(settings().target).toBe(b.mesh);
    expect(isOn().subTool).toBe("smooth");
    lock(b);
    // There is none left to sculpt.
    expect(settings().target).toBeNull();
    expect(isOn()).toEqual({ tool: "sculpt", subTool: null });
    lock(b, false);
    expect(settings().target).toBe(b.mesh);
  });

  it("is another when it is removed; the mask that was being painted ends with its mesh", async () => {
    w.editor.openTool("sculpt", "clay");
    await w.editor.commands.scene.remove.execute([a.mesh]);
    expect(settings().target).toBe(b.mesh);
    expect(isOn().subTool).toBe("clay");
    w.editor.openTool("sculpt", "mask");
    const c = addMesh("Gamma", 1, 9);
    await w.editor.commands.scene.remove.execute([b.mesh]);
    expect(settings().target).toBe(c.mesh);
    expect(isOn()).toEqual({ tool: "sculpt", subTool: null });
  });

  it("is only the selected one while it is pinned", () => {
    w.editor.select(a.mesh);
    w.editor.openTool("sculpt", "inflate");
    expect([a, b].map((item) => tool.paints(item.mesh))).toEqual([true, true]);
    tool.setPinned(true);
    expect([a, b].map((item) => tool.paints(item.mesh))).toEqual([true, false]);
    w.editor.select(b.mesh);
    expect([a, b].map((item) => tool.paints(item.mesh))).toEqual([false, true]);
    // There is another, but it is not the one.
    lock(b);
    expect(settings().target).toBeNull();
    expect(isOn().subTool).toBeNull();
  });

  it("shows its surface, in place of the volume it came from, while a brush or the mask is on", () => {
    w.editor.openTool("sculpt", null);
    expect(toolTarget(w.editor.toolbox)).toBeNull();
    for (const subTool of ["inflate", "mask"] as const) {
      w.editor.openTool("sculpt", subTool);
      expect(toolTarget(w.editor.toolbox)).toBe(a.mesh);
    }
    w.editor.closeTool();
    expect(toolTarget(w.editor.toolbox)).toBeNull();
  });
});

describe("while it is closed", () => {
  it("keeps the brush, the size and each strength", () => {
    addMesh("Ball", 1);
    w.editor.openTool("sculpt", "crease");
    tool.setSize(0.4);
    tool.brush("crease").setStrength(0.9);
    w.editor.openTool("repair");
    w.editor.openTool("sculpt");
    expect(isOn()).toEqual({ tool: "sculpt", subTool: "crease" });
    expect(settings()).toMatchObject({ brush: "crease", size: 0.4 });
    expect(tool.brush("crease").getSnapshot().strength).toBe(0.9);
    expect(tool.brush("inflate").getSnapshot().strength).toBe(0.1);
  });

  it("lets go of a mesh that is removed", async () => {
    const [a, b] = [addMesh("Alpha", 1), addMesh("Beta", 1, 5)];
    w.editor.select(a.mesh);
    w.editor.openTool("sculpt", "inflate");
    w.editor.closeTool();
    await w.editor.commands.scene.remove.execute([a.mesh]);
    expect(settings().target).toBeNull();
    w.editor.openTool("sculpt", null);
    expect(settings().target).toBe(b.mesh);
  });
});

describe("the viewport", () => {
  const differs = () => {
    const viewport = toolViewport(w.editor.toolbox);
    return (Object.keys(viewport) as (keyof ToolViewport)[]).filter((key) => viewport[key]).sort();
  };

  it("is a brush's, or the mask's, only while one is on", () => {
    addMesh("Ball", 1);
    w.editor.openTool("sculpt", null);
    expect([differs(), toolHint(w.editor.toolbox, false)]).toEqual([[], null]);
    w.editor.openTool("sculpt", "grab");
    expect(differs()).toEqual(["blocksHandles", "crosshair", "hidesGizmo", "takesClicks"]);
    const hint = "Hover any visible mesh to see brush · drag to sculpt · Esc disarms";
    expect(toolHint(w.editor.toolbox, false)).toBe(hint);
    w.editor.openTool("sculpt", "mask");
    expect(differs()).toEqual(["hidesGizmo", "takesClicks"]);
    expect(toolHint(w.editor.toolbox, false)).toBe("Hover any visible mesh · drag to paint mask · Esc disarms");
  });
});

describe("the saved settings", () => {
  const SAVED = {
    sculptMethods: { inflate: "strokeNormal", smooth: "taubin", grab: "geodesic", twist: "kelvinlet" },
    sculptFilter: { kind: "normalAngle", threshold: 0.2, contrast: 0.7, maxAngleDeg: 40 },
    sculptSymmetry: { x: true, y: true, z: false },
    sculptDyntopo: true,
    sculptDyntopoMode: "split-only",
    sculptDyntopoDetail: 0.3,
    sculptLiveRemesh: true,
    sculptEvenOut: true,
  } as const;

  it("are read into the tool, and come out as they went in", () => {
    const before = tool.settings();
    const { grab } = tool;
    const saved = { ...defaultSettings(), ...SAVED, sculptGrabPoisson: 0.2 };
    tool.applySettings(saved);
    grab.applySettings(saved);
    expect(settings()).toMatchObject({
      methods: SAVED.sculptMethods,
      filter: SAVED.sculptFilter,
      symmetry: SAVED.sculptSymmetry,
      ...{ dyntopo: true, dyntopoMode: "split-only", dyntopoDetail: 0.3, splitsLive: true, evensOut: true },
    });
    expect(tool.settings()).toEqual(SAVED);
    expect(grab.settings()).toEqual({ sculptGrabPoisson: 0.2 });
    // The other brushes and the mask save nothing.
    const others = tool.subTools.filter((subTool) => subTool !== grab);
    expect(others.map((subTool) => subTool.settings())).toEqual(others.map(() => ({})));

    // "Reset settings".
    tool.setPinned(true);
    w.editor.resetDisplaySettings();
    expect(tool.settings()).toEqual(before);
    expect(settings().pinned).toBe(false);
    expect(grab.getSnapshot().poisson).toBe(0.4);
  });

  it("stay within what the engine takes", () => {
    tool.setFilter({ kind: "peaksOnly", threshold: 2, contrast: -1 });
    expect(settings().filter).toMatchObject({ kind: "peaksOnly", threshold: 1, contrast: 0 });
    tool.setFilter({ maxAngleDeg: 400 });
    expect(settings().filter.maxAngleDeg).toBe(180);
    tool.setFilter({ maxAngleDeg: 0 });
    expect(settings().filter.maxAngleDeg).toBe(180);
    tool.grab.setPoisson(0.9);
    expect(tool.grab.getSnapshot().poisson).toBe(0.5);
    tool.grab.setPoisson(-1);
    expect(tool.grab.getSnapshot().poisson).toBe(0);
    tool.grab.setPoisson(Number.NaN);
    expect(tool.grab.getSnapshot().poisson).toBe(0);
  });
});
