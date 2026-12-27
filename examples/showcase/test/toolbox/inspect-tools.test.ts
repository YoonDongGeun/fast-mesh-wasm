// The tools that measure, without a page: what a click measures and how long
// that stays, whose the sources and the points of a path are, when the distance
// map is asked for and when it shows, and the cuts along a path. The engine is
// in a real Worker.
import type { Vec3 } from "fast-mesh-wasm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toolHint, toolViewport } from "../../src/editor-core";
import type { Item } from "../../src/editor-core/document/types";
import { InspectMapsTool } from "../../src/features/inspect/tools/inspect-maps-tool";
import { InspectMetrologyTool } from "../../src/features/inspect/tools/inspect-metrology-tool";
import { InspectSectionTool } from "../../src/features/inspect/tools/inspect-section-tool";
import { InspectTool } from "../../src/features/inspect/tools/inspect-tool";
import { MapAsk } from "../../src/features/inspect/ux/map-colours";
import { objectInfoOf } from "../../src/features/inspect/ux/object-info-state";
import { addSection, moveSection, removeSection } from "../../src/features/inspect/ux/section-clip";
import { NO_CUT_MESSAGE } from "../../src/features/inspect/ux/surface-path-actions";
import { blobbySphere } from "../../src/io/demo";
import { hold } from "../helpers/hold";
import { tap } from "../helpers/pointer";
import { allDone, createWorkerEditor, type WorkerEditor } from "../helpers/worker-editor";

let w: WorkerEditor;
const EYE: Vec3 = [0, 0, 10];

beforeEach(async () => {
  w = await createWorkerEditor();
});

afterEach(() => {
  vi.restoreAllMocks();
  w.dispose();
});

const near = (p: readonly number[]) => p.map((v) => expect.closeTo(v, 4));
const on = () => w.editor.toolbox.getSnapshot().subTool;
const hint = () => toolHint(w.editor.toolbox, false);
const doc = () => w.editor.document.getSnapshot();
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function moveNow(item: Item, translation: Vec3): Promise<unknown> {
  return w.editor.runner.run({ label: "Move" }, async () => {
    w.store.setPlacement(item.mesh, { ...w.store.scene.placement(item.mesh), translation });
  });
}

async function moveTo(item: Item, translation: Vec3): Promise<void> {
  await moveNow(item, translation);
  await w.settle();
}

describe("ruler, angle and value", () => {
  let tool: InspectTool;
  let box: Item;
  beforeEach(async () => {
    tool = w.editor.toolbox.get(InspectTool)!;
    box = w.addCube("Box");
    await w.settle();
  });
  const click = (x: number, y: number, z = 1) => tap(w.editor, EYE, [x, y, z]);
  const ruler = () => doc().ruler;
  const angle = () => objectInfoOf(w.editor).getSnapshot().angle;
  const query = () => tool.getSnapshot().query;

  it("measures between the vertices nearest to two clicks, and starts anew with the third", async () => {
    w.editor.openTool("inspect", "ruler");
    expect(toolViewport(w.editor.toolbox)).toMatchObject({ takesClicks: false, hidesGizmo: false, keepsSelection: true });
    expect(hint()).toBe("Click the first vertex · Esc stops");
    expect(click(0.9, 0.8)).toBe(true);
    await vi.waitFor(() => expect(ruler()).toEqual({ a: near([1, 1, 1]), b: null }));
    expect(hint()).toBe("Click the second vertex · Esc stops");
    click(-0.8, -0.9);
    await vi.waitFor(() => expect(ruler()).toEqual({ a: near([1, 1, 1]), b: near([-1, -1, 1]) }));
    click(-0.9, 0.8);
    await vi.waitFor(() => expect(ruler()).toEqual({ a: near([-1, 1, 1]), b: null }));
    expect(w.counts()).toEqual(allDone());
  });

  it("takes clicks as fast as they come, in their order", async () => {
    w.editor.openTool("inspect", "angle");
    expect(hint()).toBe("Click three vertices: the second one is the angle's vertex · Esc stops");
    click(0.9, 0.8);
    click(-0.8, -0.9);
    click(0.9, -0.8);
    await vi.waitFor(() => expect(angle()).toHaveLength(3));
    expect(angle()).toEqual([near([1, 1, 1]), near([-1, -1, 1]), near([1, -1, 1])]);
  });

  it("reads the vertex where the mesh is now, and leaves the points where they were measured", async () => {
    await moveTo(box, [3, 0, 0]);
    w.editor.openTool("inspect", "ruler");
    click(3.9, 0.8);
    await vi.waitFor(() => expect(ruler()?.a).toEqual(near([4, 1, 1])));
    w.editor.undo();
    await w.settle();
    expect(ruler()?.a).toEqual(near([4, 1, 1]));
  });

  it("looks past a hidden mesh, and nothing happens where there is none", async () => {
    const screen = w.addCube("Screen", 1, [0, 0, 4]);
    await w.settle();
    w.store.setDisplay(screen.mesh, { visible: false });
    w.editor.openTool("inspect", "query");
    click(5, 5);
    click(0.9, 0.8);
    await vi.waitFor(() => expect(query()).toEqual({ mesh: box.mesh, slot: 6, point: near([1, 1, 1]) }));
    click(5, 5);
    click(-0.8, -0.9);
    await vi.waitFor(() => expect(query()?.slot).toBe(4));
  });

  it("keeps what was measured when the tool is closed, and only the value goes with its mesh", async () => {
    w.editor.openTool("inspect", "ruler");
    click(0.9, 0.8);
    click(-0.8, -0.9);
    w.editor.openTool("inspect", "query");
    click(0.9, 0.8);
    await vi.waitFor(() => expect(query()).not.toBeNull());
    w.editor.closeTool();
    expect(click(0.9, 0.8)).toBe(false);
    expect(ruler()?.b).not.toBeNull();
    expect(query()).not.toBeNull();
    w.editor.document.removeMesh(w.store, box);
    expect(query()).toBeNull();
    expect(ruler()?.b).not.toBeNull();
  });
});

describe("section and clip box", () => {
  it("take no clicks, and a click on nothing leaves the selection", () => {
    for (const subTool of ["section", "clip"] as const) {
      w.editor.openTool("inspectSection", subTool);
      expect(tap(w.editor, EYE, [0, 0, 1])).toBe(false);
      expect(toolViewport(w.editor.toolbox)).toMatchObject({ takesClicks: false, keepsSelection: true });
    }
  });

  it("keeps what the plane cuts as polylines, as one transaction", async () => {
    const tool = w.editor.toolbox.get(InspectSectionTool)!;
    const { keep } = tool.commands;
    expect(keep.canExecute()).toBe(false);
    const box = w.addCube("Box");
    w.editor.document.setMeshLocked(box.mesh, true);
    addSection(w.editor, box);
    await w.settle();
    await keep.execute();
    await w.settle();
    expect(doc().polylines.map((p) => p.name)).toEqual(["Section"]);
    expect(tool.getSnapshot().report).toMatchObject({ label: "Keep Section", text: 'Kept as "Section".', mesh: null });
    expect(w.counts()).toEqual(allDone("Keep Section"));
    expect(w.editor.view.getSnapshot().historyStack.steps[0].detail).toBe("Section");

    moveSection(w.editor, { origin: [0, 0, 50], normal: [0, 0, 1] });
    await w.settle();
    await keep.execute();
    await w.settle();
    expect(tool.getSnapshot().report).toMatchObject({ text: "The section has no contours to keep yet.", error: true });
    expect(w.counts()).toEqual(allDone("Keep Section"));
    removeSection(w.editor);
    expect(keep.canExecute()).toBe(false);
  });
});

describe("metrology", () => {
  let tool: InspectMetrologyTool;
  let ball: Item;

  function addMesh(name: string, { positions, indices }: { positions: Float64Array; indices: Uint32Array }): Item {
    return w.editor.document.addMesh(w.store, {
      name,
      positions,
      indices,
      center: [0, 0, 0],
      radius: 1,
      volumeId: null,
      preset: null,
    });
  }

  beforeEach(async () => {
    tool = w.editor.toolbox.get(InspectMetrologyTool)!;
    ball = addMesh("Ball", blobbySphere([0, 0, 0], 1, 32, 16, 0));
    w.editor.select(ball.mesh);
    await w.settle();
  });
  const sources = () => tool.sources.getSnapshot();
  const path = () => tool.path.getSnapshot();
  const field = () => w.editor.toolbox.get(InspectMapsTool)!.commands.applyField;
  const overlay = () => doc().surfaceFieldValues;

  /** Clicks on the ball from outside, toward its middle. */
  const click = (dir: Readonly<Vec3>, [x, y, z]: Readonly<Vec3> = [0, 0, 0]) =>
    tap(w.editor, [x + 3 * dir[0], y + 3 * dir[1], z + 3 * dir[2]], [x, y, z]);
  const UP: Vec3 = [0, 1, 0];
  const SIDE: Vec3 = [1, 0, 0];
  /** Four directions around the +Y pole. */
  const CAP: readonly Vec3[] = [0, 1, 2, 3].map((k) => {
    const phi = (k * Math.PI) / 2 + 0.2;
    return [Math.sin(0.7) * Math.cos(phi), Math.cos(0.7), Math.sin(0.7) * Math.sin(phi)];
  });

  async function mapFrom(...dirs: readonly Vec3[]): Promise<void> {
    w.editor.openTool("inspectMetrology", "sources");
    for (const dir of dirs) {
      click(dir);
    }
    await vi.waitFor(() => expect(tool.sources.shown?.request.sources).toHaveLength(dirs.length));
  }

  async function drawPath(...dirs: readonly Vec3[]): Promise<void> {
    w.editor.openTool("inspectMetrology", "path");
    for (const dir of dirs) {
      click(dir);
    }
    await vi.waitFor(() => expect(path().path?.points).toHaveLength(dirs.length));
  }

  async function drawLoop(): Promise<void> {
    await drawPath(...CAP);
    tool.path.closeLoop();
    await vi.waitFor(() => expect(path().path?.closed).toBe(true));
  }

  describe("the picks", () => {
    it("are of the selected mesh, whatever is in front of it", async () => {
      w.addCube("Screen", 0.5, [0, 2, 0]);
      await w.settle();
      w.editor.openTool("inspectMetrology");
      expect(on()).toBeNull();
      expect(click(UP)).toBe(false);

      w.editor.openTool("inspectMetrology", "sources");
      expect(toolViewport(w.editor.toolbox)).toMatchObject({ takesClicks: true, hidesGizmo: true, crosshair: true });
      expect(hint()).toBe("Click the selected mesh to add a distance source · drag to rotate · Esc stops");
      click(UP);
      await vi.waitFor(() => expect(sources().sources).toEqual([{ slot: 0, point: near([0, 1, 0]) }]));
      w.editor.openTool("inspectMetrology", "path");
      expect(hint()).toBe(
        "Click points on the selected mesh to draw a path · click the first point to close it · Esc stops",
      );
      click(UP);
      await vi.waitFor(() => expect(path().path?.points).toEqual([{ slot: 0, point: near([0, 1, 0]) }]));
      expect(sources().sources).toHaveLength(1);
    });

    it("end and go with another selection, and there are none without one", async () => {
      const other = w.addCube("Other", 1, [4, 0, 0]);
      await mapFrom(UP);
      await drawPath(UP, SIDE);
      w.editor.select(other.mesh);
      expect(on()).toBeNull();
      expect(w.editor.toolbox.getSnapshot().tool).toBe("inspectMetrology");
      expect([path().path, sources().mesh, overlay()]).toEqual([null, null, null]);

      // The next time it is opened, if it was closed then.
      w.editor.select(ball.mesh);
      await drawPath(UP, SIDE);
      w.editor.closeTool();
      w.editor.select(other.mesh);
      expect(path().path).not.toBeNull();
      w.editor.openTool("inspectMetrology");
      expect(path().path).toBeNull();
      expect(on()).toBe("path");
      w.editor.closeTool();
      w.editor.select(null);
      w.editor.openTool("inspectMetrology");
      expect(on()).toBeNull();
    });

    it("go when the mesh changes or leaves, also while the tool is closed", async () => {
      const changes: Record<string, () => unknown> = {
        dent: () =>
          w.editor.runner.run({ label: "Dent" }, () =>
            w.store.edit(ball.mesh, [{ op: "setPositions", vertices: [0], positions: Float64Array.from([0, 1.1, 0]) }]),
          ),
        undo: () => w.editor.undo(),
        move: () => moveNow(ball, [0.2, 0, 0]),
        moveBack: () => w.editor.undo(),
        remove: () => w.editor.commands.remove.execute([ball.mesh]),
      };
      for (const [name, change] of Object.entries(changes)) {
        await mapFrom(UP);
        tool.sources.setIso({ on: true });
        await drawPath(UP, SIDE);
        w.editor.closeTool();
        change();
        await vi.waitFor(() => expect(path().path, name).toBeNull());
        expect([sources().sources, sources().map, sources().isoLines], name).toEqual([[], null, null]);
        expect(overlay(), name).toBeNull();
        await w.settle();
      }
    });

    it("stay when only a colour changes, or another mesh", async () => {
      const other = w.addCube("Other", 1, [4, 0, 0]);
      await mapFrom(UP);
      await drawPath(UP, SIDE);
      w.store.setDisplay(ball.mesh, { visible: false });
      w.store.setDisplay(ball.mesh, { visible: true });
      await moveTo(other, [0, 3, 0]);
      w.editor.commands.remove.execute([other.mesh]);
      await w.settle();
      expect(path().path?.points).toHaveLength(2);
      expect(tool.sources.shown?.request.sources).toHaveLength(1);
      expect(on()).toBe("path");
    });

    it("keep the point of a click right after the mesh moved", async () => {
      w.editor.openTool("inspectMetrology", "path");
      for (const x of [1, 2, 3, 4]) {
        void moveNow(ball, [x, 0, 0]);
        click(UP, [x, 0, 0]);
        await vi.waitFor(() => expect(path().path?.points).toEqual([{ slot: 0, point: near([x, 1, 0]) }]));
        await w.settle();
        expect(path().path?.points, `at ${x}`).toHaveLength(1);
      }
    });
  });

  describe("the distance map", () => {
    it("follows its sources and the method", async () => {
      await mapFrom(UP);
      const one = await w.scene.inspect.geodesicDistances(ball.mesh, [0]);
      expect(overlay()).toMatchObject({ mesh: ball.mesh, map: "turbo", min: 0, max: Math.max(...one) });
      expect(Array.from(overlay()!.values)).toEqual(Array.from(one));

      click([0, -1, 0]);
      await vi.waitFor(() => expect(tool.sources.shown?.request.sources).toHaveLength(2));
      expect(tool.sources.shown!.max).toBeLessThan(0.6 * Math.max(...one));
      tool.setMethod("heatMethod");
      await vi.waitFor(() => expect(tool.sources.shown?.request.method).toBe("heatMethod"));
      tool.sources.undoSource();
      await vi.waitFor(() => expect(tool.sources.shown?.request.sources).toEqual([0]));
      tool.sources.undoSource();
      expect([overlay(), sources().mesh, sources().map]).toEqual([null, null, null]);
    });

    it("is asked for once more only when it would be another", async () => {
      await mapFrom(UP);
      const asked = vi.spyOn(w.scene.inspect, "geodesicDistances");
      click(UP); // The same vertex.
      click(SIDE);
      await vi.waitFor(() => expect(tool.sources.shown?.request.sources).toHaveLength(2));
      expect(asked).toHaveBeenCalledTimes(1);
      // Another colouring takes the mesh, and the map comes back as it was found.
      const { map } = sources();
      w.editor.document.setSurfaceFieldValues({ ...map!.colours, min: 5 });
      expect(tool.sources.shown).toBeNull();
      tool.sources.show();
      await vi.waitFor(() => expect(overlay()).toBe(map!.colours));
      // Reopening the tool asks nothing either.
      w.editor.closeTool();
      w.editor.openTool("inspectMetrology");
      await w.settle();
      expect(asked).toHaveBeenCalledTimes(1);
    });

    it("answers the latest question only, and Cancel keeps the map that was there", async () => {
      const asks = hold(w, "geodesicDistances");
      w.editor.openTool("inspectMetrology", "sources");
      click(UP);
      await vi.waitFor(() => expect(asks).toHaveLength(1));
      expect(sources().busy).toBe(true);
      click(SIDE);
      await vi.waitFor(() => expect(asks).toHaveLength(2));
      expect(asks.map((a) => a.signal.aborted)).toEqual([true, false]);
      expect(asks[1].args[1]).toHaveLength(2);
      asks[1].answer();
      await vi.waitFor(() => expect(sources().busy).toBe(false));
      expect(tool.sources.shown?.request.sources).toHaveLength(2);

      click([0, 0, 1]);
      await vi.waitFor(() => expect(asks).toHaveLength(3));
      tool.sources.cancel();
      await vi.waitFor(() => expect(sources().busy).toBe(false));
      expect([asks[2].signal.aborted, sources().error]).toEqual([true, null]);
      expect(sources().sources).toHaveLength(3);
      expect(tool.sources.shown?.request.sources).toHaveLength(2);
      tool.sources.show();
      await vi.waitFor(() => expect(asks).toHaveLength(4));
      tool.sources.clear();
      await vi.waitFor(() => expect(sources().busy).toBe(false));
      expect([asks[3].signal.aborted, sources().sources, overlay()]).toEqual([true, [], null]);
    });

    it("does not take the mesh from colours asked for later, and is at hand after them", async () => {
      const asks = hold(w, "geodesicDistances");
      w.editor.openTool("inspectMetrology", "sources");
      const { mesh } = ball;
      const other = { mesh, values: new Float32Array(4), map: "turbo" as const, min: 0, max: 1, band: null };
      const later: Record<string, () => unknown> = {
        map: () => new MapAsk(w.editor).show(other),
        field: () => field().execute({ mesh, mode: "thickness" }),
      };
      for (const [name, colour] of Object.entries(later)) {
        const n = asks.length;
        click(UP);
        await vi.waitFor(() => expect(asks).toHaveLength(n + 1));
        await colour();
        asks[n].answer();
        await vi.waitFor(() => expect(sources().busy).toBe(false));
        expect(tool.sources.shown, name).toBeNull();
        expect(overlay(), name).toBe(name === "map" ? other : null);
        expect(doc().surfaceField.mode).toBe(name === "map" ? "none" : "thickness");
        tool.sources.show();
        await vi.waitFor(() => expect(tool.sources.shown?.request.sources, name).toEqual([0]));
        expect(doc().surfaceField.mode).toBe("none");
        expect(asks).toHaveLength(n + 1);
        tool.sources.clear();
      }
    });

    it("takes the mesh from a surface field that is still computed, unless it is given up by then", async () => {
      const fields = hold(w, "fieldValues");
      w.editor.openTool("inspectMetrology", "sources");
      for (const cancelled of [true, false]) {
        const n = fields.length;
        const asked = field().execute({ mesh: ball.mesh, mode: "thickness" });
        await vi.waitFor(() => expect(fields).toHaveLength(n + 1));
        click(UP);
        await vi.waitFor(() => expect(sources()).toMatchObject({ busy: true, sources: [{ slot: 0 }] }));
        if (cancelled) {
          tool.sources.cancel();
        }
        fields[n].answer();
        expect(await asked).toMatchObject({ mesh: ball.mesh });
        await vi.waitFor(() => expect(sources().busy).toBe(false));
        expect(doc().surfaceField.mode).toBe(cancelled ? "thickness" : "none");
        expect(tool.sources.shown?.request.sources).toEqual(cancelled ? undefined : [0]);
        tool.sources.clear();
      }
    });

    it("says why there is none", async () => {
      vi.spyOn(w.scene.inspect, "geodesicDistances").mockRejectedValue(new Error("out of memory"));
      w.editor.openTool("inspectMetrology", "sources");
      click(UP);
      await vi.waitFor(() => expect(sources()).toMatchObject({ error: "out of memory", busy: false }));
      expect(tool.sources.shown).toBeNull();
    });

    it("draws iso-lines at the spacing asked for, or a round tenth of the way", async () => {
      await mapFrom(UP);
      const lines = () => sources().isoLines?.segments.length ?? 0;
      const { max } = tool.sources.shown!;
      expect([lines(), tool.sources.isoSpacing]).toEqual([0, 0.2]);
      expect(max).toBeGreaterThan(2);
      tool.sources.setIso({ on: true });
      const few = lines();
      expect(few).toBeGreaterThan(0);
      tool.sources.setIso({ spacing: 0.1 });
      expect(lines()).toBeGreaterThan(1.5 * few);
      tool.sources.setIso({ spacing: 0 });
      expect([lines(), sources().iso.spacing]).toEqual([few, null]);
      click(SIDE);
      await vi.waitFor(() => expect(tool.sources.shown?.request.sources).toHaveLength(2));
      expect(lines()).not.toBe(few);
      tool.sources.setIso({ on: false });
      expect(sources().isoLines).toBeNull();
    });

    it("is not asked for any longer once the tool is closed", async () => {
      const asks = hold(w, "geodesicDistances");
      const freed = vi.spyOn(w.scene.inspect, "releaseGeodesics");
      w.editor.openTool("inspectMetrology", "sources");
      click(UP);
      await vi.waitFor(() => expect(asks).toHaveLength(1));
      w.editor.closeTool();
      expect(asks[0].signal.aborted).toBe(true);
      await vi.waitFor(() => expect(sources().busy).toBe(false));
      expect([overlay(), sources().sources.length]).toEqual([null, 1]);
      expect(freed).toHaveBeenCalledTimes(1);
    });
  });

  describe("the path", () => {
    it("grows by the clicks in their order, and Close loop comes after them", async () => {
      w.editor.openTool("inspectMetrology", "path");
      for (const dir of CAP) {
        click(dir);
      }
      tool.path.closeLoop();
      await vi.waitFor(() => expect(path()).toMatchObject({ path: { closed: true }, tracing: false, error: null }), 5000);
      const loop = path().path!;
      expect(loop.points.map((p) => p.point)).toEqual(CAP.map((dir) => dir.map((v) => expect.closeTo(v, 0))));
      expect(loop.legs).toHaveLength(4);
      click(UP);
      await vi.waitFor(() => expect(path().error).toContain("The loop is closed"));
      tool.path.undoPoint();
      expect(path()).toMatchObject({ error: null, path: { closed: false } });
      expect(path().path!.legs).toHaveLength(3);
    });

    it("lets go of the leg under way when it is cancelled, undone, cleared or closed, but not when the clicks end", async () => {
      const asks = hold(w, "shortestSurfacePath");
      w.editor.openTool("inspectMetrology", "path");
      const start = async () => {
        const before = asks.length;
        tool.path.clear();
        click(UP);
        click(SIDE);
        await vi.waitFor(() => expect(asks).toHaveLength(before + 1));
        expect(path().tracing).toBe(true);
        return asks[before];
      };
      const ways: Record<string, [() => void, number]> = {
        cancelled: [() => tool.path.cancelTracing(), 1],
        undone: [() => tool.path.undoPoint(), 0],
        cleared: [() => tool.path.clear(), 0],
        closed: [() => w.editor.closeTool(), 1],
      };
      for (const [name, [leave, points]] of Object.entries(ways)) {
        w.editor.openTool("inspectMetrology", "path");
        const ask = await start();
        leave();
        await vi.waitFor(() => expect(path().tracing, name).toBe(false));
        expect([ask.signal.aborted, path().path?.points.length ?? 0, path().error], name).toEqual([true, points, null]);
      }
      w.editor.openTool("inspectMetrology", "path");
      const ask = await start();
      w.editor.toolbox.back();
      ask.answer();
      await vi.waitFor(() => expect(path().path?.points).toHaveLength(2));
      expect(path().tracing).toBe(false);
    });

    it("says why no way leads from one point to the next", async () => {
      vi.spyOn(w.scene.inspect, "shortestSurfacePath").mockRejectedValue(new Error("target is not reachable"));
      w.editor.openTool("inspectMetrology", "path");
      click(UP);
      click(SIDE);
      await vi.waitFor(() => expect(path().error).toMatch(/separate parts of the mesh/));
      expect(path().path?.points).toHaveLength(1);
    });

    it("trims the mesh to one side of the loop as one transaction, which uses the picks up", async () => {
      await mapFrom(UP);
      await drawLoop();
      await tool.path.commands.trim.execute("inside");
      expect(on()).toBeNull();
      expect(path().path).toBeNull();
      expect(path().report).toMatchObject({ label: "Trim Along Path", error: false });
      expect(path().report!.text).toMatch(/^Kept the inside \(\d+ triangles\)\.$/);
      expect([sources().mesh, overlay()]).toEqual([null, null]);
      await w.settle();
      expect(w.counts()).toEqual(allDone("Trim Along Path"));
    });

    it("splits the mesh into two as one transaction", async () => {
      await drawLoop();
      await tool.path.commands.split.execute();
      await w.settle();
      expect(doc().items.map((i) => i.name)).toEqual(["Ball", "Ball inside"]);
      expect(w.editor.selectedMesh).toBe(ball.mesh);
      expect(path().report!.text).toMatch(/^"Ball" keeps the outside \(\d+ triangles\) and "Ball inside" holds the inside \(\d+\)\.$/);
      expect(w.counts()).toEqual(allDone("Split Along Path"));
      w.editor.undo();
      await w.settle();
      expect(doc().items.map((i) => i.name)).toEqual(["Ball"]);
    });

    it("keeps the picks when a cut fails, and reacts to the mesh again after it", async () => {
      const torus = await w.scene.generatePrimitive({ kind: "torus", majorRadius: 1, minorRadius: 0.35 });
      const ring = addMesh("Ring", { positions: Float64Array.from(torus.positions), indices: torus.indices });
      w.editor.select(ring.mesh);
      await w.settle();
      tool.setMethod("heatMethod");
      w.editor.openTool("inspectMetrology", "sources");
      click(SIDE, SIDE);
      await vi.waitFor(() => expect(tool.sources.shown).not.toBeNull());
      const { shown } = tool.sources;
      w.editor.openTool("inspectMetrology", "path");
      // Once around the tube, off the lines of the mesh: such a loop has no two sides.
      [0, 0.3, 0, -0.3, 0.2].forEach((a, k) => {
        const t = (2 * Math.PI * k) / 5;
        click([Math.cos(t) * Math.cos(a), Math.sin(t), Math.cos(t) * Math.sin(a)], [Math.cos(a), 0, Math.sin(a)]);
      });
      tool.path.closeLoop();
      await vi.waitFor(() => expect(path().path?.closed).toBe(true));
      const loop = path().path;
      const { trim, split } = tool.path.commands;
      for (const cut of [() => trim.execute("outside"), () => split.execute()]) {
        await cut();
        await w.settle();
        expect(path()).toMatchObject({ error: null, report: { text: NO_CUT_MESSAGE, error: true } });
        expect(path().path).toBe(loop);
        expect(tool.sources.shown).toBe(shown);
        expect(w.counts()).toEqual(allDone());
      }
      await moveTo(ring, [0, 1, 0]);
      expect(path().path).toBeNull();
    });

    it("cuts nothing along a loop of the mesh as it was before a move that has yet to land", async () => {
      await drawLoop();
      let land!: () => void;
      const transaction = w.editor.transactions.begin({ label: "Move" })!;
      w.store.setPlacement(ball.mesh, { ...w.store.scene.placement(ball.mesh), translation: [0, 0, 5] });
      void transaction.commit(new Promise<void>((resolve) => (land = resolve)));
      const cut = tool.path.commands.trim.execute("inside");
      await tick();
      land();
      await cut;
      await w.settle();
      expect(path().path).toBeNull();
      expect(path().report).toMatchObject({ text: "The mesh has changed: draw the loop again.", error: true });
      expect(w.counts()).toEqual(allDone("Move"));
    });

    it("is kept as a polyline, as one transaction", async () => {
      const { keep } = tool.path.commands;
      await drawPath(UP);
      expect(keep.canExecute()).toBe(false);
      click(SIDE);
      await vi.waitFor(() => expect(path().path?.points).toHaveLength(2));
      w.editor.document.setMeshLocked(ball.mesh, true);
      await keep.execute();
      await w.settle();
      expect(doc().polylines.map((p) => p.name)).toEqual(["Ball path"]);
      expect(path()).toMatchObject({ report: { label: "Keep Path", text: 'Kept as "Ball path".' }, error: null });
      expect(path().path?.points).toHaveLength(2);
      expect(w.counts()).toEqual(allDone("Keep Path"));
      // What is drawn next, or nothing, is not about that any longer.
      tool.path.clear();
      expect(path()).toMatchObject({ path: null, report: null });
    });
  });
});
