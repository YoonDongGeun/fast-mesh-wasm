// @vitest-environment jsdom
// What the drain hole and the stamp show under the pointer: where they would
// go, in the size of their settings, and nothing where there is no surface.
import { act } from "react";
import * as THREE from "three";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DrainTool } from "../../src/features/mesh-edit/tools/drain-tool";
import { StampTool } from "../../src/features/mesh-edit/tools/stamp-tool";
import { SurfaceClickLayer } from "../../src/features/mesh-edit/ui/SurfaceClickLayer";
import { openViewport, type ViewportRig } from "../helpers/viewport-rig";
import { createWorkerEditor, type WorkerEditor } from "../helpers/worker-editor";

let w: WorkerEditor;
let viewport: ViewportRig;

beforeEach(async () => {
  w = await createWorkerEditor();
  const box = w.addCube("Box", 2);
  await w.settle();
  viewport = await openViewport(w, [box], <SurfaceClickLayer />);
});

afterEach(async () => {
  await viewport.close();
  w.dispose();
});

const ring = () => viewport.scene.getObjectByProperty("type", "LineLoop") ?? null;
const shown = () => {
  let at: THREE.Object3D | null = ring();
  while (at?.visible) {
    at = at.parent;
  }
  return ring() !== null && at === null;
};
/** Where the ring is, how large, and which way it faces. */
const stands = () => {
  const [at, turn, size] = [new THREE.Vector3(), new THREE.Quaternion(), new THREE.Vector3()];
  ring()!.updateWorldMatrix(true, false);
  ring()!.matrixWorld.decompose(at, turn, size);
  return { at, size: size.x, facing: new THREE.Vector3(0, 0, 1).applyQuaternion(turn) };
};
const near = (v: THREE.Vector3) => v.toArray().map((c) => Number(c.toFixed(3)) + 0);

it("shows the hole on the surface under the pointer, as large as it will be", async () => {
  const drain = w.editor.toolbox.get(DrainTool)!;
  act(() => {
    drain.set({ diameter: 1, depth: 3 });
    w.editor.openTool("drain", "drainHole");
  });
  expect(ring()).not.toBeNull();
  expect(shown()).toBe(false);

  await viewport.move(viewport.at(0.5, 0.25, 2));
  await vi.waitFor(() => expect(shown()).toBe(true));
  expect(near(stands().at)).toEqual([0.5, 0.25, 2]);
  expect(near(stands().facing)).toEqual([0, 0, 1]);
  expect(stands().size).toBeCloseTo(0.5, 6);
  const bore = new THREE.Box3().setFromObject(ring()!.parent!.children.find((o) => o.type === "Mesh")!);
  expect([bore.min.z, bore.max.z]).toEqual([expect.closeTo(-1, 6), expect.closeTo(2, 6)]);

  act(() => drain.set({ diameter: 2 }));
  expect(stands().size).toBeCloseTo(1, 6);

  await viewport.move(viewport.at(3.9, 0, 0));
  await vi.waitFor(() => expect(shown()).toBe(false));
  act(() => w.editor.toolbox.back());
  expect(ring()).toBeNull();
});

it("shows the stamp as it will stand, and a text by its letters", async () => {
  const stamp = w.editor.toolbox.get(StampTool)!;
  act(() => {
    stamp.set({ uniformScale: 0.5 });
    w.editor.openTool("stamp", "placeStamp");
  });
  await viewport.move(viewport.at(0.5, 0.25, 2));
  await vi.waitFor(() => expect(shown()).toBe(true));
  expect(stands().size).toBeCloseTo(1, 6);
  const lines = () => {
    let count = 0;
    viewport.scene.traverse((o) => (count += o.type === "LineSegments" ? 1 : 0));
    return count;
  };
  const without = lines();

  act(() => stamp.set({ stampSource: "text" }));
  await vi.waitFor(() => expect(lines()).toBe(without + 1));
  const small = stands().size;
  act(() => stamp.set({ uniformScale: 1 }));
  expect(stands().size).toBeCloseTo(small * 2, 6);
  // A text that cannot be built has no letters to show.
  act(() => stamp.setText({ text: "" }));
  await vi.waitFor(() => expect(lines()).toBe(without));
});
