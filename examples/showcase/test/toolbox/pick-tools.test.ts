// The tools that take points of the meshes, without a page: which mesh a click
// is for, what the points do, and what is left when the mesh or the tool goes.
// The engine is in a real Worker.
import type { Vec3 } from "fast-mesh-wasm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toolHint, toolViewport } from "../../src/editor-core";
import type { Item } from "../../src/editor-core/document/types";
import { AlignTool } from "../../src/features/transform/tools/align-tool";
import { PlacementTool } from "../../src/features/transform/tools/placement-tool";
import { transformCommands } from "../../src/features/transform/ux/transform-commands";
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

const click = (x: number, y: number, z = 1) => tap(w.editor, EYE, [x, y, z]);
const near = (p: readonly number[]) => p.map((v) => expect.closeTo(v, 4));
const on = () => w.editor.toolbox.getSnapshot().subTool;
const hint = () => toolHint(w.editor.toolbox, false);
const toast = () => w.editor.view.getSnapshot().toast?.message;

/** Moves a mesh, as one edit. */
async function moveTo(item: Item, translation: Vec3): Promise<void> {
  await w.editor.runner.run({ label: "Move" }, async () => {
    const placement = w.store.scene.placement(item.mesh);
    w.store.setPlacement(item.mesh, { ...placement, translation });
  });
  await w.settle();
}

/** Moves a mesh by an edit that has yet to land. Returns how to land it. */
function moveSlowly(item: Item, translation: Vec3): () => void {
  let land!: () => void;
  const edit = w.editor.edits.begin({ label: "Move" })!;
  w.store.setPlacement(item.mesh, { ...w.store.scene.placement(item.mesh), translation });
  void edit.commit(new Promise<void>((resolve) => (land = resolve)));
  return land;
}

describe("placement", () => {
  let tool: PlacementTool;
  beforeEach(() => {
    tool = w.editor.toolbox.get(PlacementTool)!;
  });
  const spots = () => tool.picks[on() as keyof typeof tool.picks].getSnapshot().spots;
  const report = () => tool.getSnapshot().report;

  async function addSelected(name: string, center: Vec3 = [0, 0, 0]): Promise<Item> {
    const item = w.addCube(name, 1, center);
    w.editor.select(item.mesh);
    await w.settle();
    return item;
  }

  it("takes no clicks until one of its picks is on, which says what to click", async () => {
    await addSelected("Box");
    w.editor.openTool("placement");
    expect(on()).toBeNull();
    expect(click(0, 0)).toBe(false);

    w.editor.openTool("placement", "layFlat");
    expect(toolViewport(w.editor.toolbox)).toMatchObject({ takesClicks: true, hidesGizmo: true, crosshair: true });
    expect(hint()).toBe("Click the face to lay the mesh on · Esc cancels");
    // It never comes back by itself: its last click places the mesh.
    w.editor.closeTool();
    w.editor.openTool("placement");
    expect(on()).toBeNull();
  });

  it("asks for each point of 3-2-1 by what it is for", async () => {
    await addSelected("Box");
    w.editor.openTool("placement", "datum321");
    const asked: (string | null)[] = [];
    for (const [x, y] of [[-0.8, -0.8], [0.8, -0.7], [0, 0.8], [-0.5, 0], [0.5, 0.2], [0.1, 0.1]]) {
      asked.push(hint());
      const before = spots().length;
      click(x, y);
      await vi.waitFor(() => expect(on() === null || spots().length === before + 1).toBe(true));
    }
    expect(asked).toEqual(
      [
        "Primary plane: click point 1 of 3",
        "Primary plane: click point 2 of 3",
        "Primary plane: click point 3 of 3",
        "Secondary direction: click point 1 of 2",
        "Secondary direction: click point 2 of 2",
        "Origin: click the last point",
      ].map((what) => `${what} · Esc cancels`),
    );
    await w.settle();
    expect(w.counts()).toEqual(allDone("3-2-1 Alignment"));
    expect(report()).toMatchObject({ text: "3-2-1 alignment applied", error: false });
  });

  it("takes points of the selected mesh only, whatever is in front of it", async () => {
    w.addCube("Screen", 0.5, [0, 0, 4]);
    await addSelected("Box", [0, 0, -4]);
    w.editor.openTool("placement", "alignPoints");
    click(5, 0, -3); // On nothing.
    click(0, 0, -3);
    await vi.waitFor(() => expect(spots()).toEqual([{ point: near([0, 0, 1]), normal: [0, 0, 1] }]));
  });

  it("keeps the points on the mesh when it moves between two clicks", async () => {
    const box = await addSelected("Box");
    w.editor.commands.transform.patch({ alignTargetAxis: "+x" });
    w.editor.openTool("placement", "alignPoints");
    click(-0.5, 0);
    await vi.waitFor(() => expect(spots()).toHaveLength(1));
    await moveTo(box, [0, 1, 0]);
    expect(on()).toBe("alignPoints");
    click(0.5, 1);
    await vi.waitFor(() => expect(report()).toMatchObject({ text: "Direction aligned to +X", error: false }));
    await w.settle();
    // On the mesh the two are along X already: nothing had to turn.
    expect([...w.store.scene.placement(box.mesh).rotation]).toEqual(near([1, 0, 0, 0, 1, 0, 0, 0, 1]));
  });

  it("places the mesh from where it is once a move before has landed", async () => {
    const box = await addSelected("Box");
    w.editor.openTool("placement", "layFlat");
    const land = moveSlowly(box, [5, 0, 7]);
    // Where the mesh was: the engine may not have moved it yet.
    vi.spyOn(w.scene, "raycast").mockResolvedValueOnce({
      mesh: box.mesh,
      triangle: 2,
      point: [0.5, 0, 1],
      distance: 9,
      barycentric: [0.2, 0.3, 0.5],
    });
    click(0.5, 0);
    await vi.waitFor(() => expect(on()).toBeNull());
    land();
    await w.settle();
    expect(w.counts()).toEqual(allDone("Move", "Lay Flat"));
    expect(w.store.scene.placement(box.mesh).translation).toEqual(near([5, 0, 1]));
    expect(report()).toEqual({ mesh: box.mesh, text: "Laid flat on Z = 0", error: false });
  });

  it("drops its last click while a command runs, and stays on", async () => {
    await addSelected("Box");
    w.editor.openTool("placement", "layFlat");
    let finish!: () => void;
    const running = w.editor.runner.run({ label: "Another", recordHistory: false }, () => new Promise<void>((r) => (finish = r)));
    const raycast = vi.spyOn(w.scene, "raycast");
    click(0, 0);
    await vi.waitFor(() => expect(raycast).toHaveBeenCalled());
    await w.scene.raycast(EYE, [0, 0, -1]);
    finish();
    await running;
    await w.settle();
    expect(on()).toBe("layFlat");
    expect(w.counts()).toEqual(allDone());
    click(0, 0);
    await vi.waitFor(() => expect(on()).toBeNull());
    await w.settle();
    expect(w.counts()).toEqual(allDone("Lay Flat"));
  });

  it("stops with another mesh, and with one that is locked or gone", async () => {
    const other = await addSelected("Other", [4, 0, 0]);
    const box = await addSelected("Box");
    const start = async () => {
      w.editor.select(box.mesh);
      w.editor.openTool("placement", "datum321");
      click(0, 0);
      await vi.waitFor(() => expect(spots()).toHaveLength(1));
    };
    await start();
    w.editor.select(other.mesh);
    expect(on()).toBeNull();
    expect(w.editor.toolbox.getSnapshot().tool).toBe("placement");
    // The points of a pick that was left are not waiting for the next.
    w.editor.select(box.mesh);
    w.editor.openTool("placement", "datum321");
    expect(spots()).toEqual([]);

    await start();
    w.editor.document.setMeshLocked(box.mesh, true);
    expect(on()).toBeNull();
    w.editor.document.setMeshLocked(box.mesh, false);
    await start();
    w.editor.document.removeMesh(w.store, box);
    expect(on()).toBeNull();
  });

  it("says how the last one went for as long as its mesh is there, and forgets it with the next", async () => {
    const box = await addSelected("Box");
    w.editor.commands.transform.patch({ alignTargetAxis: "+x" });
    w.editor.openTool("placement", "alignPoints");
    click(0.5, 0);
    click(0.5, 0);
    await vi.waitFor(() => expect(report()).toMatchObject({ mesh: box.mesh, error: true }));
    expect(toast()).toBe(`Align to Axis failed: ${report()!.text}`);
    w.editor.openTool("placement", "alignPoints");
    expect(report()).toBeNull();

    w.editor.toolbox.back();
    tool.toOrigin("center");
    const text = "Already at the origin";
    await vi.waitFor(() => expect(report()).toEqual({ mesh: box.mesh, text, error: false }));
    w.editor.document.removeMesh(w.store, box);
    expect(report()).toBeNull();
  });

  it("says how far it moved to the origin also when that had to wait for a move before it", async () => {
    const box = await addSelected("Box");
    const land = moveSlowly(box, [0, 0, 7]);
    tool.toOrigin("center");
    expect(report()).toBeNull();
    land();
    await vi.waitFor(() => expect(report()?.text).toBe("Centre moved to the origin (7 mm)"));
    await w.settle();
    expect(w.counts()).toEqual(allDone("Move", "Move to Origin (Center)"));

    // Nothing is said of a mesh that is gone by then.
    const landAgain = moveSlowly(box, [0, 0, 7]);
    tool.clearReport();
    tool.toOrigin("center");
    w.editor.document.removeMesh(w.store, box);
    landAgain();
    await w.settle();
    expect(report()).toBeNull();
    expect(toast()).toBeUndefined();
  });

  it("moves to the origin also when another command is asked for while that waits its turn", async () => {
    const box = await addSelected("Box");
    const land = moveSlowly(box, [0, 0, 7]);
    tool.toOrigin("center");
    const next = w.editor.commands.modeling.subdivide.execute({ mesh: box.mesh });
    land();
    await next;
    await w.settle();
    expect(w.counts()).toEqual(allDone("Move", "Move to Origin (Center)", "Subdivide"));
    expect(report()?.text).toBe("Centre moved to the origin (7 mm)");
  });

  it("says why a mesh that is locked by then does not go to the origin", async () => {
    const box = await addSelected("Box");
    const land = moveSlowly(box, [0, 0, 7]);
    tool.toOrigin("center");
    w.editor.document.setMeshLocked(box.mesh, true);
    land();
    await w.settle();
    expect(w.counts()).toEqual(allDone("Move"));
    expect(toast()).toBe('"Box" is locked: unlock it to change it.');
    expect(report()).toBeNull();
  });

  it("moves to the origin and applies the transform, ending a pick", async () => {
    const box = await addSelected("Box", [3, 0, 0]);
    w.editor.openTool("placement", "layFlat");
    tool.toOrigin("bottom");
    expect(on()).toBeNull();
    expect(report()?.text).toBe("Bottom centre moved to the origin (3.16 mm)");
    await w.settle();
    expect(await tool.applyTransform()).toBe(true);
    expect(report()?.text).toBe("Transform applied: the placement is now the identity");
    expect(w.store.scene.placement(box.mesh).translation).toEqual([0, 0, 0]);
    expect(await tool.applyTransform()).toBe(false);
    expect(report()?.text).toBe("The placement already is the identity");
    await w.settle();
    expect(w.counts()).toEqual(allDone("Move to Origin (Bottom)", "Apply Transform"));

    w.editor.document.setMeshLocked(box.mesh, true);
    tool.toOrigin("center");
    expect(await tool.applyTransform()).toBe(false);
    await w.settle();
    expect(w.counts().rows).not.toContain("Move to Origin (Center)");
  });
});

describe("landmark pairs", () => {
  let tool: AlignTool;
  let moving: Item;
  let fixed: Item;
  beforeEach(async () => {
    tool = w.editor.toolbox.get(AlignTool)!;
    [fixed, moving] = [w.addCube("Fixed", 1, [3, 0, 0]), w.addCube("Moving", 1, [-3, 0, 0])];
    w.editor.select(moving.mesh);
    await w.settle();
  });
  const landmarks = () => tool.landmarks.getSnapshot().landmarks;
  const count = () => [landmarks()?.movingPoints.length ?? 0, landmarks()?.fixedPoints.length ?? 0];

  /** Points of a cube's front, off one line. */
  const FRONT: readonly (readonly [number, number])[] = [[-0.5, -0.5], [0.5, -0.5], [0, 0.5]];

  /** Clicks the same points on both meshes, where they stand. */
  async function pickPairs(points = FRONT): Promise<void> {
    w.editor.openTool("align", "landmarks");
    const [m, f] = [moving, fixed].map((item) => w.store.scene.matrix4(item.mesh));
    for (const [x, y] of points) {
      click(m[12] + x, m[13] + y, m[14] + 1);
      click(f[12] + x, f[13] + y, f[14] + 1);
    }
    await vi.waitFor(() => expect(count()).toEqual([points.length, points.length]));
  }

  it("asks for a point and its match in turn, and takes them as fast as they are clicked", async () => {
    w.editor.openTool("align", "landmarks");
    expect(toolViewport(w.editor.toolbox)).toMatchObject({ takesClicks: true, hidesGizmo: true, crosshair: true });
    expect(hint()).toBe("Pair 1: click a point on the moving mesh (Moving) · Esc stops");
    expect(landmarks()).toBeNull();
    click(-3, 0.5);
    click(3, 0.5);
    click(-3, 0);
    await vi.waitFor(() => expect(count()).toEqual([2, 1]));
    expect(landmarks()).toMatchObject({
      moving: moving.mesh,
      fixed: fixed.mesh,
      movingPoints: [near([0, 0.5, 1]), near([0, 0, 1])],
      fixedPoints: [near([0, 0.5, 1])],
    });
    expect(hint()).toBe("Pair 2: click the matching point on the fixed mesh (Fixed) · Esc stops");
  });

  it("does not pick for a mesh that is locked, and stops when it is locked meanwhile", async () => {
    await pickPairs(FRONT.slice(0, 1));
    w.editor.document.setMeshLocked(moving.mesh, true);
    expect(w.editor.toolbox.getSnapshot()).toEqual({ tool: "align", subTool: null });
    expect(count()).toEqual([1, 1]);
    w.editor.closeTool();
    w.editor.openTool("align");
    expect(w.editor.toolbox.getSnapshot()).toEqual({ tool: "align", subTool: null });
    const pick = () => transformCommands(w.editor).find((c) => c.id === "align:landmarks-pick");
    expect(pick()?.disabled).toBe(true);
    w.editor.document.setMeshLocked(moving.mesh, false);
    expect(pick()?.disabled).toBe(false);
    // The one that stays may be locked.
    w.editor.document.setMeshLocked(fixed.mesh, true);
    expect(pick()?.disabled).toBe(false);
  });

  it("looks past the mesh whose turn it is not", async () => {
    await moveTo(moving, [6, 0, -4]); // Behind the fixed one.
    w.editor.openTool("align", "landmarks");
    click(2.5, 0);
    await vi.waitFor(() => expect(count()).toEqual([1, 0]));
    click(-3, 0); // Nothing is there now.
    click(2.5, 0);
    await vi.waitFor(() => expect(count()).toEqual([1, 1]));
    expect(landmarks()).toMatchObject({
      movingPoints: [near([(2.5 * 13) / 9 - 3, 0, 1])],
      fixedPoints: [near([-0.5, 0, 1])],
    });
  });

  it("goes with the selection until its first point, and then keeps to its meshes", async () => {
    const third = w.addCube("Third", 1, [0, 4, 0]);
    await w.settle();
    w.editor.openTool("align", "landmarks");
    w.editor.select(third.mesh);
    expect(hint()).toContain("(Third)");
    expect(w.editor.document.getSnapshot().alignPair).toEqual({ moving: null, fixed: null });
    w.editor.select(moving.mesh);
    click(-3, 0);
    await vi.waitFor(() => expect(count()).toEqual([1, 0]));
    w.editor.select(third.mesh);
    expect(w.editor.document.getSnapshot().alignPair).toEqual({ moving: moving.mesh, fixed: fixed.mesh });
    expect(count()).toEqual([1, 0]);
    expect(hint()).toContain("(Fixed)");
  });

  it("keeps the points when it is left, and drops them with their meshes or for other ones", async () => {
    const third = w.addCube("Third", 1, [0, 4, 0]);
    await pickPairs();
    w.editor.toolbox.back();
    expect(click(-3, 0)).toBe(false);
    expect(count()).toEqual([3, 3]);
    w.editor.closeTool();
    w.editor.openTool("align", "landmarks");
    expect(count()).toEqual([3, 3]);

    w.editor.document.setAlignPair({ fixed: third.mesh });
    expect(landmarks()).toBeNull();
    expect(on()).toBe("landmarks");
    w.editor.document.setAlignPair({ fixed: fixed.mesh });
    await pickPairs();
    w.editor.closeTool();
    w.editor.document.removeMesh(w.store, fixed);
    expect(landmarks()).toBeNull();
  });

  it("takes no clicks without two meshes", async () => {
    w.editor.openTool("align", "landmarks");
    w.editor.document.removeMesh(w.store, fixed);
    expect(on()).toBeNull();
    w.editor.closeTool();
    w.editor.openTool("align");
    expect(on()).toBeNull();
  });

  it("takes back the last point, or all of them", async () => {
    await pickPairs();
    tool.landmarks.undoPoint();
    expect(count()).toEqual([3, 2]);
    expect(hint()).toContain("Pair 3: click the matching point");
    tool.landmarks.clear();
    expect(landmarks()).toBeNull();
    expect(on()).toBeNull();
  });

  it("aligns by the pairs as one edit, from where the meshes are by then", async () => {
    await pickPairs();
    const land = moveSlowly(moving, [2, 3, 1]);
    const done = tool.landmarks.align();
    expect(on()).toBeNull();
    land();
    await done;
    await w.settle();
    expect(w.counts()).toEqual(allDone("Move", "Landmark Align"));
    expect(w.editor.view.getSnapshot().historyStack.steps[1].detail).toBe("Moving");
    // It was made 6 to the left of the fixed one, which is where it is now.
    expect(w.store.scene.placement(moving.mesh).translation).toEqual(near([6, 0, 0]));
    const { fit, error } = tool.landmarks.getSnapshot();
    expect(error).toBeNull();
    expect(fit).toEqual({
      rmse: expect.closeTo(0, 6),
      scale: 1,
      residuals: [0, 0, 0].map((v) => expect.closeTo(v, 6)),
    });
    // The pairs are still there, to add to.
    expect(count()).toEqual([3, 3]);
    tool.landmarks.clear();
    expect(tool.landmarks.getSnapshot().fit).toBeNull();
  });

  it("says why it could not align", async () => {
    await pickPairs(FRONT.slice(0, 2));
    await tool.landmarks.align();
    await w.settle();
    expect(w.counts()).toEqual(allDone());
    expect(on()).toBe("landmarks");

    tool.landmarks.clear();
    await pickPairs();
    vi.spyOn(w.scene.align!, "alignByLandmarks").mockRejectedValueOnce(new Error("no room"));
    await tool.landmarks.align();
    await w.settle();
    expect(w.counts()).toEqual(allDone());
    expect(tool.landmarks.getSnapshot()).toMatchObject({ fit: null, error: "no room" });
    await tool.landmarks.align();
    expect(tool.landmarks.getSnapshot()).toMatchObject({ error: null });
  });

  it("finds a click right after an undo on the mesh as it is again", async () => {
    await w.editor.runner.run({ label: "Subdivide" }, () => w.store.repair(moving.mesh, { op: "subdivide", levels: 2 }));
    await w.settle();
    w.editor.openTool("align", "landmarks");
    w.editor.undo();
    click(-2.7, 0.2);
    await vi.waitFor(() => expect(landmarks()?.movingPoints).toEqual([near([0.3, 0.2, 1])]));
  });
});
