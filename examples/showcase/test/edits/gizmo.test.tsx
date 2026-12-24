// @vitest-environment jsdom
// The gizmo on the selected mesh, with the engine in a real Worker: each drag is
// one undo step and one History row named after what it did; one that cannot
// start leaves everything where it is; one drawn while an edit lands waits for it.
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
  const scene = new THREE.Scene();
  bound = bindMesh(w.scene, item.mesh);
  scene.add(bound.object);
  const three = { camera, scene, gl: { domElement: canvas } };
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

describe("a gizmo drag is an edit", () => {
  it("is one step and one row, however often it moves, and can be undone", async () => {
    const h = hand("X");
    h.press();
    await h.move(0.2);
    await h.move(0.3);
    await h.move(0.4);
    expect(w.editor.edits.current?.label).toBe("Move");
    h.release();
    expect(w.editor.edits.current).toBeNull();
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
    w.editor.commands.scene.rename.execute("First", item.mesh);
    await w.settle();
    const h = hand("X");
    h.press();
    await h.move(0.2);
    w.editor.undo();
    w.editor.commands.scene.remove.execute([item.mesh]);
    await h.move(0.4);
    h.release();
    await w.settle();
    expect(w.counts().rows).toEqual([expect.stringContaining("Rename"), "Move"]);
    expect(w.counts()).toMatchObject({ undo: 2, redo: 0 });
    expect(placementX(w.store, item.mesh)).toBeGreaterThan(0.5);
  });

  it("waits for the edit that lands, and keeps where it was dragged", async () => {
    let land!: () => void;
    const before = w.editor.edits.begin({ label: "Before" });
    void before?.commit(new Promise<void>((resolve) => (land = resolve)));

    // One held until the former has landed, one that is over by then.
    for (const heldOn of [true, false]) {
      const from = placementX(w.store, item.mesh);
      const h = hand("X");
      h.press();
      await h.move(0.3);
      expect(w.editor.edits.current?.ready).not.toBeNull();
      expect(placementX(w.store, item.mesh)).toBe(from);
      expect(objectX()).toBeGreaterThan(from + 0.3); // The mesh follows the hand all the same.
      if (heldOn) {
        land();
        await w.editor.edits.current?.ready;
        await h.move(0.4);
        h.release();
        await w.settle();
        const next = w.editor.edits.begin({ label: "Next" });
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

  it("keeps a move and drops a scale when the gizmo goes away", async () => {
    const h = hand("X");
    h.press();
    await h.move(0.4);
    await show({ mode: "scale" });
    expect(w.editor.edits.current).toBeNull();
    await w.settle();
    expect(w.counts()).toEqual(allDone("Move"));

    const s = hand("X");
    s.press();
    await s.move(0.4);
    expect(w.editor.edits.current?.label).toBe("Scale");
    await show({ bound: null });
    expect(w.editor.edits.current).toBeNull();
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
    expect(w.editor.edits.current).toBeNull();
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
