// @vitest-environment jsdom
// Stage 2 verification tests:
// - `useViewportSelectionTap`: BVH-backed mesh click selection, Shift multi-select,
//   empty-space clear, inspect preservesSelectionOnClick, and modal brushPick/tool priority
// - `useContextMenuRaycast`: routed via `editor.pointer` (`onContextMenu`) on stationary right-click,
//   suppressed on right-drag camera pan
import type { MeshHandle, RayHit, Scene } from "fast-mesh-wasm";
import { createSceneStore } from "fast-mesh-wasm/store";
import { act } from "react";
import { createRoot } from "react-dom/client";
import * as THREE from "three";
import type { TrackballControls } from "three/addons/controls/TrackballControls.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Editor } from "../src/editor-core";
import { EditorProvider } from "../src/editor-core/react";
import { ThreeViewportAdapter } from "../src/viewport/ux/three-viewport-adapter";
import { type ContextMenuHit, useContextMenuRaycast } from "../src/viewport/ux/use-context-menu-raycast";
import { useViewportSelectionTap } from "../src/viewport/ux/use-selection-clicks";
import { useInputSlot } from "../src/viewport/ux/use-viewport-interaction";
import { ViewportRuntimeProvider } from "../src/viewport/ux/viewport-runtime";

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
    shiftKey: boolean;
  }> = {},
): Event {
  const ev = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: initDict.clientX ?? 0,
    clientY: initDict.clientY ?? 0,
    button: initDict.button ?? 0,
    shiftKey: initDict.shiftKey ?? false,
  });
  Object.defineProperty(ev, "pointerId", { value: initDict.pointerId ?? 1 });
  Object.defineProperty(ev, "pointerType", { value: "mouse" });
  Object.defineProperty(ev, "isPrimary", { value: true });
  return ev;
}

function createMockSceneWithRaycast(onRaycast: (origin: readonly number[], dir: readonly number[]) => RayHit | null): Scene {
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
    raycast: (origin: readonly number[], dir: readonly number[]) => onRaycast(origin, dir),
    views: () => ({
      positions: () => positions,
      indices: () => indices,
    }),
  } as unknown as Scene;
}

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe("Stage 2 PointerRouter integration (selection tap & context menu)", () => {
  it("routes mesh selection, shift-multi-select, empty-tap clear, inspect preservation, and brushPick through PointerRouter", async () => {
    let nextHit: RayHit | null = null;
    const scene = createMockSceneWithRaycast(() => nextHit);
    const store = createSceneStore(scene);
    const editor = new Editor({ store  });
    const canvas = makeCanvas();
    const camera = new THREE.PerspectiveCamera(45, 400 / 300, 0.1, 100);
    camera.position.set(0, 0, 5);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    const fakeOrbit = { enabled: true } as unknown as TrackballControls;
    const adapter = new ThreeViewportAdapter({ editor });
    const detach = editor.scene.attach(adapter);
    const unbind = adapter.bindViewport({ canvas, getCamera: () => camera, orbit: fakeOrbit });
    cleanups.push(() => {
      unbind();
      detach();
      editor.dispose();
    });

    const m1 = store.addMesh(new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), new Uint32Array([0, 1, 2]));
    const m2 = store.addMesh(new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), new Uint32Array([0, 1, 2]));
    editor.document.listMesh(m1, { name: "MeshA", triangles: 1, center: [0, 0, 0], radius: 1 });
    editor.document.listMesh(m2, { name: "MeshB", triangles: 1, center: [0, 0, 0], radius: 1 });

    let ownsPointer = false;
    let preservesSelectionOnClick = false;
    function Harness() {
      useViewportSelectionTap({
        store,
        scene,
        select: (m) => store.select(m),
        volumeMesh: null,
        ownsPointer,
        preservesSelectionOnClick,
      });
      return null;
    }

    const host = document.createElement("div");
    const root = createRoot(host);
    cleanups.push(() => act(() => root.unmount()));
    const rerender = async () => {
      await act(async () => {
        root.render(
          <EditorProvider editor={editor}>
            <ViewportRuntimeProvider runtime={adapter.runtime}>
              <Harness />
            </ViewportRuntimeProvider>
          </EditorProvider>,
        );
      });
    };
    await rerender();

    // 1. Tap on m1 selects m1
    nextHit = { mesh: m1, triangle: 0, distance: 5, point: [0.2, 0.3, 0], barycentric: [0.5, 0.2, 0.3] };
    canvas.dispatchEvent(pointerEvent("pointerdown", { clientX: 200, clientY: 150, pointerId: 1 }));
    canvas.dispatchEvent(pointerEvent("pointerup", { clientX: 200, clientY: 150, pointerId: 1 }));
    await flushMicrotasks();
    expect(store.getSnapshot().selection).toBe(m1);

    // 2. Shift-tap on m2 adds m2 to multi-selection
    nextHit = { mesh: m2, triangle: 0, distance: 5, point: [0, 0, 0], barycentric: [1, 0, 0] };
    canvas.dispatchEvent(pointerEvent("pointerdown", { clientX: 210, clientY: 150, pointerId: 2, shiftKey: true }));
    canvas.dispatchEvent(pointerEvent("pointerup", { clientX: 210, clientY: 150, pointerId: 2, shiftKey: true }));
    await flushMicrotasks();
    expect(store.getSnapshot().selection).toBe(m1);
    expect(editor.document.getSnapshot().multi).toEqual([m1, m2]);

    // 3. When preservesSelectionOnClick (inspect section/clip) is active, empty tap preserves selection
    preservesSelectionOnClick = true;
    await rerender();
    nextHit = null;
    canvas.dispatchEvent(pointerEvent("pointerdown", { clientX: 10, clientY: 10, pointerId: 3 }));
    canvas.dispatchEvent(pointerEvent("pointerup", { clientX: 10, clientY: 10, pointerId: 3 }));
    await flushMicrotasks();
    expect(store.getSnapshot().selection).toBe(m1);

    // 4. Normal empty tap clears selection
    preservesSelectionOnClick = false;
    await rerender();
    canvas.dispatchEvent(pointerEvent("pointerdown", { clientX: 10, clientY: 10, pointerId: 4 }));
    canvas.dispatchEvent(pointerEvent("pointerup", { clientX: 10, clientY: 10, pointerId: 4 }));
    await flushMicrotasks();
    expect(store.getSnapshot().selection).toBeNull();

    // 5. Armed brushPick (modal layer) intercepts tap and lands local hit point without selecting
    editor.toolState.setBrushPick({ mesh: m1, point: null });
    ownsPointer = true;
    await rerender();
    nextHit = { mesh: m1, triangle: 0, distance: 5, point: [0.2, 0.3, 0], barycentric: [0.5, 0.2, 0.3] };
    canvas.dispatchEvent(pointerEvent("pointerdown", { clientX: 200, clientY: 150, pointerId: 5 }));
    canvas.dispatchEvent(pointerEvent("pointerup", { clientX: 200, clientY: 150, pointerId: 5 }));
    await flushMicrotasks();
    expect(store.getSnapshot().selection).toBeNull();
    expect(editor.toolState.getSnapshot().brushPick?.point?.[0]).toBeCloseTo(0.2, 5);
    expect(editor.toolState.getSnapshot().brushPick?.point?.[1]).toBeCloseTo(0.3, 5);
  });

  it("routes viewport right-click context menu via PointerRouter and suppresses right-drag pan", async () => {
    let nextHit: RayHit | null = null;
    const scene = createMockSceneWithRaycast(() => nextHit);
    const store = createSceneStore(scene);
    const editor = new Editor({ store  });
    const canvas = makeCanvas();
    const camera = new THREE.PerspectiveCamera(45, 400 / 300, 0.1, 100);
    camera.position.set(0, 0, 5);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    const fakeOrbit = { enabled: true } as unknown as TrackballControls;
    const adapter = new ThreeViewportAdapter({ editor });
    const detach = editor.scene.attach(adapter);
    const unbind = adapter.bindViewport({ canvas, getCamera: () => camera, orbit: fakeOrbit });
    cleanups.push(() => {
      unbind();
      detach();
      editor.dispose();
    });

    const m1 = store.addMesh(new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), new Uint32Array([0, 1, 2]));
    const item1 = editor.document.listMesh(m1, { name: "Tooth", triangles: 1, center: [0, 0, 0], radius: 1 });

    const opened: ContextMenuHit[] = [];
    function MenuHarness() {
      useContextMenuRaycast({
        scene,
        itemCount: 1,
        selection: store.getSnapshot().selection,
        select: (m) => store.select(m),
        onOpen: (hit) => opened.push(hit),
        runtime: adapter.runtime,
      });
      return null;
    }

    const host = document.createElement("div");
    const root = createRoot(host);
    cleanups.push(() => act(() => root.unmount()));
    await act(async () => {
      root.render(
        <EditorProvider editor={editor}>
          <ViewportRuntimeProvider runtime={adapter.runtime}>
            <MenuHarness />
          </ViewportRuntimeProvider>
        </EditorProvider>,
      );
    });

    // Stationary right-click on mesh -> selects and opens with target
    nextHit = { mesh: m1, triangle: 0, distance: 5, point: [0, 0, 0], barycentric: [1, 0, 0] };
    canvas.dispatchEvent(pointerEvent("pointerdown", { button: 2, clientX: 200, clientY: 150, pointerId: 1 }));
    const ctxHit = new MouseEvent("contextmenu", { clientX: 201, clientY: 150, cancelable: true });
    canvas.dispatchEvent(ctxHit);
    await flushMicrotasks();
    expect(ctxHit.defaultPrevented).toBe(true);
    expect(store.getSnapshot().selection).toBe(m1);
    expect(opened).toHaveLength(1);
    expect(opened[0].targets).toEqual([item1]);

    // Right-drag pan (> 5px) -> suppresses menu completely
    canvas.dispatchEvent(pointerEvent("pointerdown", { button: 2, clientX: 200, clientY: 150, pointerId: 2 }));
    const ctxPan = new MouseEvent("contextmenu", { clientX: 240, clientY: 150, cancelable: true });
    canvas.dispatchEvent(ctxPan);
    await flushMicrotasks();
    expect(ctxPan.defaultPrevented).toBe(true);
    expect(opened).toHaveLength(1);
  });

  it("useInputSlot guards dragging/multiTouch (unless ignoreDragGuard is true) and preserves slot precedence", async () => {
    const scene = createMockSceneWithRaycast(() => null);
    const store = createSceneStore(scene);
    const editor = new Editor({ store });
    const canvas = makeCanvas();
    const camera = new THREE.PerspectiveCamera(45, 400 / 300, 0.1, 100);
    camera.position.set(0, 0, 5);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    const fakeOrbit = { enabled: true } as unknown as TrackballControls;
    const adapter = new ThreeViewportAdapter({ editor });
    const detach = editor.scene.attach(adapter);
    const unbind = adapter.bindViewport({ canvas, getCamera: () => camera, orbit: fakeOrbit });
    cleanups.push(() => {
      unbind();
      detach();
      editor.dispose();
    });

    const events: string[] = [];
    function SlotHarness() {
      // Mount lower-priority slot first to prove precedence comes from InputGroup slot order.
      useInputSlot(editor.pointer.scene, "hoverRay", {
        id: "test-hover",
        onPointer: (s) => {
          if (s.phase === "move") {
            events.push("hoverRay");
          }
          return "pass";
        },
      }, { ignoreDragGuard: true });
      useInputSlot(editor.pointer.scene, "selectionTap", {
        id: "test-selection",
        onPointer: (s) => {
          if (s.phase === "move") {
            events.push("selectionTap");
          }
          return "pass";
        },
      });
      return null;
    }

    const host = document.createElement("div");
    const root = createRoot(host);
    cleanups.push(() => act(() => root.unmount()));
    await act(async () => {
      root.render(
        <EditorProvider editor={editor}>
          <ViewportRuntimeProvider runtime={adapter.runtime}>
            <SlotHarness />
          </ViewportRuntimeProvider>
        </EditorProvider>,
      );
    });

    // Idle: selectionTap runs before hoverRay despite mounting later.
    canvas.dispatchEvent(pointerEvent("pointermove", { clientX: 100, clientY: 100, pointerId: 1 }));
    expect(events).toEqual(["selectionTap", "hoverRay"]);

    // Dragging: default slot suppressed, ignoreDragGuard slot still receives move.
    events.length = 0;
    adapter.runtime.setDragging(true);
    canvas.dispatchEvent(pointerEvent("pointermove", { clientX: 110, clientY: 100, pointerId: 1 }));
    expect(events).toEqual(["hoverRay"]);

    // Multi-touch: even ignoreDragGuard slot is suppressed.
    events.length = 0;
    adapter.runtime.setDragging(false);
    adapter.runtime.multiTouch = true;
    canvas.dispatchEvent(pointerEvent("pointermove", { clientX: 120, clientY: 100, pointerId: 1 }));
    expect(events).toEqual([]);
    adapter.runtime.multiTouch = false;
  });
});
