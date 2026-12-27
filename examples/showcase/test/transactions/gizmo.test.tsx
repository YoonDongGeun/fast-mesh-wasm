// @vitest-environment jsdom
// The gizmo on the selected mesh, with the engine in a real Worker: each drag is
// one undo step and one History row named after what it did; one that cannot
// start leaves everything where it is; one drawn while a transaction lands waits for it.
import { context } from "@react-three/fiber";
import { SceneProvider } from "fast-mesh-wasm/react";
import { bindMesh, type BoundMesh } from "fast-mesh-wasm/three";
import { act } from "react";
import { createRoot } from "react-dom/client";
import * as THREE from "three";
import type { TrackballControls } from "three/addons/controls/TrackballControls.js";
import type { TransformControls } from "three/addons/controls/TransformControls.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Item } from "../../src/editor-core/document/types";
import { EditorProvider } from "../../src/editor-core/react";
import type { GizmoMode } from "../../src/editor-core/state/types";
import { useGizmoDrag } from "../../src/viewport/ux/use-gizmo";
import { ViewportRuntime, ViewportRuntimeProvider } from "../../src/viewport/ux/viewport-runtime";
import { allDone, createWorkerEditor, placementX, type WorkerEditor } from "../helpers/worker-editor";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let w: WorkerEditor;
let item: Item;
let bound: BoundMesh;
let world: THREE.Scene;
let runtime: ViewportRuntime;
let show: (props: { mode?: GizmoMode; bound?: BoundMesh | null }) => Promise<void>;
let unmount: () => Promise<void>;

function Gizmo(props: { mode: GizmoMode; bound: BoundMesh | null }) {
  useGizmoDrag({ orbit: ORBIT, ...props });
  return null;
}
const ORBIT = { enabled: true } as TrackballControls;

beforeEach(async () => {
  w = await createWorkerEditor();
  item = w.addCube("Cube");
  w.store.select(item.mesh);
  await w.settle();

  const canvas = document.createElement("canvas");
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
  camera.position.set(0, 0, 10);
  camera.updateMatrixWorld();
  world = new THREE.Scene();
  bound = bindMesh(w.scene, item.mesh);
  world.add(bound.object);
  const three = { camera, scene: world, gl: { domElement: canvas } };
  const useThreeStore = ((selector: (s: typeof three) => unknown = (s) => s) => selector(three)) as never;

  runtime = new ViewportRuntime();
  const root = createRoot(document.createElement("div"));
  let props: { mode: GizmoMode; bound: BoundMesh | null } = { mode: "translate", bound };
  show = async (next) => {
    props = { ...props, ...next };
    await act(async () => {
      root.render(
        <context.Provider value={useThreeStore}>
          <SceneProvider store={w.store}>
            <EditorProvider editor={w.editor}>
              <ViewportRuntimeProvider runtime={runtime}>
                <Gizmo {...props} />
              </ViewportRuntimeProvider>
            </EditorProvider>
          </SceneProvider>
        </context.Provider>,
      );
    });
  };
  unmount = async () => act(async () => root.unmount());
  await show({});
});

afterEach(async () => {
  await unmount();
  bound.dispose();
  w.dispose();
});

/** The gizmo as a hand has it: the handle, then the pointer in clip space. */
function hand(axis: TransformControls["axis"]) {
  const gizmo = runtime.gizmo as TransformControls;
  const look = () => gizmo.getHelper().updateMatrixWorld(true);
  const at = (x: number, y: number, button: number) => ({ x, y, button }) as unknown as PointerEvent;
  return {
    press: (x = 0.1, y = 0.1) => {
      look();
      gizmo.axis = axis;
      look();
      gizmo.pointerDown(at(x, y, 0));
    },
    move: async (x: number, y = 0.1) => {
      look();
      gizmo.pointerMove(at(x, y, -1));
      // Its poses go out with the next frame.
      await new Promise((resolve) => setTimeout(resolve, 20));
    },
    release: () => gizmo.pointerUp(at(0, 0, 0)),
  };
}

const objectX = () => bound.object.matrix.elements[12];
const width = () => {
  const xs = w.scene.views(item.mesh).positions().filter((_, i) => i % 3 === 0);
  return Math.max(...xs) - Math.min(...xs);
};

describe("a gizmo drag is a transaction", () => {
  it("is one step and one row, however often it moves, and can be undone", async () => {
    const h = hand("X");
    h.press();
    await h.move(0.2);
    await h.move(0.3);
    await h.move(0.4);
    expect(w.editor.transactions.current?.label).toBe("Move");
    h.release();
    expect(w.editor.transactions.current).toBeNull();
    await w.settle();
    expect(w.counts()).toEqual(allDone("Move"));
    expect(w.editor.view.getSnapshot().historyStack.steps[0].detail).toBe("Cube");
    const x = placementX(w.store, item.mesh);
    expect(x).toBeGreaterThan(0.5);
    expect(objectX()).toBeCloseTo(x, 5);

    w.editor.undo();
    await w.settle();
    expect(placementX(w.store, item.mesh)).toBe(0);
    expect(w.counts()).toMatchObject({ undo: 0, redo: 1, cursor: 0 });
  });

  it("does not start on a locked mesh, and says why", async () => {
    w.editor.document.setMeshLocked(item.mesh, true);
    for (const mode of ["translate", "scale"] as const) {
      w.editor.view.clearToast();
      await show({ mode });
      const h = hand("X");
      h.press();
      await h.move(0.4);
      expect(w.editor.transactions.current).toBeNull();
      h.release();
      await w.settle();
      expect([placementX(w.store, item.mesh), objectX(), width()], mode).toEqual([0, 0, 2]);
      expect(bound.object.scale.x).toBe(1);
      expect(w.editor.view.getSnapshot().toast?.message, mode).toContain('"Cube" is locked');
    }
    expect(w.counts()).toEqual(allDone());
  });

  it("is named after the gizmo's mode", async () => {
    for (const [mode, axis] of [["rotate", "E"], ["scale", "X"], ["translate", "Y"]] as const) {
      await show({ mode });
      const h = hand(axis);
      h.press();
      await h.move(0.3, 0.2);
      h.release();
      await w.settle();
    }
    expect(w.counts()).toEqual(allDone("Rotate", "Scale", "Move"));
    expect(width()).toBeGreaterThan(2.5);
  });

  it("leaves nothing behind when it is pressed and released", async () => {
    for (const mode of ["translate", "rotate", "scale"] as const) {
      await show({ mode });
      const h = hand("X");
      h.press();
      h.release();
      await w.settle();
    }
    expect(w.counts()).toEqual(allDone());
  });

  it("does not start while a command runs", async () => {
    let finish!: () => void;
    const running = w.editor.runner.run({ label: "Long" }, () => new Promise<void>((resolve) => (finish = resolve)));
    for (const mode of ["translate", "scale"] as const) {
      await show({ mode });
      const h = hand("X");
      h.press();
      await h.move(0.4);
      expect(objectX()).toBe(0);
      h.release();
      expect(bound.object.scale.x).toBe(1);
      expect(bound.object.position.x).toBe(0);
    }
    finish();
    await running;
    await w.settle();
    expect(w.counts()).toEqual(allDone());
    expect(placementX(w.store, item.mesh)).toBe(0);
    expect(width()).toBe(2);
  });

  it("goes on when undo or a command is asked for meanwhile", async () => {
    w.editor.commands.rename.execute("First", item.mesh);
    await w.settle();
    const h = hand("X");
    h.press();
    await h.move(0.2);
    w.editor.undo();
    w.editor.commands.remove.execute([item.mesh]);
    await h.move(0.4);
    h.release();
    await w.settle();
    expect(w.counts().rows).toEqual([expect.stringContaining("Rename"), "Move"]);
    expect(w.counts()).toMatchObject({ undo: 2, redo: 0 });
    expect(placementX(w.store, item.mesh)).toBeGreaterThan(0.5);
  });

  it("waits for the transaction that lands, and keeps where it was dragged", async () => {
    let land!: () => void;
    const before = w.editor.transactions.begin({ label: "Before" });
    void before?.commit(new Promise<void>((resolve) => (land = resolve)));

    // One held until the former has landed, one that is over by then.
    for (const heldOn of [true, false]) {
      const from = placementX(w.store, item.mesh);
      const h = hand("X");
      h.press();
      await h.move(0.3);
      expect(w.editor.transactions.current?.ready).not.toBeNull();
      expect(placementX(w.store, item.mesh)).toBe(from);
      expect(objectX()).toBeGreaterThan(from + 0.3); // The mesh follows the hand all the same.
      if (heldOn) {
        land();
        await w.editor.transactions.current?.ready;
        await h.move(0.4);
        h.release();
        await w.settle();
        const next = w.editor.transactions.begin({ label: "Next" });
        void next?.commit(new Promise<void>((resolve) => (land = resolve)));
      } else {
        h.release();
        land();
        await w.settle();
      }
      expect(placementX(w.store, item.mesh)).toBeGreaterThan(from + 0.3);
      expect(objectX()).toBeCloseTo(placementX(w.store, item.mesh), 5);
    }
    expect(w.counts()).toEqual(allDone("Move", "Move"));
  });

  /** Something that lands until the function it returns is called. */
  const landing = () => {
    let land!: () => void;
    void w.editor.transactions.begin({ label: "Before" })?.commit(new Promise<void>((resolve) => (land = resolve)));
    return land;
  };
  /** Where the middle of the cube is, as the scene has it and as it is drawn. */
  const middle = () => {
    const at = (m: ArrayLike<number>) => {
      const xs = w.scene.views(item.mesh).positions();
      const mean = [0, 1, 2].map((k) => xs.filter((_, i) => i % 3 === k).reduce((a, b) => a + b, 0) / (xs.length / 3));
      return [0, 1, 2].map((k) => m[k] * mean[0] + m[4 + k] * mean[1] + m[8 + k] * mean[2] + m[12 + k]);
    };
    return { scene: at(w.scene.matrix4(item.mesh)), drawn: at(bound.object.matrix.elements) };
  };
  const drag = async (axis: TransformControls["axis"], x: number, y: number) => {
    const h = hand(axis);
    h.press();
    await h.move(x, y);
    h.release();
  };
  const expectAt = (at: number[], [x, y, z]: readonly number[]) => {
    expect(at[0]).toBeCloseTo(x, 4);
    expect(at[1]).toBeCloseTo(y, 4);
    expect(at[2]).toBeCloseTo(z, 4);
  };

  it("adds up the drags made while a transaction lands, and shows them meanwhile", async () => {
    const land = landing();
    await drag("X", 0.4, 0.1);
    const [x] = middle().drawn;
    expect(x).toBeGreaterThan(0.5);
    await drag("Y", 0.1, 0.4);
    const { drawn } = middle();
    expect(drawn[0]).toBeCloseTo(x, 5);
    expect(drawn[1]).toBeGreaterThan(0.5);
    await show({ mode: "rotate" });
    await drag("E", 0.4, 0.5);
    expectAt(middle().scene, [0, 0, 0]);
    land();
    await w.settle();
    expect(w.counts()).toEqual(allDone("Move", "Move", "Rotate"));
    expectAt(middle().scene, drawn);
    expectAt(middle().drawn, drawn);
    expect(w.scene.placement(item.mesh).rotation[0]).toBeLessThan(0.99);
    w.editor.undo();
    w.editor.undo();
    await w.settle();
    expectAt(middle().scene, [x, 0, 0]);
  });

  it("goes on from where what came before it leaves the mesh", async () => {
    // A cube 4 to the right, turned a quarter about the middle of the world, or moved.
    item = w.addCube("Aside", 1, [4, 0, 0]);
    await w.settle();
    world.remove(bound.object);
    bound.dispose();
    bound = bindMesh(w.scene, item.mesh);
    world.add(bound.object);
    await show({ bound });
    w.store.clearHistory();
    const turned = { rotation: [0, -1, 0, 1, 0, 0, 0, 0, 1], translation: [0, 0, 0] } as const;
    let land = landing();
    w.editor.runner.runSync({ label: "Turn" }, () => w.store.setPlacement(item.mesh, turned));
    await drag("X", 0.4, 0.1);
    const by = middle().drawn[0] - 4;
    expect(by).toBeGreaterThan(0.5);
    land();
    await w.settle();
    expect(w.counts()).toEqual(allDone("Turn", "Move"));
    expectAt(middle().scene, [by, 4, 0]);
    expect(w.scene.placement(item.mesh).rotation[1]).toBeCloseTo(-1, 6);

    // The other way round: turned by the hand about its own middle, after a move.
    await show({ mode: "rotate" });
    land = landing();
    w.editor.runner.runSync({ label: "Move" }, () =>
      w.store.setPlacement(item.mesh, { ...turned, translation: [0, 0, 7] }),
    );
    const h = hand("E");
    h.press();
    await h.move(0.4, 0.5);
    land();
    await w.editor.transactions.current?.ready;
    await h.move(0.5, 0.3); // Held on past that.
    h.release();
    await w.settle();
    expect(w.counts()).toEqual(allDone("Turn", "Move", "Move", "Rotate"));
    expectAt(middle().scene, [0, 4, 7]);
    expectAt(middle().drawn, [0, 4, 7]);
    expect(w.scene.placement(item.mesh).rotation[1]).toBeGreaterThan(-0.99);
  });

  it("leaves nothing behind when the mesh goes with what came before it", async () => {
    const land = landing();
    w.editor.commands.remove.execute([item.mesh]);
    await drag("X", 0.4, 0.1);
    land();
    await w.settle();
    expect(w.counts()).toEqual(allDone("Remove Mesh"));
  });

  it("keeps a move and drops a scale when the gizmo goes away", async () => {
    const h = hand("X");
    h.press();
    await h.move(0.4);
    await show({ mode: "scale" });
    expect(w.editor.transactions.current).toBeNull();
    await w.settle();
    expect(w.counts()).toEqual(allDone("Move"));

    const s = hand("X");
    s.press();
    await s.move(0.4);
    expect(w.editor.transactions.current?.label).toBe("Scale");
    await show({ bound: null });
    expect(w.editor.transactions.current).toBeNull();
    await w.settle();
    expect(w.counts()).toEqual(allDone("Move"));
    expect(width()).toBe(2);
    expect(bound.object.scale.x).toBe(1);
  });

  it("lets go when the mesh leaves the scene", async () => {
    const h = hand("X");
    h.press();
    await h.move(0.3);
    w.store.removeMesh(item.mesh);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(w.editor.transactions.current).toBeNull();
    h.release();
    await w.settle();
    expect(w.counts()).toEqual(allDone());
  });

  it("says what went wrong when a scale fails, and takes it back", async () => {
    await show({ mode: "scale" });
    const h = hand("X");
    h.press();
    await h.move(0.3);
    const edit = w.store.edit;
    w.store.edit = () => Promise.reject(new Error("no room"));
    h.release();
    await w.settle();
    w.store.edit = edit;
    expect(w.editor.view.getSnapshot().toast).toMatchObject({ kind: "warn", message: "Scale failed: no room" });
    expect(w.counts()).toEqual(allDone());
    expect(width()).toBe(2);
  });
});
