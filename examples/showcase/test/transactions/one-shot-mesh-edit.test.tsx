// @vitest-environment jsdom
// What changes a mesh in one go: the buttons of the modeling, segment,
// collision, build plate and inspect panels, and the clicks of the drain hole,
// stamp and placement tools in the viewport, with the engine in a real Worker.
// Each is one undo step and one History row, or none when nothing changed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import type { Item } from "../../src/editor-core/document/types";
import { BuildPlatePanel } from "../../src/features/build-plate/ui/BuildPlatePanel";
import { CollisionPanel } from "../../src/features/collision/ui/CollisionPanel";
import { InspectMetrologyTool } from "../../src/features/inspect/tools/inspect-metrology-tool";
import { MetrologyPanel } from "../../src/features/inspect/ui/MetrologyPanel";
import {
  closePath,
  extendPath,
  type SurfacePath,
  type SurfacePick,
  startPath,
  traceLeg,
} from "../../src/features/inspect/ux/surface-paths";
import { SegmentCutTool } from "../../src/features/mesh-edit/tools/segment-cut-tool";
import { DrainTool } from "../../src/features/mesh-edit/tools/drain-tool";
import { StampTool } from "../../src/features/mesh-edit/tools/stamp-tool";
import { ModelingPanel } from "../../src/features/mesh-edit/ui/ModelingPanel";
import { SegmentCutPanel } from "../../src/features/mesh-edit/ui/SegmentCutPanel";
import { AlignPanel } from "../../src/features/transform/ui/AlignPanel";
import { PlacementPicksLayer } from "../../src/features/transform/ui/PlacementPicksLayer";
import { PlacementTool } from "../../src/features/transform/tools/placement-tool";
import type { PlacementWayId } from "../../src/features/transform/ux/placement-ways";
import { expectOneTransaction, expectOneTransactionPerClick, mountPanel, stateOf } from "../helpers/one-transaction";
import { lookFromFront, tap } from "../helpers/pointer";
import { ball } from "../helpers/stroke-script";
import { openViewport, type PagePoint, type ViewportRig } from "../helpers/viewport-rig";
import { allDone, createWorkerEditor, type WorkerEditor } from "../helpers/worker-editor";

let w: WorkerEditor;
let viewport: ViewportRig | null = null;

beforeEach(async () => {
  w = await createWorkerEditor();
});

afterEach(async () => {
  await viewport?.close();
  viewport = null;
  w.dispose();
});

const settle = () => act(async () => w.settle());

const addBall = (): Item => {
  const item = w.editor.document.addMesh(w.store, {
    name: "Ball",
    ...ball(),
    center: [0, 0, 0],
    radius: 1,
    volumeId: null,
    preset: null,
  });
  w.store.select(item.mesh);
  return item;
};

/** Puts `value` in a field, as typing it does. */
const typeInto = (selector: string, value: string): void => {
  const field = document.querySelector<HTMLInputElement>(selector)!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
};

/** The vertex of `positions` nearest to `at`. */
const vertexAt = (positions: ArrayLike<number>, at: readonly number[]): number => {
  let vertex = 0;
  let nearest = Infinity;
  for (let v = 0; v * 3 < positions.length; v++) {
    const d = Math.hypot(...[0, 1, 2].map((a) => positions[v * 3 + a] - at[a]));
    if (d < nearest) {
      [vertex, nearest] = [v, d];
    }
  }
  return vertex;
};
const pointOf = (positions: ArrayLike<number>, v: number) =>
  [positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]] as [number, number, number];

describe("the modeling panel", () => {
  it("Plane Cut", async () => {
    w.addCube("Box", 5);
    await expectOneTransactionPerClick(w, <ModelingPanel tool="planeCut" />, "[data-modeling-cut-run]", {
      label: "Plane cut",
      detail: "Box",
      failAt: [[w.scene.boolean, "cut"], [w.scene, "removeMesh"]],
    });
  });

  it("Hollow Mesh", async () => {
    w.addCube("Box", 5);
    await expectOneTransactionPerClick(w, <ModelingPanel tool="hollow" />, "[data-modeling-hollow-run]", {
      label: "Hollow Mesh",
      detail: "Box",
      failAt: [[w.scene.boolean, "hollowMesh"]],
    });
  });

  it("Drain Hole at the centre, with its plug", async () => {
    w.addCube("Box", 5);
    w.editor.toolbox.get(DrainTool)!.set({ depth: 3, generatePlug: true });
    await expectOneTransactionPerClick(w, <ModelingPanel tool="drain" />, "[data-modeling-drain-center]", {
      label: "Drain Hole",
      detail: "Box",
      failAt: [[w.scene.boolean, "punchDrainHole"]],
    });
    expect(w.editor.document.getSnapshot().items.map((i) => i.name)).toEqual(["Box", "Box plug"]);
  });

  it("Fill with Lattice", async () => {
    w.addCube("Box", 5);
    // Two cells along a side: the six of the default take the engine seconds.
    const coarse = () => typeInto("[data-lattice-cell]", "5");
    const transaction = { label: "Fill with Lattice", detail: "Box", failAt: [[w.scene, "latticeFill"] as const] };
    await expectOneTransactionPerClick(w, <ModelingPanel tool="lattice" />, "[data-lattice-run]", transaction, coarse);
  });
});

describe("a click on a mesh", () => {
  const click = async (at: PagePoint) => {
    await viewport!.press(at);
    await viewport!.release(at);
    // The click asks the engine what it hit: until that is answered, and what follows has begun.
    await act(async () => void (await w.scene.raycast([0, 0, 100], [0, 0, 1])));
  };

  it("punches a Drain Hole", async () => {
    const box = w.addCube("Box", 2);
    await settle();
    w.editor.toolbox.get(DrainTool)!.set({ diameter: 1, depth: 1 });
    w.editor.openTool("drain", "drainHole");
    viewport = await openViewport(w, [box], null);
    await expectOneTransaction(w, {
      label: "Drain Hole",
      detail: "Box",
      failAt: [[w.scene.boolean, "punchDrainHole"]],
      run: () => click(viewport!.at(0.4, 0.3, 2)),
    });
  });

  for (const [mode, meshes] of [
    ["embedUnion", 1],
    ["keepSeparate", 2],
  ] as const) {
    it(`presses a Surface Stamp (${mode})`, async () => {
      const box = w.addCube("Box", 2);
      await settle();
      w.editor.toolbox.get(StampTool)!.set({ uniformScale: 0.3, mode });
      w.editor.openTool("stamp", "placeStamp");
      viewport = await openViewport(w, [box], null);
      await expectOneTransaction(w, {
        label: "Surface Stamp",
        detail: "Box",
        failAt: [[w.scene.boolean, "placeMesh"]],
        run: () => click(viewport!.at(0.4, 0.3, 2)),
      });
      // The stamp itself, made for this one click, is not among them.
      expect(w.store.getSnapshot().meshes.size).toBe(meshes);
      expect(w.editor.document.getSnapshot().items).toHaveLength(meshes);
    });
  }

  const placement = () => w.editor.toolbox.getSnapshot();
  /** Places the selected mesh by clicks on these points of its front. */
  const place = async (way: PlacementWayId, clicks: [number, number][]) => {
    await act(async () => {
      w.editor.toolbox.get(PlacementTool)!.set({ up: "z", target: "+x" });
      w.editor.openTool("placement", way);
    });
    for (const [x, y] of clicks) {
      expect(w.counts().undo).toBe(0);
      await click(viewport!.at(x, y, 1));
      await settle();
    }
  };
  const report = () => w.editor.toolbox.get(PlacementTool)!.getSnapshot().report;
  const addBox = async (): Promise<Item> => {
    const box = w.addCube("Box");
    w.store.select(box.mesh);
    await settle();
    return box;
  };

  for (const [label, way, clicks] of [
    ["Lay Flat", "layFlat", [[0.2, 0.1]]],
    ["Align to Axis", "alignPoints", [[-0.5, -0.5], [0.5, 0.5]]],
    ["Align to Axis", "alignFace", [[0.2, 0.1]]],
    ["3-2-1 Alignment", "datum321", [[-0.8, -0.8], [0.8, -0.7], [0, 0.8], [-0.5, 0], [0.5, 0.2], [0.1, 0.1]]],
  ] as [string, PlacementWayId, [number, number][]][]) {
    it(`places it: ${label}, ${clicks.length} of ${way}`, async () => {
      const box = await addBox();
      viewport = await openViewport(w, [box], <PlacementPicksLayer />);
      await expectOneTransaction(w, {
        label,
        detail: "Box",
        failAt: [[w.store, "setPlacement"]],
        run: () => place(way, clicks),
      });
    });
  }

  it("ends a placement pick at its last click, also when the mesh has yet to be placed", async () => {
    const box = await addBox();
    viewport = await openViewport(w, [box], <PlacementPicksLayer />);
    let land!: () => void;
    void w.editor.transactions.begin({ label: "Before" })?.commit(new Promise<void>((resolve) => (land = resolve)));
    await act(async () => w.editor.openTool("placement", "layFlat"));
    // Its front, twice; laid flat, the front is at the bottom.
    await click(viewport.at(0.2, 0.1, 1));
    await vi.waitFor(() => expect(placement()).toEqual({ tool: "placement", subTool: null }));
    await click(viewport.at(-0.2, 0.1, 1));
    land();
    await settle();
    expect(w.counts()).toEqual(allDone("Lay Flat"));
    expect(w.scene.placement(box.mesh).rotation[8]).toBeCloseTo(-1, 6);
    expect(report()).toEqual({ label: "Lay Flat", mesh: box.mesh, text: "Rests on Z = 0", error: false });
  });

  it("records nothing for a mesh that is in place, and says why picks give no placement", async () => {
    const box = await addBox();
    viewport = await openViewport(w, [box], <PlacementPicksLayer />);
    await place("alignPoints", [[-0.5, 0], [0.5, 0]]);
    expect(report()).toEqual({ label: "Align to Axis", mesh: box.mesh, text: "Already in place", error: false });
    expect(w.counts()).toEqual(allDone());
    await place("alignPoints", [[0.5, 0], [0.5, 0]]);
    expect(report()?.error).toBe(true);
    expect(w.counts()).toEqual(allDone());
    expect(w.editor.view.getSnapshot().toast?.message).toBe(`Align to Axis failed: ${report()!.text}`);
  });
});

it("the align panel: Mirror Across Plane", async () => {
  const { mesh } = w.addCube("Box", 1, [3, 0, 0]);
  w.editor.document.setSymmetry({ mesh, point: [0, 0, 0], normal: [1, 0, 0], errorRms: 0, score: 1 });
  await expectOneTransactionPerClick(w, <AlignPanel />, '[data-align-action="symmetry-mirror"]', {
    label: "Mirror Across Symmetry",
    detail: "Box",
    failAt: [[w.scene, "edit"]],
  });
});

it("the collision panel: Nudge B toward A", async () => {
  const a = w.addCube("Anvil");
  const b = w.addCube("Hammer", 1, [4, 0, 0]);
  await settle();
  w.editor.document.pick("a", a.mesh);
  w.editor.document.pick("b", b.mesh);
  await expectOneTransactionPerClick(w, <CollisionPanel scene={w.scene} />, "[data-collision-nudge]", {
    label: "Nudge B toward A",
    detail: "Hammer",
    failAt: [[w.scene, "moveWithCollision"]],
  });
});

describe("the segment and cut panel", () => {
  let tool: SegmentCutTool;
  beforeEach(() => {
    tool = w.editor.toolbox.get(SegmentCutTool)!;
    lookFromFront(w.editor);
    addBall();
  });
  const click = (x: number, y: number, z: number) => tap(w.editor, [0, 0, 10], [x, y, z]);

  for (const [mode, label, names] of [
    ["split", "2-Point Split", ["Ball", "Ball (Part B)"]],
    ["keepA", "2-Point Cut (Keep A)", ["Ball"]],
    ["keepB", "2-Point Cut (Keep B)", ["Ball"]],
  ] as const) {
    it(label, async () => {
      w.editor.openTool("segmentCut");
      const drawLine = async () => {
        tool.line.clear();
        click(0.2, -3, 0);
        click(0.2, 3, 0);
        await vi.waitFor(() => expect(tool.line.getSnapshot().plane).not.toBeNull());
      };
      const button = `[data-segment-line-action="${mode}"]`;
      const failAt = [[w.scene.boolean, "cut"]] as const;
      await expectOneTransactionPerClick(w, <SegmentCutPanel />, button, { label, detail: "Ball", failAt }, drawLine);
      expect(w.editor.document.getSnapshot().items.map((i) => i.name)).toEqual(names);
      expect(w.store.getSnapshot().meshes.size).toBe(names.length);
    });
  }

  for (const keepOriginal of [false, true]) {
    it(`Segment Split that ${keepOriginal ? "keeps" : "replaces"} the mesh`, async () => {
      w.editor.openTool("segmentCut", "seeds");
      tool.seeds.change({ keepOriginal });
      const putSeeds = async () => {
        tool.seeds.clear();
        for (const turn of [0, 1, 2].map((k) => (k * 2 * Math.PI) / 3)) {
          click(0.8 * Math.cos(turn), 0.8 * Math.sin(turn), 0.6);
        }
        await vi.waitFor(() => expect(tool.seeds.getSnapshot().parts?.seeds).toHaveLength(3));
      };
      const parts = [1, 2, 3].map((k) => `Ball — Segment ${k}`);
      await expectOneTransactionPerClick(
        w,
        <SegmentCutPanel />,
        "[data-segment-seeds-split]",
        {
          label: "Segment Split (3 parts)",
          detail: "Ball",
          // At its third part, with two of them made.
          failAt: [[w.scene.repair, "extractSelectedFaces", 3]],
        },
        putSeeds,
      );
      expect(w.editor.document.getSnapshot().items.map((i) => i.name)).toEqual(keepOriginal ? ["Ball", ...parts] : parts);
    });
  }
});

describe("the build plate panel", () => {
  const ARRANGE = '[data-build-plate-action="arrange"]';
  const CLONE = '[data-multi-clone-action="run"]';

  it("Arrange on Plate", async () => {
    const [a, b, c] = [-3, 0, 3].map((x) => w.addCube(`Box ${x}`, 1, [x, 40, 7]));
    w.store.select(a.mesh);
    w.editor.document.setMulti([a.mesh, b.mesh, c.mesh]);
    await expectOneTransactionPerClick(w, <BuildPlatePanel />, ARRANGE, {
      label: "Arrange on Plate",
      detail: "3 items",
      failAt: [[w.store, "setPlacement", 2]],
      staysOn: true,
    });
  });

  it("Arrange records nothing when every mesh is in place", async () => {
    const box = w.addCube("Box", 1, [3, 40, 7]);
    w.store.select(box.mesh);
    await settle();
    const panel = await mountPanel(w, <BuildPlatePanel />);
    await panel.click(ARRANGE);
    await settle();
    expect(w.counts()).toEqual(allDone("Arrange on Plate"));
    expect(w.editor.view.getSnapshot().historyStack.steps[0].detail).toBe("Box");
    await panel.click(ARRANGE);
    await settle();
    expect(w.counts()).toEqual(allDone("Arrange on Plate"));
    const said = panel.host.querySelector('[data-tool-report="Arrange on Plate"]');
    expect(said?.textContent).toBe("Arrange on Plate: 1 mesh already in place");
    await panel.close();
  });

  it("Clone Mesh", async () => {
    const box = w.addCube("Box");
    w.store.select(box.mesh);
    await expectOneTransactionPerClick(w, <BuildPlatePanel />, CLONE, {
      label: "Clone Mesh",
      detail: "Box",
      failAt: [[w.store, "setPlacement", 2]],
    });
    expect(w.editor.document.getSnapshot().items.length).toBeGreaterThan(2);
  });

  it("leaves no copy when the engine refuses one of them", async () => {
    const box = w.addCube("Box");
    w.store.select(box.mesh);
    await settle();
    const before = stateOf(w);
    const add = w.scene.addMesh;
    let calls = 0;
    // The second copy has a triangle on a vertex it has not.
    w.scene.addMesh = (positions, indices, options) =>
      add.call(w.scene, positions, ++calls === 2 ? Uint32Array.of(0, 1, 999) : indices, options);
    const panel = await mountPanel(w, <BuildPlatePanel />);
    await panel.click(CLONE);
    await settle();
    expect(calls).toBeGreaterThan(2);
    expect(w.counts()).toEqual(allDone());
    expect(stateOf(w)).toEqual(before);
    expect(w.editor.view.getSnapshot().toast?.message).toMatch(/^Clone Mesh failed: /);
    expect(panel.host.querySelector('[data-tool-report="Clone Mesh"]')?.className).toContain("error");
    await panel.close();
  });
});

describe("a closed path on the surface", () => {
  /** A loop around the ball at the height `y`, through vertices of it. */
  async function loopAround(mesh: Item["mesh"], y: number): Promise<SurfacePath> {
    const p = w.scene.views(mesh).positions();
    const r = Math.sqrt(1 - y * y);
    const picks = [0, 1, 2, 3].map((k): SurfacePick => {
      const slot = vertexAt(p, [r * Math.cos((k * Math.PI) / 2), y, r * Math.sin((k * Math.PI) / 2)]);
      return { slot, point: pointOf(p, slot) };
    });
    const leg = (a: SurfacePick, b: SurfacePick) => traceLeg(w.scene, mesh, a, b, "dijkstra");
    let path = startPath(picks[0]);
    for (let k = 1; k < picks.length; k++) {
      path = extendPath(path, picks[k], await leg(picks[k - 1], picks[k]));
    }
    return closePath(path, await leg(picks[3], picks[0]));
  }

  /** The path tool, with its panel open. */
  const openPath = () => {
    w.editor.openTool("inspectMetrology");
    return w.editor.toolbox.get(InspectMetrologyTool)!.path;
  };

  for (const [action, label, calls] of [
    ["path-trim-inside", "Trim Along Path", [1]],
    ["path-trim-outside", "Trim Along Path", [1]],
    ["path-split", "Split Along Path", [1, 2]],
  ] as const) {
    it(`${label}: ${action}`, async () => {
      const { mesh } = addBall();
      await settle();
      const path = await loopAround(mesh, 0.7);
      const tool = openPath();
      await expectOneTransactionPerClick(
        w,
        <MetrologyPanel />,
        `[data-action="${action}"]`,
        { label, detail: "Ball", failAt: calls.map((call) => [w.scene.boolean, "trimByCurve", call] as const) },
        () => tool["patch"]({ mesh, path }),
      );
      // A cut that landed has used the picks up.
      expect(tool.getSnapshot().path).toBeNull();
    });
  }

  it("stays, with the reason, when the cut fails", async () => {
    const { mesh } = addBall();
    await settle();
    const path = await loopAround(mesh, 0.7);
    const tool = openPath();
    const panel = await mountPanel(w, <MetrologyPanel />);
    await act(async () => tool["patch"]({ mesh, path }));
    const before = stateOf(w);
    w.scene.boolean.trimByCurve = () => Promise.reject(new Error("no room"));
    await panel.click('[data-action="path-split"]');
    await settle();
    expect(stateOf(w)).toEqual(before);
    expect(tool.getSnapshot()).toMatchObject({ path, report: { text: "no room", error: true } });
    const report = panel.host.querySelector('[data-tool-report="Split Along Path"]');
    expect(report?.textContent).toBe("Split Along Path: no room");
    await panel.close();
  });
});
