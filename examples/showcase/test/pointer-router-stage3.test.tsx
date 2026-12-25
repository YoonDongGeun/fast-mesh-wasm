// @vitest-environment jsdom
// Stage 3 verification tests:
// - 3D handle drags (`useSectionDrag`) capture via `PointerRouter` (`layer: "handle"`)
//   and lock/unlock `orbit.enabled` exclusively through `NavigationLock`
// - the drag of a tool (the box of `FaceSelectTool`) locks navigation on capture and
//   releases it when a second finger lands
// - `useHoverRay` passively observes moves via `PointerRouter` without blocking camera
import type { MeshHandle, RaycastOptions, RayHit, Scene } from "fast-mesh-wasm";
import { createSceneStore } from "fast-mesh-wasm/store";
import { act } from "react";
import { createRoot } from "react-dom/client";
import * as THREE from "three";
import type { TrackballControls } from "three/addons/controls/TrackballControls.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Editor } from "../src/editor-core";
import { EditorProvider } from "../src/editor-core/react";
import { FaceSelectTool } from "../src/features/select/tools/face-select-tool";
import { useSectionDrag } from "../src/features/inspect/ux/use-section-drag";
import { HOVER_PERIOD_MS } from "../src/viewport/ux/surface-raycast";
import { ThreeViewportAdapter } from "../src/viewport/ux/three-viewport-adapter";
import { useHoverRay } from "../src/viewport/ux/use-hover-ray";
import { ViewportRuntimeProvider } from "../src/viewport/ux/viewport-runtime";
import { addTools } from "./helpers/tools";

const mockThreeState = {
  camera: new THREE.PerspectiveCamera(45, 400 / 300, 0.1, 100),
  gl: { domElement: document.createElement("canvas") } as unknown as THREE.WebGLRenderer,
};

vi.mock("@react-three/fiber", () => ({
  useThree: (selector?: (s: typeof mockThreeState) => unknown) =>
    typeof selector === "function" ? selector(mockThreeState) : mockThreeState,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const cleanups: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const fn of cleanups.splice(0).reverse()) {
    await fn();
  }
});

function makeCanvas(width = 400, height = 300): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.getBoundingClientRect = () =>
    ({
      left: 0,
      top: 0,
      right: width,
      bottom: height,
      width,
      height,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;
  document.body.appendChild(canvas);
  cleanups.push(() => canvas.remove());
  return canvas;
}

function pointerEvent(
  type: string,
  initDict: Partial<{
    clientX: number;
    clientY: number;
    button: number;
    buttons: number;
    pointerId: number;
    pointerType: string;
    isPrimary: boolean;
  }> = {},
): Event {
  const ev = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: initDict.clientX ?? 0,
    clientY: initDict.clientY ?? 0,
    button: initDict.button ?? 0,
    buttons: initDict.buttons ?? 0,
  });
  Object.defineProperty(ev, "pointerId", { value: initDict.pointerId ?? 1 });
  Object.defineProperty(ev, "pointerType", { value: initDict.pointerType ?? "mouse" });
  Object.defineProperty(ev, "isPrimary", { value: initDict.isPrimary ?? true });
  return ev;
}

function createMockScene(onRaycast?: (meshes: readonly MeshHandle[]) => RayHit | null): Scene {
  let nextId = 0;
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const indices = new Uint32Array([0, 1, 2]);
  return {
    addMesh: () => ({ __mesh: ++nextId }) as unknown as MeshHandle,
    removeMesh: () => {},
    onChanges: () => () => {},
    onPermanent: () => () => {},
    canUndo: () => false,
    canRedo: () => false,
    setSection: vi.fn(),
    raycast: (_origin: unknown, _direction: unknown, options: RaycastOptions) => onRaycast?.(options.meshes!) ?? null,
    views: () => ({
      positions: () => positions,
      indices: () => indices,
    }),
  } as unknown as Scene;
}

function makeRig(onRaycast?: (meshes: readonly MeshHandle[]) => RayHit | null) {
  const scene = createMockScene(onRaycast);
  const store = createSceneStore(scene);
  const editor = new Editor({ store  });
  const canvas = makeCanvas();
  const camera = new THREE.PerspectiveCamera(45, 400 / 300, 0.1, 100);
  camera.position.set(0, 0, 5);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const gl = { domElement: canvas } as unknown as THREE.WebGLRenderer;
  mockThreeState.camera = camera;
  mockThreeState.gl = gl;
  const fakeOrbit = { enabled: true } as unknown as TrackballControls;
  const adapter = new ThreeViewportAdapter({ editor });
  const detach = editor.scene.attach(adapter);
  const unbind = adapter.bindViewport({ canvas, getCamera: () => camera, orbit: fakeOrbit });
  cleanups.push(() => {
    unbind();
    detach();
    editor.dispose();
  });
  return { scene, store, editor, canvas, camera, gl, fakeOrbit, adapter };
}

describe("Stage 3 PointerRouter integration (handles, drags, and hover)", () => {
  it("useSectionDrag captures handle hits via PointerRouter, locks orbit through NavigationLock, and moves the plane", async () => {
    const { editor, canvas, camera, gl, fakeOrbit, adapter } = makeRig();

    editor.document.setInspectSection({
      handle: 1 as unknown as never,
      plane: { origin: [0, 0, 0], normal: [1, 0, 0] },
    });

    const group = new THREE.Group();
    const handle = new THREE.Mesh(new THREE.SphereGeometry(0.5, 16, 16), new THREE.MeshBasicMaterial());
    group.add(handle);
    group.updateMatrixWorld(true);
    cleanups.push(() => {
      handle.geometry.dispose();
      (handle.material as THREE.Material).dispose();
    });

    function Harness() {
      useSectionDrag(camera, gl, { group, handle });
      return null;
    }

    const host = document.createElement("div");
    const root = createRoot(host);
    cleanups.push(() => act(() => root.unmount()));
    await act(async () => {
      root.render(
        <EditorProvider editor={editor}>
          <ViewportRuntimeProvider runtime={adapter.runtime}>
            <Harness />
          </ViewportRuntimeProvider>
        </EditorProvider>,
      );
    });

    // Miss corner -> passes through, orbit stays enabled
    canvas.dispatchEvent(pointerEvent("pointerdown", { clientX: 5, clientY: 5, pointerId: 1 }));
    expect(fakeOrbit.enabled).toBe(true);
    expect(editor.scene.camera.navigationLocked).toBe(false);
    canvas.dispatchEvent(pointerEvent("pointerup", { clientX: 5, clientY: 5, pointerId: 1 }));

    // Center hit on handle -> captures, locks orbit via NavigationLock, drags along +X
    canvas.dispatchEvent(pointerEvent("pointerdown", { clientX: 200, clientY: 150, pointerId: 2 }));
    expect(fakeOrbit.enabled).toBe(false);
    expect(editor.scene.camera.navigationLocked).toBe(true);
    expect(canvas.style.cursor).toBe("grabbing");

    const planeAt = () => editor.document.getSnapshot().inspectSection!.plane.origin[0];
    canvas.dispatchEvent(pointerEvent("pointermove", { clientX: 260, clientY: 150, pointerId: 2 }));
    const moved = planeAt();
    expect(moved).toBeGreaterThan(0.1);
    // The engine does not cut again for every move; a release leaves the plane where the pointer is.
    canvas.dispatchEvent(pointerEvent("pointermove", { clientX: 320, clientY: 150, pointerId: 2 }));

    canvas.dispatchEvent(pointerEvent("pointerup", { clientX: 320, clientY: 150, pointerId: 2 }));
    expect(planeAt()).toBeCloseTo(2 * moved, 6);
    expect(fakeOrbit.enabled).toBe(true);
    expect(editor.scene.camera.navigationLocked).toBe(false);
    expect(canvas.style.cursor).toBe("");
  });

  it("a tool that is dragged holds the camera still, and lets go of it when a second finger lands", () => {
    const { store, editor, canvas, fakeOrbit } = makeRig();
    const pressed = vi.fn<(finger: PointerEvent) => void>();
    Object.assign(fakeOrbit, { _onPointerDown: pressed });
    addTools(editor, FaceSelectTool);
    const { marquee } = editor.toolbox.get(FaceSelectTool)!;
    const m1 = store.addMesh(new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), new Uint32Array([0, 1, 2]));
    editor.document.listMesh(m1, { name: "BoxTarget", triangles: 1, center: [0, 0, 0], radius: 1 });
    store.select(m1);
    editor.openTool("faceSelect", "box");

    const finger = { pointerId: 10, pointerType: "touch" };
    canvas.dispatchEvent(pointerEvent("pointerdown", { ...finger, clientX: 50, clientY: 50 }));
    expect(fakeOrbit.enabled).toBe(false);
    canvas.dispatchEvent(pointerEvent("pointermove", { ...finger, clientX: 150, clientY: 120 }));
    expect(marquee.get()).toEqual({ kind: "box", points: [[50, 50], [150, 50], [150, 120], [50, 120]] });
    expect(pressed).not.toHaveBeenCalled();

    canvas.dispatchEvent(
      pointerEvent("pointerdown", { clientX: 220, clientY: 120, pointerId: 11, pointerType: "touch", isPrimary: false }),
    );
    expect(marquee.get()).toBeNull();
    expect(fakeOrbit.enabled).toBe(true);
    // The camera now has the first finger, where it is: the two pinch.
    expect(pressed.mock.calls.map(([e]) => [e.pointerId, e.clientX, e.clientY])).toEqual([[10, 150, 120]]);
  });

  it("useHoverRay passively updates runtime.hover on move and clears on pointerleave", async () => {
    const { scene, store, editor, canvas, adapter } = makeRig(([mesh]) =>
      mesh === undefined
        ? null
        : { mesh, triangle: 0, distance: 5, point: [0, 0, 0], barycentric: [0.8, 0.1, 0.1] },
    );
    const m1 = store.addMesh(new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), new Uint32Array([0, 1, 2]));

    function Harness() {
      useHoverRay(scene);
      return null;
    }

    const host = document.createElement("div");
    const root = createRoot(host);
    cleanups.push(() => act(() => root.unmount()));
    await act(async () => {
      root.render(
        <EditorProvider editor={editor}>
          <ViewportRuntimeProvider runtime={adapter.runtime}>
            <Harness />
          </ViewportRuntimeProvider>
        </EditorProvider>,
      );
    });

    const move = async () => {
      canvas.dispatchEvent(pointerEvent("pointermove", { clientX: 200, clientY: 150, buttons: 0 }));
      await act(async () => {
        await new Promise((r) => setTimeout(r, 2 * HOVER_PERIOD_MS));
      });
    };
    await move();
    expect(adapter.runtime.hover).toEqual({ mesh: m1, slot: 0, x: 200, y: 150, isTap: false });

    canvas.dispatchEvent(pointerEvent("pointerleave", { clientX: 200, clientY: 150 }));
    expect(adapter.runtime.hover).toBeNull();

    // Nothing that is hidden is under the pointer.
    store.setDisplay(m1, { visible: false });
    await move();
    expect(adapter.runtime.hover).toBeNull();
  });
});
