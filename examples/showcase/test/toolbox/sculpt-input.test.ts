// The pointer over what is sculpted (#229): the brush that shows there, what a
// press takes hold of, and what is done with Alt, with the wheel and with a second
// finger. The engine is in a real Worker. How whole strokes go, at which moment
// what is sent, is in `../stroke-ops.test.tsx`; that each is a transaction, in
// `../transactions/stroke.test.tsx`.
import type { MeshHandle, RayHit, RepairOp, Vec3 } from "fast-mesh-wasm";
import type { PointerPhase, PointerSample } from "fast-mesh-wasm/editor";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Item } from "../../src/editor-core/document/types";
import { SculptTool } from "../../src/features/sculpt/tools/sculpt-tool";
import { NORMAL_MARKER } from "../../src/features/sculpt/ux/sculpt-math";
import { blobbySphere } from "../../src/io/demo";
import type { BrushId } from "../../src/shared/domain/sculpt-types";
import { drag, lookFromFront, tap } from "../helpers/pointer";
import { allDone, createWorkerEditor, type WorkerEditor } from "../helpers/worker-editor";

const EYE: Vec3 = [0, 0, 10];

let w: WorkerEditor;
let tool: SculptTool;

beforeEach(async () => {
  w = await createWorkerEditor();
  lookFromFront(w.editor);
  tool = w.editor.toolbox.get(SculptTool)!;
});

afterEach(() => {
  vi.restoreAllMocks();
  w.dispose();
});

/** A ball with bumps, of which every brush can change something. */
const addBall = (name: string, radius: number, center: Vec3): Item =>
  w.editor.document.addMesh(w.store, {
    ...blobbySphere(center, radius, 32, 20, 0.05),
    ...{ name, center, radius, volumeId: null, preset: null },
  });

const pointer = (phase: PointerPhase, [x, y]: readonly [number, number], more?: Partial<PointerSample>) =>
  drag(w.editor, phase, [x, y, 1], more);
const hover = (at: readonly [number, number], more?: Partial<PointerSample>) =>
  pointer("move", at, { buttons: 0, ...more });
const altClick = (x: number, y: number) => tap(w.editor, EYE, [x, y, 1], { altKey: true });
const wheel = (deltaY: number, ctrlKey = true) =>
  w.editor.pointer.dispatchWheel({
    ...{ clientX: 220, clientY: 210, deltaX: 0, deltaY },
    ...{ ctrlKey, shiftKey: false, altKey: false, metaKey: false },
  });

const cursor = () => tool.cursor.get();
const shownOn = ({ mesh }: Item) => vi.waitFor(() => expect(cursor()?.mesh).toBe(mesh));
const isHeld = () => w.editor.scene.camera.navigationLocked;
/** Until the press was answered and the brush has hold of the mesh. */
const taken = () => vi.waitFor(() => expect(isHeld()).toBe(true));
/** Until the engine has answered all it was asked. */
const answered = async () => {
  await w.scene.raycast(EYE, [0, 0, 1]);
  await w.settle();
};
const target = () => tool.getSnapshot().target;

/** Holds the answers to the next raycasts until each is let go of here. The ones after those are answered. */
function holdRaycasts(count: number): readonly (() => void)[] {
  const real = w.scene.raycast.bind(w.scene);
  const letGo: (() => void)[] = [];
  vi.spyOn(w.scene, "raycast").mockImplementation(((...args: Parameters<typeof real>) => {
    const answer = real(...args) as Promise<RayHit | null>;
    return letGo.length === count ? answer : new Promise((resolve) => letGo.push(() => resolve(answer)));
  }) as never);
  return letGo;
}

describe("the brush under the pointer", () => {
  let box: Item;
  beforeEach(() => {
    box = w.addCube("Box", 1);
  });

  it("is as large as it is on that mesh, and points the way the surface goes", async () => {
    w.editor.openTool("sculpt", "inflate");
    hover([0.2, 0.1]);
    await shownOn(box);
    const radius = box.radius / 4;
    const near = (...values: number[]) => values.map((value) => expect.closeTo(value, 5));
    expect(cursor()).toMatchObject({ point: near(0.2, 0.1, 1), normal: near(0, 0, 1), radius, detail: null });
    const way = () => cursor()!.way;
    expect(way()).toEqual(near(0, 0, NORMAL_MARKER * radius));
    // It changes with the brush, though the pointer holds still.
    for (const [id, out] of [["deflate", -1], ["crease", -1], ["smooth", 0], ["grab", 0], ["mask", 0]] as const) {
      w.editor.openTool("sculpt", id);
      hover([0.2, 0.1]);
      await shownOn(box);
      expect(way()).toEqual(near(0, 0, out * NORMAL_MARKER * radius));
    }
  });

  it("follows its settings while the pointer holds still", async () => {
    w.editor.openTool("sculpt", "clay");
    hover([0, 0]);
    await shownOn(box);
    tool.setSize(0.5);
    expect(cursor()!.radius).toBeCloseTo(box.radius / 2, 9);
    // Dyntopo's edges are shown as a ring: here half as long as the radius.
    tool.set({ dyntopo: true, dyntopoDetail: 0.5 });
    expect(cursor()!.detail).toBeCloseTo(0.5, 9);
    tool.set({ dyntopo: false });
    expect(cursor()!.detail).toBeNull();
    w.editor.openTool("sculpt", "mask");
    hover([0, 0]);
    await shownOn(box);
    tool.masking.setSize(0.1);
    expect(cursor()!.radius).toBeCloseTo(box.radius / 10, 9);
  });

  it("goes over to another mesh, which is then the one to work on", async () => {
    const other = w.addCube("Other", 0.5, [3, 0, 0]);
    w.editor.select(box.mesh);
    w.editor.openTool("sculpt", "inflate");
    hover([3, 0]);
    await shownOn(other);
    expect(target()).toBe(other.mesh);
    expect(cursor()!.radius).toBeCloseTo(other.radius / 4, 9);
    // It has nothing to do with the selection, until another is selected.
    expect(w.editor.selectedMesh).toBe(box.mesh);
    w.editor.select(null);
    expect(target()).toBe(other.mesh);
    w.editor.select(box.mesh);
    expect(target()).toBe(box.mesh);

    tool.setPinned(true);
    hover([3, 0.1]);
    await vi.waitFor(() => expect(cursor()).toBeNull());
    expect(target()).toBe(box.mesh);
  });

  it("goes with the pointer, and is not there while the camera is turned", async () => {
    w.editor.openTool("sculpt", "inflate");
    const back = async () => {
      hover([0, 0]);
      await shownOn(box);
    };
    await back();
    hover([4, 0]);
    await vi.waitFor(() => expect(cursor()).toBeNull());
    await back();
    pointer("leave", [0, 0], { buttons: 0 });
    expect(cursor()).toBeNull();
    await back();
    // Pressed beside the mesh: that drag is the camera's.
    pointer("down", [4, 0]);
    await answered();
    pointer("move", [0, 0]);
    expect(cursor()).toBeNull();
    pointer("up", [0, 0]);
    await answered();
    expect(cursor()).toBeNull();
    await back();
    w.editor.toolbox.back();
    expect(cursor()).toBeNull();
  });

  it("is not on a locked mesh, nor on what that one hides", async () => {
    w.editor.document.setMeshLocked(w.addCube("Lid", 0.5, [0, 0, 3]).mesh, true);
    w.editor.openTool("sculpt", "inflate");
    hover([0.9, 0.9]);
    await shownOn(box);
    hover([0, 0]);
    await vi.waitFor(() => expect(cursor()).toBeNull());
    // What is only hidden does not count.
    w.store.setDisplay(w.editor.document.getSnapshot().items[1].mesh, { visible: false });
    hover([0, 0.1]);
    await shownOn(box);
  });

  it("is back with the mouse after two fingers were down", async () => {
    w.editor.openTool("sculpt", "inflate");
    const finger = (pointerId: number) => ({ pointerType: "touch", pointerId, isExtraFinger: pointerId > 1 });
    for (const phase of ["down", "up"] as const) {
      pointer(phase, [-4, 0], finger(1));
      pointer(phase, [4, 0], finger(2));
    }
    await answered();
    hover([0, 0]);
    await shownOn(box);
  });

  it("does not come by an answer to where the pointer was before it was pressed", async () => {
    w.editor.openTool("sculpt", "inflate");
    const hovered = holdRaycasts(1);
    hover([0, 0]);
    pointer("down", [4, 0]);
    await vi.waitFor(() => expect(w.scene.raycast).toHaveBeenCalledTimes(2));
    hovered[0]();
    await answered();
    expect(cursor()).toBeNull();
    pointer("up", [4, 0]);
  });
});

describe("the wheel", () => {
  beforeEach(() => {
    w.addCube("Box", 1);
  });

  it("with Ctrl changes the size of a brush, a tenth at a time, up to one and a half of the mesh", () => {
    w.editor.openTool("sculpt", "inflate");
    const size = () => tool.getSnapshot().size;
    expect(wheel(-100)).toBe(true);
    expect(size()).toBeCloseTo(0.275, 9);
    expect(wheel(100)).toBe(true);
    expect(size()).toBeCloseTo(0.2475, 9);
    for (let i = 0; i < 40; i++) {
      wheel(-100);
    }
    expect(size()).toBe(1.5);
    // One that was typed larger stays as it is, but can be made smaller.
    tool.setSize(2);
    wheel(-100);
    expect(size()).toBe(2);
    wheel(100);
    expect(size()).toBeCloseTo(1.8, 9);
  });

  it("is the camera's otherwise: without Ctrl, while the mask is painted, and with no brush on", () => {
    w.editor.openTool("sculpt", "inflate");
    expect(wheel(-100, false)).toBe(false);
    w.editor.openTool("sculpt", "mask");
    expect(wheel(-100)).toBe(false);
    w.editor.openTool("sculpt", null);
    expect(wheel(-100)).toBe(false);
    expect([tool.getSnapshot().size, tool.masking.getSnapshot().size]).toEqual([0.25, 0.25]);
  });
});

describe("with Alt", () => {
  let box: Item;
  let other: Item;
  beforeEach(() => {
    [box, other] = [w.addCube("Box", 1), w.addCube("Other", 1, [3, 0, 0])];
    w.editor.openTool("sculpt", "inflate");
  });
  const pinned = () => (tool.getSnapshot().pinned ? w.editor.selectedMesh : null);

  it("a click pins the brushes to the mesh that is clicked, and a second one frees them", async () => {
    const click = async (x: number, mesh: MeshHandle | null) => {
      expect(altClick(x, 0)).toBe(true);
      await vi.waitFor(() => expect(pinned()).toBe(mesh));
    };
    await click(3, other.mesh);
    expect(target()).toBe(other.mesh);
    await click(0, box.mesh);
    await click(0, null);
    // The mesh stays selected.
    expect(w.editor.selectedMesh).toBe(box.mesh);
  });

  it("a click beside all of them, or on a locked one, changes nothing", async () => {
    w.editor.document.setMeshLocked(other.mesh, true);
    altClick(3, 0);
    altClick(0, 3);
    await answered();
    expect([pinned(), w.editor.selectedMesh]).toEqual([null, null]);
  });

  it("a drag is the camera's, and paints nothing", async () => {
    pointer("down", [0, 0], { altKey: true });
    await answered();
    expect(isHeld()).toBe(false);
    pointer("move", [0.2, 0], { altKey: true });
    pointer("up", [0.2, 0], { altKey: true });
    await answered();
    expect(w.counts()).toEqual(allDone());
  });
});

describe("a stroke", () => {
  /** What the engine was asked to do to a mesh. */
  let ops: RepairOp[];
  beforeEach(() => {
    addBall("Ball", 1.5, [0, 0, 0]);
    ops = [];
    const real = w.store.repair.bind(w.store);
    vi.spyOn(w.store, "repair").mockImplementation(((mesh: MeshHandle, op: RepairOp | readonly RepairOp[]) => {
      ops.push(...[op].flat());
      return real(mesh, op as RepairOp);
    }) as never);
  });

  /** Until what was asked before is answered, while the stroke goes on. */
  const caughtUp = () => w.scene.raycast(EYE, [0, 0, 1]);
  const stroke = async () => {
    pointer("down", [0, 0]);
    await taken();
    pointer("move", [0.3, 0.1]);
    await caughtUp();
    pointer("up", [0.3, 0.1]);
    await w.settle();
  };

  it.each<[BrushId, string]>([
    ["inflate", "Inflate"],
    ["deflate", "Deflate"],
    ["smooth", "Smooth"],
    ["grab", "Grab"],
    ["flatten", "Flatten"],
    ["scrape", "Scrape"],
    ["fill", "Fill"],
    ["crease", "Crease"],
    ["pinch", "Pinch"],
    ["clay", "Clay"],
    ["clayStrips", "Strips"],
    ["twist", "Twist"],
  ])("with %s is in the history under its own name", async (id, name) => {
    w.editor.openTool("sculpt", id);
    await stroke();
    expect(w.counts()).toEqual(allDone(`Sculpt · ${name} (Vertex)`));
  });

  it("is in the history with what it did to the triangles as well", async () => {
    w.editor.openTool("sculpt", "inflate");
    tool.setMeshMode("split");
    await stroke();
    tool.setMeshMode("dyntopo");
    await stroke();
    expect(w.counts()).toEqual(allDone("Sculpt · Inflate (Split)", "Sculpt · Inflate (Dyntopo)"));
  });

  it.each([
    ["split", "dyntopo", "Split", true],
    ["vertex", "split", "Vertex", false],
  ] as const)("begun as %s goes on so when %s is chosen meanwhile", async (first, then, name, splits) => {
    w.editor.openTool("sculpt", "inflate");
    tool.setMeshMode(first);
    pointer("down", [0, 0]);
    await taken();
    tool.setMeshMode(then);
    pointer("move", [0.3, 0.1]);
    await caughtUp();
    pointer("up", [0.3, 0.1]);
    await w.settle();
    expect(ops.some(({ op }) => op === "splitStretched")).toBe(splits);
    expect(w.counts()).toEqual(allDone(`Sculpt · Inflate (${name})`));
  });

  it("does not begin on nothing, nor when the press is taken back before the engine has answered", async () => {
    w.editor.openTool("sculpt", "inflate");
    pointer("down", [4, 0]);
    await answered();
    expect(isHeld()).toBe(false);
    pointer("up", [4, 0]);

    const pressed = holdRaycasts(1);
    pointer("down", [0, 0]);
    await vi.waitFor(() => expect(pressed).toHaveLength(1));
    pointer("cancel", [0, 0]);
    pressed[0]();
    await answered();
    expect(w.counts()).toEqual(allDone());
    expect([ops, cursor()]).toEqual([[], null]);
  });

  it("of a grab pulls only once the pointer moves, whatever is still being asked about the hovering", async () => {
    w.editor.openTool("sculpt", "grab");
    const hovered = holdRaycasts(1);
    hover([0, 0]);
    pointer("down", [0, 0]);
    await taken();
    hovered[0]();
    await caughtUp();
    expect(ops.map(({ op }) => op)).toEqual(["captureStrokeState"]);
    // As far as the pointer moves at the depth of what it holds.
    const depth = EYE[2] - cursor()!.point[2];
    pointer("move", [0.3, 0]);
    await vi.waitFor(() => expect(ops).toHaveLength(2));
    expect(ops[1]).toMatchObject({
      ...{ op: "grab", strength: 1, method: "sphere", fromStroke: true, adaptiveReach: true },
      direction: [expect.closeTo((0.3 * depth) / (EYE[2] - 1), 6), expect.closeTo(0, 6), expect.closeTo(0, 6)],
    });
    pointer("up", [0.3, 0]);
    await w.settle();
    expect(w.counts()).toEqual(allDone("Sculpt · Grab (Vertex)"));
  });

  it("of the elastic grab goes by its stiffness, and by the mirrors", async () => {
    w.editor.openTool("sculpt", "grab");
    tool.setMethods({ grab: "kelvinlet" });
    tool.grab.setPoisson(0.35);
    tool.grab.setStrength(0.5);
    tool.setSymmetry({ x: true });
    await stroke();
    expect(ops.find(({ op }) => op === "grab")).toMatchObject({
      ...{ method: "kelvinlet", poisson: 0.35, strength: 0.5, fromStroke: true, adaptiveReach: true },
      ...{ falloff: "smooth", symmetry: { x: true, y: false, z: false } },
    });
  });
});

describe("the mask", () => {
  let small: Item;
  let large: Item;
  beforeEach(async () => {
    [small, large] = [addBall("Small", 0.5, [-2, 0, 0]), addBall("Large", 1.5, [1, 0, 0])];
    // What is painted while a mesh changes does not count, and a mesh that comes is a change.
    await w.settle();
  });
  const mask = () => w.editor.document.getSnapshot().sculptMask;

  it("is painted as large as it is on the mesh that is pressed, from the first dab on", async () => {
    w.editor.select(small.mesh);
    w.editor.openTool("sculpt", "mask");
    expect(target()).toBe(small.mesh);
    const asked = vi.spyOn(w.store, "verticesInSphere");
    pointer("down", [1, 0]);
    await taken();
    pointer("up", [1, 0]);
    await vi.waitFor(() => expect(mask()?.mesh).toBe(large.mesh));
    expect(asked.mock.calls.map(([mesh, , radius]) => [mesh, radius])).toEqual([[large.mesh, 1.5 / 4]]);
    // It is no change to the mesh: there is nothing to undo.
    expect(w.counts()).toEqual(allDone());
    // And it holds when the tool is closed.
    w.editor.closeTool();
    expect(mask()?.vertices.length).toBeGreaterThan(0);
  });

  it("goes on along the drag, on its own mesh, with the mirrors", async () => {
    tool.setSymmetry({ y: true });
    w.editor.openTool("sculpt", "mask");
    const asked = vi.spyOn(w.store, "verticesInSphere");
    pointer("down", [1, 0.5]);
    await taken();
    pointer("move", [1.2, 0.6]);
    await vi.waitFor(() => expect(asked).toHaveBeenCalledTimes(4));
    pointer("move", [-2, 0]);
    await vi.waitFor(() => expect(cursor()).toBeNull());
    pointer("up", [-2, 0]);
    await answered();
    // In the mesh's own coordinates, whose origin is its middle. The ray to z = 1 meets the ball before that.
    const places = asked.mock.calls.map(([mesh, [x, y]]) => [mesh === large.mesh, x, y]);
    const near = (x: number, y: number) => [true, expect.closeTo(x, 1), expect.closeTo(y, 1)];
    expect(places).toEqual([near(0, 0.5), near(0, -0.5), near(0.2, 0.6), near(0.2, -0.6)]);
  });

  it("is what it is by the time a remesh that had to wait begins", async () => {
    w.editor.select(large.mesh);
    w.editor.openTool("sculpt", null);
    let land!: () => void;
    w.editor.transactions.begin({ label: "Before" })?.commit(new Promise<void>((resolve) => (land = resolve)));
    const remesh = vi.spyOn(w.scene, "applyDyntopo").mockResolvedValue({} as never);
    const done = tool.commands.remeshRoi.execute();
    const vertices = Uint32Array.from([0, 1, 2]);
    const slots = w.scene.views(large.mesh).positions().length / 3;
    w.editor.document.setSculptMask({ mesh: large.mesh, vertices, slots });
    land();
    await done;
    expect(remesh.mock.calls.map(([mesh, , , , pinned]) => [mesh, pinned])).toEqual([[large.mesh, vertices]]);
  });
});
