// The repair tool without its panel: what each command asks the engine for, on
// which mesh, what it says of it, and until when. The engine is in a real Worker.
import type { AutoRepairReport, RepairOp } from "fast-mesh-wasm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Item } from "../../src/editor-core/document/types";
import { RepairTool, type RepairSettings } from "../../src/features/mesh-repair/tools/repair-tool";
import { SELECTIVE_HEAL_CATEGORIES, type SelectiveHealCategory } from "../../src/features/mesh-repair/ux/mesh-healer";
import { formatLength } from "../../src/shared/ux/units";
import { trianglesOf } from "../helpers/one-transaction";
import { allDone, createWorkerEditor, cube, type WorkerEditor } from "../helpers/worker-editor";

let w: WorkerEditor;
let tool: RepairTool;

beforeEach(async () => {
  w = await createWorkerEditor([RepairTool]);
  tool = w.editor.toolbox.get(RepairTool)!;
});

afterEach(() => {
  vi.restoreAllMocks();
  w.dispose();
});

type Geometry = ReturnType<typeof cube>;

/** A cube without some of its sides: 0 is the one that looks down (−z), 1 the one that looks up. */
function openCube(sides: readonly number[], center?: readonly [number, number, number]): Geometry {
  const { positions, indices } = cube(1, center);
  return { positions, indices: indices.filter((_, k) => !sides.includes(Math.floor(k / 6))) };
}

/** Two meshes as one. */
function together(a: Geometry, b: Geometry): Geometry {
  const first = a.positions.length / 3;
  return {
    positions: Float64Array.from([...a.positions, ...b.positions]),
    indices: Uint32Array.from([...a.indices, ...b.indices.map((i) => i + first)]),
  };
}

/** A sheet of 6 by 6 cells, sheared and cut along their long diagonals, its inner corners up and down by `bump`. */
function sheet(bump = 0): Geometry {
  const n = 6;
  const positions: number[] = [];
  const indices: number[] = [];
  for (let y = 0; y <= n; y++) {
    for (let x = 0; x <= n; x++) {
      const isInner = x > 0 && x < n && y > 0 && y < n;
      positions.push(x + 0.8 * y, y, isInner ? bump * ((x + y) % 2 === 0 ? 1 : -1) : 0);
      if (x < n && y < n) {
        const a = y * (n + 1) + x;
        indices.push(a, a + 1, a + n + 2, a, a + n + 2, a + n + 1);
      }
    }
  }
  return { positions: Float64Array.from(positions), indices: Uint32Array.from(indices) };
}

/** Adds a mesh, not undoable, and selects it. */
async function add(name: string, geometry: Geometry): Promise<Item> {
  const about = { center: [0, 0, 0] as [number, number, number], radius: 2, volumeId: null, preset: null };
  const item = w.editor.document.addMesh(w.store, { name, ...geometry, ...about });
  w.editor.select(item.mesh);
  await w.settle();
  return item;
}

const undo = async () => {
  w.editor.undo();
  await w.settle();
};

const said = () => tool.getSnapshot().report;
const names = () => w.editor.document.getSnapshot().items.map((i) => i.name);
const holesOf = async ({ mesh }: Item) => (await w.scene.analyze(mesh)).loops;

it("is about the selected mesh, and no other", async () => {
  const { orient } = tool.commands;
  const box = await add("Box", cube());
  await add("Other", cube(1, [9, 0, 0]));
  await orient.execute();
  expect(said()?.text).toBe("Orient: flipped 0 triangles in 1 patch");
  w.editor.select(box.mesh);
  await orient.execute();
  expect(said()?.mesh).toBe(box.mesh);
  // The other panels would take the first one then.
  w.editor.clearSelection();
  expect(orient.canExecute()).toBe(false);
  expect(await orient.execute()).toBeUndefined();
});

describe("Auto repair", () => {
  it("is one step, and says what it did away with", async () => {
    const box = await add("Box", openCube([0]));
    await tool.commands.auto.execute();
    await w.settle();
    expect(await holesOf(box)).toEqual([]);
    expect(w.counts()).toEqual(allDone("Auto repair"));
    const text = expect.stringMatching(/^Auto repair \(one undo step\): 1 hole → none, .*\. Weld: merged .*; Fill holes: filled 1 hole/);
    expect(tool.getSnapshot()).toMatchObject({
      report: { label: "Auto repair", text, error: false, mesh: box.mesh },
      healerDelta: expect.stringMatching(/^Holes: 1 → 0 · .* · Slivers: \d+ → \d+ · Self-intersect tris: 0 → 0$/),
    });
  });

  it("goes by the preset, and looks for intersections where it may heal some", async () => {
    const box = await add("Box", openCube([0]));
    const [repair, analyze] = [vi.spyOn(w.store, "repair"), vi.spyOn(w.scene, "analyze")];
    tool.set({ preset: "print3d", siOverride: "cutAndStitch", siVoxelSize: "0.2", maxEdges: 8 });
    await tool.commands.auto.execute();
    expect(repair).toHaveBeenCalledExactlyOnceWith(box.mesh, {
      ...{ kind: "auto", preset: "print3d", selfIntersectionMode: "cutAndStitch", voxelSize: 0.2 },
      ...{ weldTolerance: 1e-5, minTriangles: 500, maxEdges: 8, fair: true },
    });
    expect(analyze.mock.calls.map(([, options]) => options?.selfIntersection)).toEqual([true, true]);
    expect(said()?.text).toMatch(/^Auto repair \(3D Print, one undo step\): .*self-intersections none → none/);
  });

  it.each([
    ["general", "Auto repair (one undo step)"],
    ["cadImport", "Auto repair (CAD Import, one undo step)"],
  ] as const)("looks for intersections besides when it is told to: %s", async (preset, begins) => {
    await add("Box", cube());
    const analyze = vi.spyOn(w.scene, "analyze");
    tool.set({ preset });
    await tool.commands.auto.execute();
    tool.set({ checkSelfIntersections: true });
    await tool.commands.auto.execute();
    const looked = analyze.mock.calls.map(([, options]) => options?.selfIntersection);
    expect(looked).toEqual([false, false, true, true]);
    expect(said()?.text.startsWith(begins)).toBe(true);
  });

  it("gives lengths in the unit of the view", async () => {
    await add("Box", cube());
    w.editor.view.setUnits("in");
    const report = { smooth: { moved: 3, maxDisplacement: 25.4 } } as unknown as AutoRepairReport;
    vi.spyOn(w.store, "repair").mockResolvedValueOnce(report as never);
    await tool.commands.auto.execute();
    expect(said()?.text).toContain("Smooth: moved 3 vertices (max 1 in)");
  });
});

describe("one repair of the engine", () => {
  type Name = "weld" | "removeDegenerate" | "orient" | "removeSmallComponents" | "fillHoles" | "makeManifold" | "cleanupSlivers" | "resolveSelfIntersections";

  it.each<[Name, Partial<RepairSettings>, RepairOp]>([
    ["weld", { weldTolerance: 0.01 }, { op: "weld", tolerance: 0.01 }],
    ["removeDegenerate", {}, { op: "removeDegenerate" }],
    ["orient", {}, { op: "orient" }],
    ["removeSmallComponents", { minTriangles: 3 }, { op: "removeSmallComponents", minTriangles: 3 }],
    ["fillHoles", { maxEdges: 6, fair: false }, { op: "fillHoles", maxEdges: 6, fair: false }],
    // Any size.
    ["fillHoles", { maxEdges: 0 }, { op: "fillHoles", maxEdges: 1e9, fair: true }],
    ["makeManifold", {}, { op: "makeManifold" }],
    ["cleanupSlivers", {}, { op: "cleanupSlivers" }],
    // A voxel size is of use to one mode only.
    [
      "resolveSelfIntersections",
      { healSiMode: "cutAndStitch", siVoxelSize: "0.2" },
      { op: "resolveSelfIntersections", mode: "cutAndStitch" },
    ],
    [
      "resolveSelfIntersections",
      { healSiMode: "voxelHeal", siVoxelSize: "0.2" },
      { op: "resolveSelfIntersections", mode: "voxelHeal", voxelSize: 0.2 },
    ],
  ])("asks for what the settings say: %s %o", async (name, change, asked) => {
    const box = await add("Box", cube());
    const repair = vi.spyOn(w.store, "repair");
    tool.set(change);
    await tool.commands[name].execute();
    expect(repair).toHaveBeenCalledExactlyOnceWith(box.mesh, asked);
    expect(said()).toMatchObject({ label: tool.commands[name].label, error: false, mesh: box.mesh });
  });

  it("is a step of its own name, or none if there was nothing to repair", async () => {
    const { positions, indices } = cube();
    // The first side looks inwards.
    const [a, b, c] = indices;
    await add("Box", { positions, indices: Uint32Array.from([a, c, b, ...indices.slice(3)]) });
    await tool.commands.orient.execute();
    await w.settle();
    expect(said()?.text).toContain("Orient: flipped 1 triangle");
    expect(w.counts()).toEqual(allDone("Orient"));
    await tool.commands.orient.execute();
    await w.settle();
    expect(said()?.text).toContain("Orient: flipped 0 triangles");
    expect(w.counts()).toEqual(allDone("Orient"));
  });
});

describe("a repair of the toolbar", () => {
  type Name = "quickHeal" | "quickFillHoles" | "quickOrient" | "quickMakeManifold";
  const FILL = { op: "fillHoles", fair: true, maxEdges: 1000 } as const;

  it.each<[Name, string, RepairOp | readonly RepairOp[]]>([
    ["quickHeal", "Auto Heal", [{ op: "removeDegenerate" }, { op: "orient" }, { op: "makeManifold" }, FILL]],
    ["quickFillHoles", "Fill Holes", FILL],
    ["quickOrient", "Fix Normals", { op: "orient" }],
    ["quickMakeManifold", "Make Manifold", { op: "makeManifold" }],
  ])("goes by none of the settings, and takes the first mesh where none is selected: %s", async (name, label, asked) => {
    const box = await add("Box", openCube([0]));
    await add("Other", cube(1, [9, 0, 0]));
    w.editor.clearSelection();
    tool.set({ maxEdges: 3, fair: false });
    const repair = vi.spyOn(w.store, "repair");
    const command = tool.commands[name];
    expect([command.label, command.canExecute()]).toEqual([label, true]);
    expect(await command.execute()).toBeDefined();
    expect(repair).toHaveBeenCalledExactlyOnceWith(box.mesh, asked);
  });

  it("is a step of its own name, about the selected mesh if there is one", async () => {
    await add("Other", cube(1, [9, 0, 0]));
    const box = await add("Box", openCube([0]));
    await tool.commands.quickFillHoles.execute();
    await w.settle();
    expect(await holesOf(box)).toEqual([]);
    expect(w.counts()).toEqual(allDone("Fill Holes"));
  });
});

describe("Selective heal", () => {
  const tickOnly = (...stages: SelectiveHealCategory[]) =>
    SELECTIVE_HEAL_CATEGORIES.forEach(({ key }) => tool.setStage(key, stages.includes(key)));

  it("goes through the stages that are ticked, as one step", async () => {
    const box = await add("Box", openCube([0]));
    const [repair, analyze] = [vi.spyOn(w.store, "repair"), vi.spyOn(w.scene, "analyze")];
    tickOnly("orient", "fillHoles");
    await tool.commands.heal.execute();
    await w.settle();
    const stages = [{ op: "orient" }, { op: "fillHoles", maxEdges: 64, fair: true }];
    expect(repair).toHaveBeenCalledExactlyOnceWith(box.mesh, stages);
    expect(analyze.mock.calls.map(([, options]) => options?.selfIntersection)).toEqual([false, false]);
    expect(w.counts()).toEqual(allDone("Selective heal"));
    const { report, healerDelta } = tool.getSnapshot();
    expect(healerDelta).toMatch(/^Holes: 1 → 0 · /);
    expect(report?.text).toContain(`Selective heal (2 stages, one undo step): ${healerDelta}. Orient: flipped`);
  });

  it("looks for intersections when it is to heal those, and is of no use without a stage", async () => {
    await add("Box", cube());
    const analyze = vi.spyOn(w.scene, "analyze");
    tickOnly("resolveSelfIntersections");
    await tool.commands.heal.execute();
    expect(analyze.mock.calls.map(([, options]) => options?.selfIntersection)).toEqual([true, true]);
    tickOnly();
    expect(tool.commands.heal.canExecute()).toBe(false);
  });
});

describe("holes", () => {
  it("are filled all of them, or the one that is asked for, as smoothly as the settings say", async () => {
    const tube = await add("Tube", openCube([0, 1]));
    const all = vi.spyOn(w.scene, "fillAllHolesContinuity");
    const one = vi.spyOn(w.scene, "fillHoleContinuity");
    const { fillContinuity } = tool.commands;
    const how = { refinePatch: true, detectIslands: true };

    tool.set({ continuity: "flat", maxEdges: 8 });
    await fillContinuity.execute();
    await w.settle();
    expect(all).toHaveBeenCalledExactlyOnceWith(tube.mesh, { continuity: "flat", ...how, maxHoleVertices: 8 });
    expect(await holesOf(tube)).toEqual([]);
    expect(w.counts()).toEqual(allDone("Fill continuity (G0)"));
    expect(said()?.text).toMatch(/^Fill continuity \(G0\): \+\d+ triangles, /);

    await undo();
    tool.set({ continuity: "curvature", maxEdges: 0 });
    await fillContinuity.execute(1);
    await w.settle();
    expect(one).toHaveBeenCalledExactlyOnceWith(tube.mesh, 1, { continuity: "curvature", ...how });
    expect(await holesOf(tube)).toHaveLength(1);
    expect(w.counts()).toEqual(allDone("Fill continuity (G2)"));
    // Any size.
    await fillContinuity.execute();
    expect(all).toHaveBeenLastCalledWith(tube.mesh, { continuity: "curvature", ...how });
  });

  it("are stitched together all around, or along an arc of each", async () => {
    const two = await add("Two", together(openCube([1]), openCube([0], [0, 0, 3])));
    const [a, b] = await holesOf(two);
    const { bridgeArcs, bridgeLoops } = tool.commands;
    await bridgeLoops.execute(a.id, b.id);
    await w.settle();
    expect(said()?.text).toBe("Bridge loops: added 8 triangles");
    expect(await holesOf(two)).toEqual([]);

    await undo();
    const engine = vi.spyOn(w.scene, "bridgePartialArcs");
    tool.set({ arcAStart: 1, arcAEnd: 2, arcBStart: 0, arcBEnd: 1, partialTwist: 1, partialSubdiv: 0 });
    const [arcA, arcB] = [{ loopIndex: 0, vertices: a.vertices }, { loopIndex: 1, vertices: b.vertices }];
    await bridgeArcs.execute(arcA, arcB);
    await w.settle();
    expect(engine).toHaveBeenCalledExactlyOnceWith(two.mesh, a.vertices, b.vertices, {
      ...{ loopAIndex: 0, arcARange: [1, 2], loopBIndex: 1, arcBRange: [0, 1] },
      ...{ twistOffset: 1, subdivisions: 0 },
    });
    expect(said()?.text).toMatch(/^\+\d+ triangles, \+\d+ vertices \(arcs \dx\d, 1 loop left\)$/);
    expect(await holesOf(two)).toHaveLength(1);
    expect(w.counts()).toEqual(allDone("Bridge partial arcs"));
    // The analysis has yet to say where the hole is.
    expect(bridgeArcs.canExecute({ loopIndex: 0, vertices: undefined }, arcB)).toBe(false);
  });

  it("of two meshes are stitched together: the other mesh is copied in, and is gone", async () => {
    const upper = await add("Upper", openCube([0], [0, 0, 3]));
    const lower = await add("Lower", openCube([1]));
    const asked = [upper.mesh, (await holesOf(lower))[0].id, (await holesOf(upper))[0].id] as const;
    const { join } = tool.commands;
    w.editor.document.setMeshLocked(upper.mesh, true);
    expect(join.canExecute(...asked)).toBe(false);
    w.editor.document.setMeshLocked(upper.mesh, false);

    await join.execute(...asked);
    await w.settle();
    expect(names()).toEqual(["Lower"]);
    expect(await holesOf(lower)).toEqual([]);
    expect(w.counts()).toEqual(allDone("Join"));
    expect(said()).toMatchObject({ mesh: lower.mesh, error: false });
    expect(said()?.text).toMatch(/^Join: copied 8 vertices .* — Upper removed \(undo brings it back\)$/);
    await undo();
    expect(names()).toEqual(["Upper", "Lower"]);
  });
});

describe("the surface", () => {
  it("is smoothed by the settings, and measured before and after", async () => {
    const { mesh } = await add("Sheet", sheet(0.2));
    const denoise = vi.spyOn(w.scene, "denoise");
    w.editor.runner.runSync({ label: "Scale" }, () =>
      w.store.setPlacement(mesh, { ...w.scene.placement(mesh), scale: [2, 1, 1] }),
    );
    await w.settle();
    w.editor.view.setUnits("in");
    tool.set({ denoiseIterations: 3, denoiseStrength: 1, denoiseFeatureAngle: 60 });
    const done = await tool.commands.denoise.execute();
    await w.settle();
    expect(denoise).toHaveBeenCalledExactlyOnceWith(mesh, { iterations: 3, strength: 1, featureAngle: 60 });
    expect(w.counts()).toEqual(allDone("Scale", "Denoise"));
    // The engine's length is the mesh's own.
    const max = formatLength(done!.maxDisplacement * 2, "in");
    expect(said()?.text).toContain(`Denoise: moved ${done!.moved} vertices (max ${max})`);
    const { surface } = tool.getSnapshot();
    expect(surface).toMatchObject({ label: "Denoise", rows: [{ key: "normalDeviation" }, { key: "minAngle" }] });
  });

  it("gets better triangles, without a step when there are none to be had", async () => {
    const { mesh } = await add("Sheet", sheet());
    const flips = vi.spyOn(w.scene, "delaunayFlips");
    tool.set({ delaunayDihedralLimit: 12 });
    const before = trianglesOf(w, mesh);
    await tool.commands.delaunayFlips.execute();
    await w.settle();
    expect(flips).toHaveBeenCalledExactlyOnceWith(mesh, { dihedralLimit: 12 });
    expect(trianglesOf(w, mesh)).not.toEqual(before);
    expect(tool.getSnapshot().surface).toMatchObject({ label: "Delaunay flips" });
    await tool.commands.delaunayFlips.execute();
    await w.settle();
    expect(said()?.text).toBe("Delaunay flips: nothing to flip");
    expect(w.counts()).toEqual(allDone("Delaunay flips"));
  });

  it("is cleaned up where faces are selected, when it is to be only there", async () => {
    const item = await add("Sheet", sheet(0.2));
    const { delaunayFlips, denoise } = tool.commands;
    tool.set({ selectedOnly: true });
    expect([denoise.canExecute(), delaunayFlips.canExecute()]).toEqual([false, false]);
    expect(await denoise.execute()).toBeUndefined();

    const region = Uint32Array.of(20, 21, 22, 23);
    w.editor.document.setSelectedFaces(item.id, region);
    const asked = [vi.spyOn(w.scene, "denoise"), vi.spyOn(w.scene, "delaunayFlips")];
    await denoise.execute();
    await w.settle();
    await delaunayFlips.execute();
    expect(asked.map((engine) => engine.mock.calls[0][1]?.region)).toEqual([region, region]);
  });
});

describe("Wrap", () => {
  it("makes a mesh of its own around the selected ones, also when one is locked", async () => {
    const [a, b] = [await add("A", cube()), await add("B", cube(1, [2.5, 0, 0]))];
    w.editor.document.setMeshLocked(a.mesh, true);
    w.editor.select(a.mesh);
    w.editor.select(b.mesh, true);
    expect(tool.wrapSources.map((i) => i.name)).toEqual(["A", "B"]);
    tool.setWrap({ detail: 16 });
    await tool.commands.wrap.execute();
    await w.settle();
    expect(names()).toEqual(["A", "B", "Wrap of 2 meshes"]);
    expect(w.counts()).toEqual(allDone("Wrap"));
    const text = expect.stringMatching(/^Wrap of 2 meshes: .* triangles.* \(grid /);
    expect(said()).toEqual({ label: "Wrap", text, error: false, mesh: null });
  });

  it("does nothing when the grid that it takes is over the limit, and says so", async () => {
    await add("A", cube());
    tool.setWrap({ sizing: "voxel", voxelSize: 0.0005 });
    expect(await tool.commands.wrap.execute()).toBeUndefined();
    await w.settle();
    expect(names()).toEqual(["A"]);
    expect(w.counts()).toEqual(allDone());
    expect(said()).toMatchObject({ label: "Wrap", text: expect.stringContaining("over the limit of"), error: true });
  });
});

describe("what it says of the last command", () => {
  const all = () => {
    const { report, healerDelta, surface } = tool.getSnapshot();
    return { report, healerDelta, surface };
  };
  const NOTHING = { report: null, healerDelta: null, surface: null };
  let box: Item;
  beforeEach(async () => void (box = await add("Box", openCube([0]))));

  it("is gone as the next one begins, with all that was to be seen of it", async () => {
    await tool.commands.auto.execute();
    await w.settle();
    const seen: unknown[] = [];
    const off = tool.subscribe(() => seen.push(all()));
    await tool.commands.delaunayFlips.execute();
    off();
    expect(seen).toHaveLength(2);
    expect(seen[0]).toEqual(NOTHING);
    expect(seen[1]).toMatchObject({ report: { label: "Delaunay flips" }, healerDelta: null });
  });

  it("is gone once that is undone, or something is done again", async () => {
    await tool.commands.auto.execute();
    await undo();
    expect(all()).toEqual(NOTHING);
    // It finds nothing to do, and leaves what can be redone.
    await tool.commands.orient.execute();
    await w.settle();
    expect(said()).not.toBeNull();
    w.editor.redo();
    await w.settle();
    expect(all()).toEqual(NOTHING);
  });

  it("stays until something else is the last step", async () => {
    await tool.commands.auto.execute();
    await w.settle();
    const { report } = tool.getSnapshot();
    w.editor.transactions.begin({ label: "Drag" })!.cancel();
    await w.settle();
    expect(said()).toBe(report);
    await w.editor.runner.run({ label: "Other" }, () => w.store.repair(box.mesh, { op: "subdivide", levels: 1 }));
    await w.settle();
    expect(all()).toEqual(NOTHING);
  });
});
