// A viewport over a `WorkerEditor` without a renderer: the layers under test in
// an R3F root, the canvas wired to the editor's pointer router as in the app,
// and a hand to press, move and release on it.
import { act, advance, createRoot, extend } from "@react-three/fiber";
import { SceneProvider } from "fast-mesh-wasm/react";
import { bindMesh } from "fast-mesh-wasm/three";
import type { ReactNode } from "react";
import * as THREE from "three";
import type { TrackballControls } from "three/addons/controls/TrackballControls.js";
import type { Item } from "../../src/editor-core/document/types";
import { EditorProvider } from "../../src/editor-core/react";
import { ThreeViewportAdapter } from "../../src/viewport/ux/three-viewport-adapter";
import { ViewportRuntimeProvider } from "../../src/viewport/ux/viewport-runtime";
import type { WorkerEditor } from "./worker-editor";

extend(THREE as never);

const WIDTH = 400;
const HEIGHT = 300;

export type PagePoint = readonly [x: number, y: number];

export interface ViewportRig {
  /** What the layers have put there. */
  readonly scene: THREE.Scene;
  /** Where a world point is on the page, by a camera at (0, 0, 10) that looks at the origin. */
  at(x: number, y: number, z?: number): PagePoint;
  press(at: PagePoint): Promise<void>;
  move(at: PagePoint): Promise<void>;
  release(at: PagePoint): Promise<void>;
  /** The browser takes the pointer away. */
  lose(): Promise<void>;
  /** Draws a frame: what moved is where the next press finds it. */
  frame(): Promise<void>;
  close(): Promise<void>;
}

export async function openViewport(w: WorkerEditor, items: readonly Item[], layers: ReactNode): Promise<ViewportRig> {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const canvas = document.createElement("canvas");
  canvas.getBoundingClientRect = () => new DOMRect(0, 0, WIDTH, HEIGHT);
  document.body.appendChild(canvas);
  const camera = new THREE.PerspectiveCamera(45, WIDTH / HEIGHT, 0.1, 100);
  camera.position.set(0, 0, 10);
  camera.updateMatrixWorld();

  const adapter = new ThreeViewportAdapter({ editor: w.editor });
  const detach = w.editor.scene.attach(adapter);
  const orbit = { enabled: true } as TrackballControls;
  const unbind = adapter.bindViewport({ canvas, getCamera: () => camera, orbit });
  const bound = items.map((i) => bindMesh(w.scene, i.mesh));
  adapter.runtime.camera = camera;
  adapter.runtime.canvas = canvas;
  adapter.runtime.bindings = new Map(items.map((i, k) => [i.mesh, bound[k]]));

  const root = createRoot(canvas);
  const nothing = () => {};
  await root.configure({
    gl: {
      render: (s: THREE.Scene) => s.updateMatrixWorld(),
      setPixelRatio: nothing,
      setSize: nothing,
      setAnimationLoop: nothing,
      dispose: nothing,
      forceContextLoss: nothing,
      domElement: canvas,
      shadowMap: {},
      renderLists: { dispose: nothing },
      xr: { addEventListener: nothing, removeEventListener: nothing, setAnimationLoop: nothing },
    } as never,
    camera,
    frameloop: "never",
    dpr: 1,
    size: { width: WIDTH, height: HEIGHT, top: 0, left: 0 },
  });
  const store = await act(async () =>
    root.render(
      <SceneProvider store={w.store}>
        <EditorProvider editor={w.editor}>
          <ViewportRuntimeProvider runtime={adapter.runtime}>
            {bound.map((b, k) => (
              <primitive key={items[k].id} object={b.object} />
            ))}
            {layers}
          </ViewportRuntimeProvider>
        </EditorProvider>
      </SceneProvider>,
    ),
  );
  let time = 0;
  const frame = () =>
    act(async () => {
      time += 16;
      advance(time);
    });
  await frame();
  await frame();

  let held = 0;
  const event = (type: string, [clientX, clientY]: PagePoint) =>
    act(async () => {
      const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button: 0, buttons: held });
      Object.defineProperty(e, "pointerId", { value: 1 });
      Object.defineProperty(e, "pointerType", { value: "mouse" });
      Object.defineProperty(e, "isPrimary", { value: true });
      canvas.dispatchEvent(e);
    });
  return {
    scene: store.getState().scene,
    at: (x, y, z = 0) => {
      const p = new THREE.Vector3(x, y, z).project(camera);
      return [((p.x + 1) / 2) * WIDTH, ((1 - p.y) / 2) * HEIGHT];
    },
    press: (at) => {
      held = 1;
      return event("pointerdown", at);
    },
    move: (at) => event("pointermove", at),
    release: (at) => {
      held = 0;
      return event("pointerup", at);
    },
    lose: () => {
      held = 0;
      return event("pointercancel", [0, 0]);
    },
    frame,
    close: async () => {
      await act(async () => root.unmount());
      for (const b of bound) {
        b.dispose();
      }
      unbind();
      detach();
      canvas.remove();
    },
  };
}
