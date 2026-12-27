// @vitest-environment jsdom
// The viewport drags of the deform tools, with the engine in a real Worker: a
// drag is one undo step and one History row. One that is cut short, or whose
// solve fails, leaves the mesh, the cage and the handles as they were before.
import { act } from "react";
import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Item } from "../../src/editor-core/document/types";
import type { SubToolOf } from "../../src/editor-core/tool-catalog";
import { DeformTool } from "../../src/features/sculpt/tools/deform-tool";
import { DeformHandlesLayer } from "../../src/features/sculpt/ui/DeformHandlesLayer";
import { ball } from "../helpers/stroke-script";
import { openViewport, type PagePoint, type ViewportRig } from "../helpers/viewport-rig";
import { allDone, createWorkerEditor, type WorkerEditor } from "../helpers/worker-editor";

let w: WorkerEditor;
let v: ViewportRig;
let item: Item;
let tool: DeformTool;

beforeEach(async () => {
  w = await createWorkerEditor();
  tool = w.editor.toolbox.get(DeformTool)!;
  item = w.editor.document.addMesh(w.store, {
    name: "Ball",
    ...ball(),
    center: [0, 0, 0],
    radius: 1,
    volumeId: null,
    preset: null,
  });
  w.store.select(item.mesh);
  await w.settle();
  v = await openViewport(w, [item], <DeformHandlesLayer />);
});

afterEach(async () => {
  await v.close();
  w.dispose();
});

const rig = () => tool.rigOf(item.mesh);
const report = () => tool.getSnapshot().report;
/** Turns a sub-tool on, or the one that is on off. */
const turn = async (to: SubToolOf<"deform"> | null) => {
  await act(async () => w.editor.openTool("deform", to));
  await v.frame();
};
const positions = () => Float32Array.from(w.scene.views(item.mesh).positions());
const settle = () => act(async () => w.settle());

interface Drag {
  readonly label: string;
  /** The solver it asks, on `scene.deform`. */
  readonly solver: "applyFfd" | "applyArap" | "applyKelvinlet";
  arm(): Promise<void>;
  /** Where to press. */
  at(): PagePoint;
  /** What the drag moves besides the mesh. */
  handles(): unknown;
}

const DRAGS: Drag[] = [
  {
    label: "FFD Drag",
    solver: "applyFfd",
    arm: async () => {
      await act(async () => void (await tool.commands.buildLattice.execute()));
      await turn("ffdCage");
    },
    at: () => v.at(1, 1, 1), // A corner of the cage, clear of the ball.
    handles: () => rig().lattice,
  },
  {
    label: "ARAP Drag",
    solver: "applyArap",
    arm: async () => {
      const held = ball().positions.length / 3 - 1;
      if (!rig().anchors.includes(held)) {
        tool.toggleAnchor(item.mesh, held);
      }
      await turn("arapHandle");
    },
    at: () => v.at(0.1, 0.1, 1),
    handles: () => rig().handles,
  },
  {
    label: "Kelvinlet Drag",
    solver: "applyKelvinlet",
    arm: () => turn("kelvinletDrag"),
    at: () => v.at(0.1, 0.1, 1),
    handles: () => null,
  },
];

/** Presses, and waits until the drag has the pointer: where the surface is, the engine has to say. */
const grab = async (at: PagePoint) => {
  await v.press(at);
  await act(() => vi.waitFor(() => expect(w.editor.transactions.current).not.toBeNull(), { interval: 2 }));
};
/** Until the engine has answered what it was asked before. */
const answered = () => act(async () => void (await w.scene.raycast([0, 0, 10], [0, 0, -1])));

const by = ([x, y]: PagePoint, dx: number, dy = 0): PagePoint => [x + dx, y + dy];

for (const drag of DRAGS) {
  describe(`a ${drag.label} is a transaction`, () => {
    it("does not start on a locked mesh, and says why", async () => {
      await drag.arm();
      act(() => w.editor.document.setMeshLocked(item.mesh, true));
      const [before, handles, at] = [positions(), drag.handles(), drag.at()];
      await v.press(at);
      await answered();
      await v.move(by(at, 20));
      await v.release(by(at, 20));
      await settle();
      expect(positions()).toEqual(before);
      expect(drag.handles()).toEqual(handles);
      expect(w.counts()).toEqual(allDone());
      expect(w.editor.view.getSnapshot().toast?.message).toContain('"Ball" is locked');
    });

    it("is one step and one row, however often it moves", async () => {
      await drag.arm();
      const before = positions();
      const at = drag.at();
      await grab(at);
      expect(w.editor.transactions.current?.label).toBe(drag.label);
      for (const px of [5, 10, 15, 20]) {
        await v.move(by(at, px, -px));
      }
      expect(positions()).toEqual(before);
      await v.release(by(at, 20, -20));
      expect(w.editor.transactions.current).toBeNull();
      await settle();
      expect(w.counts()).toEqual(allDone(drag.label));
      expect(w.editor.view.getSnapshot().historyStack.steps[0].detail).toBe("Ball");
      expect(positions()).not.toEqual(before);
      expect(report()).toMatchObject({ label: drag.label, text: expect.stringMatching(/^moved /), error: false });
      w.editor.undo();
      await settle();
      expect(positions()).toEqual(before);
    });

    it("leaves everything as it was when it is cut short", async () => {
      const before = positions();
      const cuts = [() => v.lose(), () => turn(null), () => turn("arapPin")];
      for (const cut of cuts) {
        await drag.arm();
        const handles = drag.handles();
        const at = drag.at();
        await grab(at);
        await v.move(by(at, 30));
        expect(w.editor.transactions.current).not.toBeNull();
        await cut();
        expect(w.editor.transactions.current).toBeNull();
        await v.release(by(at, 30));
        await settle();
        expect(drag.handles()).toEqual(handles);
        expect(positions()).toEqual(before);
      }
      expect(w.counts()).toEqual(allDone());
    });

    it("leaves everything as it was when the solve fails", async () => {
      await drag.arm();
      const [before, handles] = [positions(), drag.handles()];
      const domain = w.scene.deform as unknown as Record<string, unknown>;
      const solve = domain[drag.solver];
      domain[drag.solver] = () => Promise.reject(new Error("no room"));
      const at = drag.at();
      await grab(at);
      await v.move(by(at, 20));
      await v.release(by(at, 20));
      await settle();
      domain[drag.solver] = solve;
      expect(report()).toEqual({ label: drag.label, text: "no room", error: true, mesh: item.mesh });
      expect(w.counts()).toEqual(allDone());
      expect(positions()).toEqual(before);
      expect(drag.handles()).toEqual(handles);
    });

    it("leaves no row when it is pressed and released", async () => {
      await drag.arm();
      const at = drag.at();
      await grab(at);
      await v.release(at);
      await settle();
      expect(w.counts()).toEqual(allDone());
      expect(w.editor.transactions.current).toBeNull();
      expect(rig().handles).toHaveLength(drag.label === "ARAP Drag" ? 1 : 0);
    });

    it("does not start while a command runs", async () => {
      await drag.arm();
      const handles = drag.handles();
      let finish!: () => void;
      const running = w.editor.runner.run({ label: "Long" }, () => new Promise<void>((resolve) => (finish = resolve)));
      const at = drag.at();
      await v.press(at);
      await answered();
      await v.move(by(at, 20));
      expect(drag.handles()).toEqual(handles);
      await v.release(by(at, 20));
      finish();
      await running;
      await settle();
      expect(w.counts()).toEqual(allDone());
    });

    it("waits for the transaction that lands", async () => {
      await drag.arm();
      const before = positions();
      let land!: () => void;
      const former = w.editor.transactions.begin({ label: "Before" });
      void former?.commit(new Promise<void>((resolve) => (land = resolve)));
      const at = drag.at();
      await grab(at);
      await v.move(by(at, 20));
      await v.release(by(at, 20));
      await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 30)));
      expect(positions()).toEqual(before);
      land();
      await settle();
      expect(positions()).not.toEqual(before);
      expect(w.counts()).toEqual(allDone(drag.label));
    });
  });
}

describe("what is drawn of it", () => {
  /** What the colour of a ball says. */
  const COLORS = {
    cage: 0x38bdf8,
    moved: 0xf59e0b,
    held: 0x34d399,
    anchor: 0x3b82f6,
    target: 0x10b981,
    pull: 0xec4899,
  };
  const balls = () => {
    const all: { is: string | undefined; at: THREE.Vector3; radius: number }[] = [];
    v.scene.traverseVisible((o) => {
      if (o instanceof THREE.InstancedMesh) {
        for (let k = 0; k < o.count; k++) {
          const [stance, color] = [new THREE.Matrix4(), new THREE.Color()];
          o.getMatrixAt(k, stance);
          o.getColorAt(k, color);
          const is = Object.entries(COLORS).find(([, hex]) => hex === color.getHex())?.[0];
          const at = new THREE.Vector3().setFromMatrixPosition(stance).applyMatrix4(o.matrixWorld);
          all.push({ is, at, radius: stance.getMaxScaleOnAxis() });
        }
      }
    });
    return all;
  };
  const show = (is: string) => balls().filter((b) => b.is === is);
  const lines = () => {
    let points = 0;
    v.scene.traverseVisible((o) => {
      points += o instanceof THREE.LineSegments ? o.geometry.getAttribute("position").count : 0;
    });
    return points / 2;
  };

  it("is the cage, with the ball that is dragged going along and the mesh staying", async () => {
    await DRAGS[0].arm();
    expect([show("cage").length, lines()]).toEqual([27, 54]);
    const at = v.at(1, 1, 1);
    await v.move(at);
    await v.frame();
    expect(show("held")).toHaveLength(1);
    await grab(at);
    await v.move(v.at(1.5, 1, 1));
    await v.frame();
    expect(show("held")[0].at.x).toBeCloseTo(1.5, 4);
    expect(show("held")[0].radius).toBeCloseTo(1.25 * show("cage")[0].radius, 5);
    await v.release(v.at(1.5, 1, 1));
    await settle();
    await v.frame();
    // The pointer is still over it.
    expect(show("held")[0].at.x).toBeCloseTo(1.5, 4);
    await v.move(v.at(3, 2));
    await v.frame();
    expect(show("held")).toEqual([]);
    expect(show("moved")[0].at.x).toBeCloseTo(1.5, 4);
  });

  it("is made again when something has changed, not on every frame", async () => {
    await DRAGS[1].arm();
    await settle();
    await v.frame();
    expect(show("anchor")).toHaveLength(1);
    const read = vi.spyOn(w.scene, "views");
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50))); // The engine has frames too.
    await v.frame();
    expect(read).not.toHaveBeenCalled();
  });

  it("goes where its mesh goes, and is gone with the tool, the mesh or its being shown", async () => {
    await DRAGS[0].arm();
    const transaction = w.editor.transactions.begin({ label: "Move" })!;
    w.store.setPlacement(item.mesh, { ...w.store.scene.placement(item.mesh), translation: [3, 0, 0] });
    void transaction.commit();
    await settle();
    await v.frame();
    await v.frame();
    expect(Math.max(...show("cage").map(({ at }) => at.x))).toBeCloseTo(4, 4);
    act(() => w.store.setDisplay(item.mesh, { visible: false }));
    await v.frame();
    expect(balls()).toEqual([]);
    act(() => w.store.setDisplay(item.mesh, { visible: true }));
    await v.frame();
    expect(balls()).toHaveLength(27);
    await act(async () => w.editor.closeTool());
    await v.frame();
    expect(balls()).toEqual([]);
  });

  it("is what is held and pulled, on the vertices as they are now", async () => {
    await DRAGS[1].arm();
    expect(show("anchor")).toHaveLength(1);
    const at = DRAGS[1].at();
    await grab(at);
    await v.move(by(at, 40));
    await v.frame();
    const [from] = show("moved").map((b) => b.at);
    const [to] = show("target").map((b) => b.at);
    expect(to.x - from.x).toBeGreaterThan(0.5);
    expect(lines()).toBe(1);
    await v.release(by(at, 40));
    await settle();
    await v.frame();
    // The vertex has gone there.
    expect(show("moved")[0].at.distanceTo(show("target")[0].at)).toBeLessThan(0.05);
  });

  it("is the pull of a Kelvinlet while it is held", async () => {
    await turn("kelvinletDrag");
    expect(balls()).toEqual([]);
    const at = DRAGS[2].at();
    await grab(at);
    await v.move(by(at, 40));
    await v.frame();
    expect([show("pull").length, show("held").length, lines()]).toEqual([1, 1, 1]);
    await v.lose();
    await v.frame();
    expect(balls()).toEqual([]);
  });
});
