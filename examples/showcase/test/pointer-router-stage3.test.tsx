// @vitest-environment jsdom
// Stage 3 verification tests:
// - 3D handle drags (`useSectionDrag`) capture via `PointerRouter` (`layer: "handle"`)
//   and lock/unlock `orbit.enabled` exclusively through `NavigationLock`
// - `useFaceSelectionTools` box marquee drag locks navigation on capture, updates marquee,
//   and cleanly releases on pointerup or multi-touch interruption
// - `useHoverRay` passively observes moves via `PointerRouter` without blocking camera
import type { MeshHandle, RayHit, Scene } from "fast-mesh-wasm";
import { createSceneStore } from "fast-mesh-wasm/store";
import { act } from "react";
import { createRoot } from "react-dom/client";
import * as THREE from "three";
import type { TrackballControls } from "three/addons/controls/TrackballControls.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Editor } from "../src/editor-core";
import { EditorProvider } from "../src/editor-core/react";
import { getFaceSelectionMarquee } from "../src/features/select/ux/face-selection-marquee";
import { useFaceSelectionTools } from "../src/features/select/ux/use-face-selection-tools";
import { useSectionDrag } from "../src/features/inspect/ux/use-section-drag";
import { ThreeViewportAdapter } from "../src/viewport/ux/three-viewport-adapter";
import { useHoverRay } from "../src/viewport/ux/use-hover-ray";
import { ViewportRuntimeProvider } from "../src/viewport/ux/viewport-runtime";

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

function createMockScene(onRaycast?: () => RayHit | null): Scene {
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
    raycast: () => onRaycast?.() ?? null,
    views: () => ({
      positions: () => positions,
      indices: () => indices,
    }),
  } as unknown as Scene;
}

function makeRig(onRaycast?: () => RayHit | null) {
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

  it("useFaceSelectionTools captures box marquee via PointerRouter and cancels cleanly on multi-touch", async () => {
    const { store, editor, canvas, camera, gl, fakeOrbit, adapter } = makeRig();

    const m1 = store.addMesh(new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), new Uint32Array([0, 1, 2]));
    editor.document.listMesh(m1, { name: "BoxTarget", triangles: 1, center: [0, 0, 0], radius: 1 });
    store.select(m1);
    editor.toolState.updateWave6((prev) => ({ ...prev, select: { ...prev.select, activeTool: "box" } }));

    function Harness() {
      useFaceSelectionTools(store, camera, gl, "box");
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

    canvas.dispatchEvent(
      pointerEvent("pointerdown", { clientX: 50, clientY: 50, pointerId: 10, pointerType: "touch", isPrimary: true }),
    );
    expect(fakeOrbit.enabled).toBe(false);
    expect(getFaceSelectionMarquee()?.kind).toBe("box");

    canvas.dispatchEvent(
      pointerEvent("pointermove", { clientX: 150, clientY: 120, pointerId: 10, pointerType: "touch", isPrimary: true }),
    );
    const mq = getFaceSelectionMarquee();
    expect(mq?.kind).toBe("box");
    if (mq?.kind === "box") {
      expect(mq.x1).toBe(150);
      expect(mq.y1).toBe(120);
    }

    // 2nd finger lands -> cancels capture via onCaptureLost, clears marquee, restores orbit
    canvas.dispatchEvent(
      pointerEvent("pointerdown", { clientX: 220, clientY: 120, pointerId: 11, pointerType: "touch", isPrimary: false }),
    );
    expect(getFaceSelectionMarquee()).toBeNull();
    expect(fakeOrbit.enabled).toBe(true);
  });

  it("useHoverRay passively updates runtime.hover on move and clears on pointerleave", async () => {
    const m1 = 1 as unknown as MeshHandle;
    const { scene, editor, canvas, adapter } = makeRig(() => ({
      mesh: m1,
      triangle: 0,
      distance: 5,
      point: [0, 0, 0],
      barycentric: [0.8, 0.1, 0.1],
    }));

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

    canvas.dispatchEvent(pointerEvent("pointermove", { clientX: 200, clientY: 150, buttons: 0 }));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(adapter.runtime.hover).toEqual({ mesh: m1, slot: 0, x: 200, y: 150 });

    canvas.dispatchEvent(pointerEvent("pointerleave", { clientX: 200, clientY: 150 }));
    expect(adapter.runtime.hover).toBeNull();
  });
});
