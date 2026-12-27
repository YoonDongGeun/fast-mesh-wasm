// @vitest-environment jsdom
// The viewport goes away while something is dragged over it: a CT volume that
// was loading opens the Voxel editor by itself. Nobody will release the pointer
// there, so the drag ends as if the browser had taken the pointer away.
import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Item } from "../../src/editor-core/document/types";
import type { ToolId } from "../../src/editor-core/tool-catalog";
import { blobbySphere } from "../../src/io/demo";
import { ThreeViewportAdapter } from "../../src/viewport/ux/three-viewport-adapter";
import { allDone, createWorkerEditor, type WorkerEditor } from "../helpers/worker-editor";

let w: WorkerEditor;
let ball: Item;

beforeEach(async () => {
  w = await createWorkerEditor();
  ball = w.editor.document.addMesh(w.store, {
    ...blobbySphere([0, 0, 0], 1, 32, 20, 0.05),
    name: "Ball",
    center: [0, 0, 0],
    radius: 1,
    volumeId: null,
    preset: null,
  });
  w.editor.select(ball.mesh);
  await w.settle();
});

afterEach(() => w.dispose());

/** A viewport 400 by 300 on the ball, as the page mounts it. */
function mount() {
  const canvas = document.createElement("canvas");
  canvas.getBoundingClientRect = () => new DOMRect(0, 0, 400, 300);
  document.body.appendChild(canvas);
  const camera = new THREE.PerspectiveCamera(45, 400 / 300, 0.1, 100);
  camera.position.set(0, 0, 5);
  camera.updateMatrixWorld();
  const adapter = new ThreeViewportAdapter({ editor: w.editor });
  const detach = w.editor.scene.attach(adapter);
  const unbind = adapter.bindViewport({ canvas, getCamera: () => camera, orbit: { enabled: true } as never });
  return {
    pointer: (type: string, clientX: number, clientY: number, buttons: number) => {
      const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button: 0, buttons });
      Object.defineProperty(e, "pointerId", { value: 1 });
      Object.defineProperty(e, "pointerType", { value: "mouse" });
      Object.defineProperty(e, "isPrimary", { value: true });
      canvas.dispatchEvent(e);
    },
    close: () => {
      unbind();
      detach();
      canvas.remove();
    },
  };
}

const shape = () => Float32Array.from(w.scene.views(ball.mesh).positions());
const isFree = () =>
  w.editor.transactions.current === null &&
  w.editor.pointer.activeCapture === null &&
  !w.editor.scene.camera.navigationLocked;

describe("a viewport that goes away while something is dragged", () => {
  it("ends the stroke, which stays, and nothing is painted by a pointer that only moves", async () => {
    const before = shape();
    const first = mount();
    w.editor.openTool("sculpt", "inflate");
    first.pointer("pointerdown", 200, 150, 1);
    await vi.waitFor(() => expect(w.editor.pointer.activeCapture).not.toBeNull());
    first.pointer("pointermove", 210, 150, 1);
    first.close();
    expect(isFree()).toBe(true);
    await w.settle();
    expect(w.counts()).toEqual(allDone("Sculpt · Inflate (Vertex)"));
    const painted = shape();
    expect(painted).not.toEqual(before);

    const second = mount();
    for (let k = 0; k < 5; k++) {
      second.pointer("pointermove", 180 + 5 * k, 150, 0);
      await w.settle();
    }
    expect(shape()).toEqual(painted);
    expect(w.counts()).toEqual(allDone("Sculpt · Inflate (Vertex)"));
    second.close();
  });

  it.each<[ToolId, string]>([
    ["sculpt", "mask"],
    ["faceSelect", "brush"],
    ["faceSelect", "box"],
    ["deform", "kelvinletDrag"],
  ])("lets go of %s/%s, before the engine has answered as well as after", async (tool, subTool) => {
    for (const answered of [false, true]) {
      const view = mount();
      w.editor.openTool(tool, subTool as never);
      view.pointer("pointerdown", 200, 150, 1);
      if (answered) {
        await vi.waitFor(() => expect(w.editor.pointer.activeCapture).not.toBeNull());
      }
      view.pointer("pointermove", 210, 150, 1);
      view.close();
      expect(isFree()).toBe(true);
      await w.settle();
      expect(isFree()).toBe(true);
      w.editor.closeTool();
    }
  });
});
