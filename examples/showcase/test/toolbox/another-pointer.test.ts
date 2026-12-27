// While a pointer holds something, another one does nothing to it: the palm
// beside a pen, or a mouse that is moved meanwhile. (A second finger beside the
// first is another matter: those two pinch.) The engine is in a real Worker.
import type { MeshHandle, RepairOp, Vec3 } from "fast-mesh-wasm";
import type { PointerPhase, PointerSample } from "fast-mesh-wasm/editor";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DeformTool } from "../../src/features/sculpt/tools/deform-tool";
import { SculptTool } from "../../src/features/sculpt/tools/sculpt-tool";
import { blobbySphere } from "../../src/io/demo";
import { drag, lookFromFront } from "../helpers/pointer";
import { allDone, createWorkerEditor, type WorkerEditor } from "../helpers/worker-editor";

const PALM = { pointerType: "touch", pointerId: 9 };
const MOUSE = { pointerType: "mouse", pointerId: 1 };

let w: WorkerEditor;
beforeEach(async () => {
  w = await createWorkerEditor();
  lookFromFront(w.editor);
});
afterEach(() => {
  vi.restoreAllMocks();
  w.dispose();
});

const pen = (phase: PointerPhase, at: Vec3, more?: Partial<PointerSample>) =>
  drag(w.editor, phase, at, { pointerType: "pen", pointerId: 7, ...more });
/** What the others do there. */
const meddle = (at: Vec3) => {
  for (const phase of ["down", "move", "up"] as const) {
    drag(w.editor, phase, at, PALM);
  }
  drag(w.editor, "leave", at, { ...PALM, buttons: 0 });
  drag(w.editor, "move", at, { ...MOUSE, buttons: 0 });
};
const taken = () => vi.waitFor(() => expect(w.editor.pointer.activeCapture?.pointerId).toBe(7));

describe("a cube's", () => {
  const RIGHT_ABOVE = 6;
  const FRONT = [2, 3];
  let mesh: MeshHandle;
  beforeEach(async () => {
    ({ mesh } = w.addCube("Box"));
    w.editor.select(mesh);
    await w.settle();
  });

  it.each<[string, Vec3]>([
    ["beside the cage", [2.5, -2.5, 0]],
    ["on another ball of it", [-1, -1, 1]],
  ])("cage goes with the pen that holds a ball, whatever is %s", async (_, there) => {
    const tool = w.editor.toolbox.get(DeformTool)!;
    await tool.commands.buildLattice.execute();
    w.editor.openTool("deform", "ffdCage");
    pen("down", [1, 1, 1]);
    pen("move", [1.2, 1.1, 1]);
    meddle(there);
    expect(w.editor.transactions.current).toMatchObject({ label: "FFD Drag" });
    pen("move", [1.5, 1.3, 1]);
    pen("up", [1.5, 1.3, 1]);
    expect(w.editor.transactions.current).toBeNull();
    await w.settle();
    expect(w.counts()).toEqual(allDone("FFD Drag"));
    const at = w.scene.views(mesh).positions().subarray(3 * RIGHT_ABOVE, 3 * RIGHT_ABOVE + 3);
    expect([...at]).toEqual([1.5, 1.3, 1].map((c) => expect.closeTo(c, 5)));
  });

  it.each([
    ["box", FRONT, [[-1.2, -1.2], [0, 0], [1.2, 1.2]]],
    ["lasso", FRONT, [[-1.2, -1.2], [1.2, -1.2], [1.2, 1.2], [-1.2, 1.2]]],
    ["brush", FRONT, [[0.7, -0.7], [0.6, -0.6], [-0.7, 0.7]]],
  ] as const)("faces are selected by the %s of the pen alone", async (way, faces, [first, ...others]) => {
    w.editor.openTool("faceSelect", way);
    pen("down", [...first, 1]);
    for (const [x, y] of others) {
      meddle([2.5, -2.5, 1]);
      pen("move", [x, y, 1]);
    }
    const [x, y] = others[others.length - 1];
    pen("up", [x, y, 1]);
    const { items } = w.editor.document.getSnapshot();
    const selected = () => [...(w.editor.document.getSnapshot().selectedFaces[items[0].id] ?? [])];
    await vi.waitFor(() => expect(selected().length).toBeGreaterThan(0));
    await w.settle();
    expect(selected()).toEqual(faces);
  });
});

describe("a ball's", () => {
  let tool: SculptTool;
  beforeEach(async () => {
    tool = w.editor.toolbox.get(SculptTool)!;
    w.editor.document.addMesh(w.store, {
      ...blobbySphere([0, 0, 0], 1.5, 64, 40, 0.02),
      ...{ name: "Ball", center: [0, 0, 0], radius: 1.5, volumeId: null, preset: null },
    });
    await w.settle();
  });

  const LEFT: Vec3 = [-0.6, 0, 1.4];
  const RIGHT: Vec3 = [0.6, 0, 1.4];

  it("surface is raised where the pen holds still, and there alone", async () => {
    const dabs: number[] = [];
    const real = w.store.repair.bind(w.store);
    vi.spyOn(w.store, "repair").mockImplementation(((of: MeshHandle, op: RepairOp | readonly RepairOp[]) => {
      dabs.push(...([op].flat() as { center?: Vec3 }[]).map((o) => o.center![0]));
      return real(of, op as RepairOp);
    }) as never);
    const more = () => {
      const before = dabs.length;
      return vi.waitFor(() => expect(dabs.length).toBeGreaterThan(before + 2));
    };
    tool.setSize(0.1);
    w.editor.openTool("sculpt", "inflate");
    pen("down", LEFT);
    await taken();
    drag(w.editor, "down", RIGHT, PALM);
    drag(w.editor, "move", RIGHT, PALM);
    await more();
    drag(w.editor, "up", RIGHT, PALM);
    drag(w.editor, "move", RIGHT, { ...MOUSE, buttons: 0 });
    await more();
    pen("up", LEFT);
    await w.settle();
    expect(dabs.filter((x) => x > -0.3)).toEqual([]);
    expect(w.counts()).toEqual(allDone("Sculpt · Inflate (Vertex)"));
  });

  it("mask is painted along the pen's way, and there alone", async () => {
    const places: number[] = [];
    const real = w.store.verticesInSphere.bind(w.store);
    vi.spyOn(w.store, "verticesInSphere").mockImplementation((of, center, radius) => {
      places.push(center[0]);
      return real(of, center, radius);
    });
    tool.masking.setSize(0.1);
    w.editor.openTool("sculpt", "mask");
    pen("down", LEFT);
    await taken();
    meddle(RIGHT);
    await w.scene.raycast([0, 0, 10], [0, 0, 1]);
    pen("move", [-0.4, 0, 1.4]);
    await vi.waitFor(() => expect(places).toHaveLength(2));
    pen("up", [-0.4, 0, 1.4]);
    await w.settle();
    expect(places).toEqual([expect.closeTo(-0.6, 1), expect.closeTo(-0.4, 1)]);
  });
});
