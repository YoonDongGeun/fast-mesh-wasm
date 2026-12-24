// @vitest-environment jsdom
// The viewport drags of the deform tools, with the engine in a real Worker: a
// drag is one undo step and one History row. One that is cut short, or whose
// solve fails, leaves the mesh, the cage and the handles as they were before.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act } from "react";
import type { Item } from "../../src/editor-core/document/types";
import type { Wave6DeformState } from "../../src/editor-core/state/types";
import { DeformHandlesLayer } from "../../src/features/sculpt/ui/DeformHandlesLayer";
import { patchDeform } from "../../src/features/sculpt/ux/use-deform-state";
import { ball } from "../helpers/stroke-script";
import { openViewport, type PagePoint, type ViewportRig } from "../helpers/viewport-rig";
import { allDone, createWorkerEditor, type WorkerEditor } from "../helpers/worker-editor";

let w: WorkerEditor;
let v: ViewportRig;
let item: Item;

beforeEach(async () => {
  w = await createWorkerEditor();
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
  v = await openViewport(w, [item], <DeformHandlesLayer store={w.store} />);
});

afterEach(async () => {
  await v.close();
  w.dispose();
});

const deform = () => w.editor.toolState.getSnapshot().wave6.deform;
const arm = async (patch: Partial<Wave6DeformState>) => {
  await act(async () => patchDeform(w.editor.toolState, patch));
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
      const ffdLattice = await w.scene.deform!.buildFfdLattice(item.mesh, [3, 3, 3], "bernstein", 0);
      await arm({ algorithm: "ffd", activeTool: "ffdCage", ffdLattice });
    },
    at: () => v.at(1, 1, 1), // A corner of the cage, clear of the ball.
    handles: () => deform().ffdLattice,
  },
  {
    label: "ARAP Drag",
    solver: "applyArap",
    arm: () => arm({ algorithm: "arap", activeTool: "arapHandle", arapAnchors: [ball().positions.length / 3 - 1] }),
    at: () => v.at(0.1, 0.1, 1),
    handles: () => deform().arapHandles,
  },
  {
    label: "Kelvinlet Drag",
    solver: "applyKelvinlet",
    arm: () => arm({ algorithm: "kelvinlet", activeTool: "kelvinletDrag" }),
    at: () => v.at(0.1, 0.1, 1),
    handles: () => null,
  },
];

const by = ([x, y]: PagePoint, dx: number, dy = 0): PagePoint => [x + dx, y + dy];

for (const drag of DRAGS) {
  describe(`a ${drag.label} is an edit`, () => {
    it("is one step and one row, however often it moves", async () => {
      await drag.arm();
      const before = positions();
      const at = drag.at();
      await v.press(at);
      expect(w.editor.edits.current?.label).toBe(drag.label);
      for (const px of [5, 10, 15, 20]) {
        await v.move(by(at, px, -px));
      }
      expect(positions()).toEqual(before);
      await v.release(by(at, 20, -20));
      expect(w.editor.edits.current).toBeNull();
      await settle();
      expect(w.counts()).toEqual(allDone(drag.label));
      expect(w.editor.view.getSnapshot().historyStack.steps[0].detail).toBe("Ball");
      expect(positions()).not.toEqual(before);
      expect(deform().lastReport).toContain(`${drag.label}: moved`);
      w.editor.undo();
      await settle();
      expect(positions()).toEqual(before);
    });

    it("leaves everything as it was when it is cut short", async () => {
      const before = positions();
      const cuts = [() => v.lose(), () => arm({ activeTool: null }), () => arm({ activeTool: "arapPin" })];
      for (const cut of cuts) {
        await drag.arm();
        const handles = drag.handles();
        const at = drag.at();
        await v.press(at);
        await v.move(by(at, 30));
        expect(w.editor.edits.current).not.toBeNull();
        await cut();
        expect(w.editor.edits.current).toBeNull();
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
      await v.press(at);
      await v.move(by(at, 20));
      await v.release(by(at, 20));
      await settle();
      domain[drag.solver] = solve;
      expect(deform().lastReport).toBe(`${drag.label} failed: no room`);
      expect(w.counts()).toEqual(allDone());
      expect(positions()).toEqual(before);
      expect(drag.handles()).toEqual(handles);
    });

    it("leaves no row when it is pressed and released", async () => {
      await drag.arm();
      const at = drag.at();
      await v.press(at);
      await v.release(at);
      await settle();
      expect(w.counts()).toEqual(allDone());
      expect(w.editor.edits.current).toBeNull();
      expect(deform().arapHandles).toHaveLength(drag.label === "ARAP Drag" ? 1 : 0);
    });

    it("does not start while a command runs", async () => {
      await drag.arm();
      const handles = drag.handles();
      let finish!: () => void;
      const running = w.editor.runner.run({ label: "Long" }, () => new Promise<void>((resolve) => (finish = resolve)));
      const at = drag.at();
      await v.press(at);
      await v.move(by(at, 20));
      expect(drag.handles()).toEqual(handles);
      await v.release(by(at, 20));
      finish();
      await running;
      await settle();
      expect(w.counts()).toEqual(allDone());
    });

    it("waits for the edit that lands", async () => {
      await drag.arm();
      const before = positions();
      let land!: () => void;
      const former = w.editor.edits.begin({ label: "Before" });
      void former?.commit(new Promise<void>((resolve) => (land = resolve)));
      const at = drag.at();
      await v.press(at);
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
