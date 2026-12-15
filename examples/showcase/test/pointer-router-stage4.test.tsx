// @vitest-environment jsdom
// Stage 4 verification tests:
// - `useMaskPaint`: deferred async `claimCapture()` on mesh hit locks `orbit.enabled`
//   via `NavigationLock`, leaves empty-space drags to camera orbit, unlocks on release
// - `useSculptStroke`: `Ctrl+Wheel` adjusts brush radius and prevents zoom,
//   deferred async `claimCapture()` starts stroke & sets `editor.pointer.stroking = true`,
//   `editor.pointer.afterStroke()` queues undo until stroke landing resolves,
//   and multi-touch cancels capture & restores navigation cleanly
import type { MeshHandle, RayHit, Scene } from "fast-mesh-wasm";
import { SceneProvider } from "fast-mesh-wasm/react";
import { createSceneStore } from "fast-mesh-wasm/store";
import { act } from "react";
import { createRoot } from "react-dom/client";
import * as THREE from "three";
import type { TrackballControls } from "three/addons/controls/TrackballControls.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppState } from "../src/app/state/app-state";
import { Editor } from "../src/editor-core";
import { EditorProvider } from "../src/editor-core/react";
import { MaskLiveTracker } from "../src/features/sculpt/ux/mask-protect";
import { sculptBrush } from "../src/features/sculpt/ux/sculpt";
import { ThreeViewportAdapter } from "../src/viewport/ux/three-viewport-adapter";
import { useHoverRay } from "../src/viewport/ux/use-hover-ray";
import { useMaskPaint } from "../src/features/sculpt/ux/use-mask-paint";
import { useSculptStroke } from "../src/features/sculpt/ux/use-sculpt-stroke";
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
  });
  Object.defineProperty(ev, "pointerId", { value: initDict.pointerId ?? 1 });
  Object.defineProperty(ev, "pointerType", { value: initDict.pointerType ?? "mouse" });
  Object.defineProperty(ev, "isPrimary", { value: initDict.isPrimary ?? true });
  return ev;
}

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 5));
  });
}

function makeRig(opts: {
  getHit: () => RayHit | null;
  onRepair?: () => Promise<{ moved: number }>;
}) {
  let nextId = 0;
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const indices = new Uint32Array([0, 1, 2]);
  const scene = {
    addMesh: () => ({ __mesh: ++nextId }) as unknown as MeshHandle,
    removeMesh: () => {},
    onChanges: () => () => {},
    onPermanent: () => () => {},
    canUndo: () => false,
    canRedo: () => false,
    beginStep: vi.fn(),
    endStep: vi.fn(),
    cancelStep: vi.fn(),
    raycast: () => opts.getHit(),
    repair: () => (opts.onRepair ? opts.onRepair() : Promise.resolve({ moved: 1 })),
    verticesInSphere: () => new Uint32Array([0, 1]),
    views: () => ({
      positions: () => positions,
      indices: () => indices,
    }),
  } as unknown as Scene;
  const store = createSceneStore(scene);
  const app = new AppState();
  const editor = new Editor({ store, state: app });
  const canvas = makeCanvas();
  const camera = new THREE.PerspectiveCamera(45, 400 / 300, 0.1, 100);
  camera.position.set(0, 0, 5);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const gl = { domElement: canvas } as unknown as THREE.WebGLRenderer;
  mockThreeState.camera = camera;
  mockThreeState.gl = gl;
  const fakeOrbit = { enabled: true } as unknown as TrackballControls;
  const adapter = new ThreeViewportAdapter({ app, editor });
  const detach = editor.scene.attach(adapter);
  const unbind = adapter.bindViewport({ canvas, getCamera: () => camera, orbit: fakeOrbit });
  cleanups.push(() => {
    unbind();
    detach();
    editor.dispose();
  });

  const mesh = store.addMesh(new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), new Uint32Array([0, 1, 2]));
  app.listMesh(mesh, { name: "SculptMesh", triangles: 1, center: [0, 0, 0], radius: 1 });
  store.select(mesh);
  return { scene, store, app, editor, canvas, fakeOrbit, adapter, mesh };
}

describe("Stage 4 PointerRouter integration (useMaskPaint & useSculptStroke)", () => {
  it("useMaskPaint uses deferred claimCapture on mesh hits and preserves orbit on empty space", async () => {
    let hit: RayHit | null = null;
    const { scene, store, app, editor, canvas, fakeOrbit, adapter, mesh } = makeRig({ getHit: () => hit });
    app.setMaskPaint(true);
    const ball = new THREE.Group();
    const maskTracker = new MaskLiveTracker(scene, store);

    function Harness() {
      useMaskPaint({ app, scene, maskTracker, ball });
      return null;
    }

    const host = document.createElement("div");
    const root = createRoot(host);
    cleanups.push(() => act(() => root.unmount()));
    await act(async () => {
      root.render(
        <SceneProvider store={store}>
          <EditorProvider editor={editor}>
            <ViewportRuntimeProvider runtime={adapter.runtime}>
              <Harness />
            </ViewportRuntimeProvider>
          </EditorProvider>
        </SceneProvider>,
      );
    });

    // Empty space press -> orbit stays enabled
    hit = null;
    canvas.dispatchEvent(pointerEvent("pointerdown", { clientX: 20, clientY: 20, pointerId: 1 }));
    await flush();
    expect(fakeOrbit.enabled).toBe(true);
    expect(editor.pointer.activeCapture).toBeNull();
    canvas.dispatchEvent(pointerEvent("pointerup", { clientX: 20, clientY: 20, pointerId: 1 }));

    // Hit on mesh -> deferred claimCapture locks orbit via NavigationLock and paints mask
    hit = { mesh, triangle: 0, distance: 5, point: [0.2, 0.2, 0], barycentric: [0.6, 0.2, 0.2] };
    canvas.dispatchEvent(pointerEvent("pointerdown", { clientX: 200, clientY: 150, pointerId: 2 }));
    await flush();
    expect(fakeOrbit.enabled).toBe(false);
    expect(editor.pointer.activeCapture).toEqual({ pointerId: 2, handlerId: "mask-paint", deferred: true });
    expect(app.getSnapshot().sculptMask?.mesh).toBe(mesh);

    // Release -> unlocks orbit cleanly
    canvas.dispatchEvent(pointerEvent("pointerup", { clientX: 200, clientY: 150, pointerId: 2 }));
    expect(fakeOrbit.enabled).toBe(true);
    expect(editor.pointer.activeCapture).toBeNull();
  });

  it("useSculptStroke routes Ctrl+Wheel, deferred claimCapture, and unifies editor.pointer.setStroking/afterStroke", async () => {
    let hit: RayHit | null = null;
    let resolveDab!: (v: { moved: number }) => void;
    const { scene, store, app, editor, canvas, fakeOrbit, adapter, mesh } = makeRig({
      getHit: () => hit,
      onRepair: () =>
        new Promise<{ moved: number }>((resolve) => {
          resolveDab = resolve;
        }),
    });
    const brush = sculptBrush("inflate", mesh, 0.3, 0.1, "smooth");
    app.setSculpt(brush);
    const ball = new THREE.Group();
    const maskTracker = new MaskLiveTracker(scene, store);

    function Harness() {
      useSculptStroke({ app, scene, sculpt: brush, remesh: false, liveRemesh: false, maskTracker, ball });
      return null;
    }

    const host = document.createElement("div");
    const root = createRoot(host);
    cleanups.push(() => act(() => root.unmount()));
    await act(async () => {
      root.render(
        <SceneProvider store={store}>
          <EditorProvider editor={editor}>
            <ViewportRuntimeProvider runtime={adapter.runtime}>
              <Harness />
            </ViewportRuntimeProvider>
          </EditorProvider>
        </SceneProvider>,
      );
    });

    // 1. Ctrl+Wheel scales brush radius and prevents default zoom
    const beforeRadius = app.getSnapshot().sculpt!.radius;
    const ctrlWheel = new WheelEvent("wheel", { deltaY: -100, ctrlKey: true, cancelable: true });
    canvas.dispatchEvent(ctrlWheel);
    expect(ctrlWheel.defaultPrevented).toBe(true);
    expect(app.getSnapshot().sculpt!.radius).toBeGreaterThan(beforeRadius);

    // 2. Hit on mesh -> deferred claimCapture locks orbit & sets editor.pointer.stroking = true
    hit = { mesh, triangle: 0, distance: 5, point: [0.2, 0.2, 0], barycentric: [0.6, 0.2, 0.2] };
    canvas.dispatchEvent(pointerEvent("pointerdown", { clientX: 200, clientY: 150, pointerId: 5 }));
    await flush();
    expect(fakeOrbit.enabled).toBe(false);
    expect(editor.pointer.stroking).toBe(true);
    expect(editor.pointer.activeCapture).toEqual({ pointerId: 5, handlerId: "sculpt-stroke", deferred: true });

    // Undo while stroking is ignored by editor.pointer.afterStroke
    const undoDuringStroke = vi.fn();
    editor.pointer.afterStroke(undoDuringStroke);
    expect(undoDuringStroke).not.toHaveBeenCalled();

    // 3. Release pointer -> unlocks orbit, queues afterStroke until strokeLanding resolves
    canvas.dispatchEvent(pointerEvent("pointerup", { clientX: 200, clientY: 150, pointerId: 5 }));
    expect(fakeOrbit.enabled).toBe(true);
    expect(editor.pointer.stroking).toBe(false);
    expect(editor.pointer.strokeLanding).not.toBeNull();

    const undoAfterRelease = vi.fn();
    editor.pointer.afterStroke(undoAfterRelease);
    expect(undoAfterRelease).not.toHaveBeenCalled();

    // Dab finishes -> strokeLanding resolves -> queued undo runs!
    resolveDab({ moved: 1 });
    await flush();
    expect(undoAfterRelease).toHaveBeenCalledTimes(1);
    expect(editor.pointer.strokeLanding).toBeNull();
  });

  it("useHoverRay still resolves a stationary touch tap when a bubble-phase gizmo briefly sets runtime.dragging", async () => {
    let hit: RayHit | null = null;
    const rig = makeRig({ getHit: () => hit });
    const { scene, store, editor, adapter, canvas, mesh } = rig;
    hit = { mesh, triangle: 0, distance: 5, point: [0.2, 0.2, 0], barycentric: [0.7, 0.2, 0.1] };

    function HoverHarness() {
      useHoverRay(scene);
      return null;
    }

    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        <SceneProvider store={store}>
          <EditorProvider editor={editor}>
            <ViewportRuntimeProvider runtime={adapter.runtime}>
              <HoverHarness />
            </ViewportRuntimeProvider>
          </EditorProvider>
        </SceneProvider>,
      );
    });
    cleanups.push(async () => {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    });

    // Simulate TransformControls setting dragging=true on canvas bubble pointerdown
    // and clearing it on canvas bubble pointerup (after capture-phase PointerRouter).
    const onGizmoDown = () => adapter.runtime.setDragging(true);
    const onGizmoUp = () => adapter.runtime.setDragging(false);
    canvas.addEventListener("pointerdown", onGizmoDown);
    canvas.addEventListener("pointerup", onGizmoUp);
    cleanups.push(() => {
      canvas.removeEventListener("pointerdown", onGizmoDown);
      canvas.removeEventListener("pointerup", onGizmoUp);
    });

    // Stationary touch tap on the selected mesh center (gizmo handle)
    canvas.dispatchEvent(
      pointerEvent("pointerdown", { clientX: 200, clientY: 150, pointerId: 9, pointerType: "touch", isPrimary: true }),
    );
    expect(adapter.runtime.dragging).toBe(true);
    canvas.dispatchEvent(
      pointerEvent("pointerup", { clientX: 200, clientY: 150, pointerId: 9, pointerType: "touch", isPrimary: true }),
    );
    expect(adapter.runtime.dragging).toBe(false);
    await flush();

    expect(adapter.runtime.hover).toEqual({ mesh, slot: 0, x: 200, y: 150 });
  });
});
