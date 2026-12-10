// @vitest-environment jsdom
// Unit tests for CanvasInputAdapter and ThreeViewportAdapter navigation-lock wiring:
// - Tap vs drag discrimination within/outside tapSlop
// - Synchronous capture stops propagation ahead of TrackballControls and locks navigation
// - Deferred async claimCapture (Worker raycast pattern) locks orbit mid-drag and unlocks on release
// - Multi-touch 2nd finger cancels active capture and isolates per-viewport FingerTrackers
// - Wheel consumption and non-drag ContextMenu dispatch
// - Lazy 3D world ray computation
import type { MeshHandle, Scene } from "fast-mesh-wasm";
import { createSceneStore } from "fast-mesh-wasm/store";
import * as THREE from "three";
import type { TrackballControls } from "three/addons/controls/TrackballControls.js";
import { describe, expect, it, vi } from "vitest";
import { AppState } from "../src/app/state/app-state";
import { Editor, type PointerDispatchContext, type PointerRay } from "../src/editor-core";
import { CanvasInputAdapter } from "../src/viewport/ux/canvas-input-adapter";
import { ThreeViewportAdapter } from "../src/viewport/ux/three-viewport-adapter";

function createMockScene(): Scene {
  let nextId = 0;
  return {
    addMesh: () => ({ __mesh: ++nextId }) as unknown as MeshHandle,
    removeMesh: () => {},
    onChanges: () => () => {},
    onPermanent: () => () => {},
    canUndo: () => false,
    canRedo: () => false,
  } as unknown as Scene;
}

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
    shiftKey: boolean;
    ctrlKey: boolean;
  }> = {},
): Event {
  // jsdom may lack PointerEvent constructor; construct MouseEvent with pointer fields attached.
  const ev = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: initDict.clientX ?? 0,
    clientY: initDict.clientY ?? 0,
    button: initDict.button ?? 0,
    buttons: initDict.buttons ?? 0,
    shiftKey: initDict.shiftKey ?? false,
    ctrlKey: initDict.ctrlKey ?? false,
  });
  Object.defineProperty(ev, "pointerId", { value: initDict.pointerId ?? 1 });
  Object.defineProperty(ev, "pointerType", { value: initDict.pointerType ?? "mouse" });
  Object.defineProperty(ev, "isPrimary", { value: initDict.isPrimary ?? true });
  return ev;
}

function makeSetup() {
  const scene = createMockScene();
  const store = createSceneStore(scene);
  const state = new AppState();
  const editor = new Editor({ store, state });
  const canvas = makeCanvas();
  const camera = new THREE.PerspectiveCamera(45, 400 / 300, 0.1, 100);
  camera.position.set(0, 0, 5);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const fakeOrbit = { enabled: true } as unknown as TrackballControls;
  const adapter = new ThreeViewportAdapter({ app: state, editor });
  return { scene, store, state, editor, canvas, camera, fakeOrbit, adapter };
}

describe("CanvasInputAdapter & ThreeViewportAdapter", () => {
  it("recognizes taps within slop, suppresses taps on drags, and computes lazy 3D rays", () => {
    const { editor, canvas, camera, fakeOrbit, adapter } = makeSetup();
    // Order-independent: bindViewport before editor.scene.attach(adapter)
    const unbind = adapter.bindViewport({ canvas, getCamera: () => camera, orbit: fakeOrbit });
    const detach = editor.scene.attach(adapter);
    expect(adapter.inputAdapter).not.toBeNull();

    const taps: { x: number; y: number; ray: PointerRay | null }[] = [];
    editor.pointer.register({
      id: "tap-listener",
      layer: "default",
      onTap: (tap) => {
        taps.push({ x: tap.clientX, y: tap.clientY, ray: tap.ray?.() ?? null });
        return true;
      },
    });

    // Center tap (within 5px slop) -> fires onTap with ray pointing along -Z
    canvas.dispatchEvent(pointerEvent("pointerdown", { clientX: 200, clientY: 150, pointerId: 1 }));
    canvas.dispatchEvent(pointerEvent("pointerup", { clientX: 202, clientY: 151, pointerId: 1 }));
    expect(taps).toHaveLength(1);
    expect(taps[0].ray).not.toBeNull();
    expect(taps[0].ray!.origin[2]).toBeCloseTo(5, 3);
    expect(taps[0].ray!.direction[2]).toBeCloseTo(-1, 3);

    // Drag (> 5px) -> does NOT fire onTap
    canvas.dispatchEvent(pointerEvent("pointerdown", { clientX: 200, clientY: 150, pointerId: 2 }));
    canvas.dispatchEvent(pointerEvent("pointermove", { clientX: 230, clientY: 150, pointerId: 2 }));
    canvas.dispatchEvent(pointerEvent("pointerup", { clientX: 230, clientY: 150, pointerId: 2 }));
    expect(taps).toHaveLength(1);

    unbind();
    detach();
    editor.dispose();
    canvas.remove();
  });

  it("blocks downstream orbit listeners on sync capture and locks/unlocks orbit.enabled automatically", () => {
    const { editor, canvas, camera, fakeOrbit, adapter } = makeSetup();
    const detach = editor.scene.attach(adapter);
    const unbind = adapter.bindViewport({ canvas, getCamera: () => camera, orbit: fakeOrbit });

    const orbitDown = vi.fn();
    canvas.addEventListener("pointerdown", orbitDown);

    const phases: string[] = [];
    editor.pointer.register({
      id: "handle-drag",
      layer: "handle",
      onPointer: (s, ctx) => {
        if (s.phase === "down" && s.clientX < 100) {
          phases.push("down");
          return "capture";
        }
        if (ctx.isCaptured && (s.phase === "move" || s.phase === "up")) {
          phases.push(s.phase);
          return "consume";
        }
        return "pass";
      },
    });

    // Hit on handle -> captured, orbit listener blocked, orbit.enabled = false
    canvas.dispatchEvent(pointerEvent("pointerdown", { clientX: 40, clientY: 40, pointerId: 1 }));
    expect(orbitDown).toHaveBeenCalledTimes(0);
    expect(fakeOrbit.enabled).toBe(false);
    expect(editor.scene.camera.navigationLocked).toBe(true);

    canvas.dispatchEvent(pointerEvent("pointermove", { clientX: 90, clientY: 40, pointerId: 1 }));
    canvas.dispatchEvent(pointerEvent("pointerup", { clientX: 90, clientY: 40, pointerId: 1 }));
    expect(fakeOrbit.enabled).toBe(true);
    expect(editor.scene.camera.navigationLocked).toBe(false);
    expect(phases).toEqual(["down", "move", "up"]);

    // Miss on handle -> passes through to orbit listener
    canvas.dispatchEvent(pointerEvent("pointerdown", { clientX: 250, clientY: 40, pointerId: 2 }));
    expect(orbitDown).toHaveBeenCalledTimes(1);
    expect(fakeOrbit.enabled).toBe(true);
    canvas.dispatchEvent(pointerEvent("pointerup", { clientX: 250, clientY: 40, pointerId: 2 }));

    unbind();
    detach();
    editor.dispose();
    canvas.remove();
  });

  it("supports deferred async claimCapture and cancels capture on 2nd finger touch", () => {
    const { editor, canvas, camera, fakeOrbit, adapter } = makeSetup();
    const detach = editor.scene.attach(adapter);
    const unbind = adapter.bindViewport({ canvas, getCamera: () => camera, orbit: fakeOrbit });

    let pendingCtx: PointerDispatchContext | null = null;
    const lostReasons: string[] = [];
    editor.pointer.register({
      id: "async-brush",
      layer: "modal",
      onPointer: (s, ctx) => {
        if (s.phase === "down" && !s.isExtraFinger) {
          pendingCtx = ctx;
          return "pass";
        }
        return "pass";
      },
      onCaptureLost: (reason) => lostReasons.push(reason),
    });

    // Primary finger lands -> async raycast resolves -> claimCapture locks orbit
    canvas.dispatchEvent(
      pointerEvent("pointerdown", { clientX: 100, clientY: 100, pointerId: 10, pointerType: "touch", isPrimary: true }),
    );
    expect(fakeOrbit.enabled).toBe(true);
    expect(pendingCtx!.claimCapture()).toBe(true);
    expect(fakeOrbit.enabled).toBe(false);

    // Second finger lands -> cancels capture for pinch zoom and unlocks orbit
    canvas.dispatchEvent(
      pointerEvent("pointerdown", { clientX: 180, clientY: 120, pointerId: 11, pointerType: "touch", isPrimary: false }),
    );
    expect(lostReasons).toEqual(["multitouch"]);
    expect(fakeOrbit.enabled).toBe(true);

    unbind();
    detach();
    editor.dispose();
    canvas.remove();
  });

  it("isolates per-viewport FingerTrackers across two concurrent CanvasInputAdapters", () => {
    const a = makeSetup();
    const b = makeSetup();
    const inputA = new CanvasInputAdapter({ canvas: a.canvas, getCamera: () => a.camera, router: a.editor.pointer });
    const inputB = new CanvasInputAdapter({ canvas: b.canvas, getCamera: () => b.camera, router: b.editor.pointer });

    // Touch down on viewport A's canvas does not mark viewport B's first finger as extra
    a.canvas.dispatchEvent(pointerEvent("pointerdown", { pointerId: 1, pointerType: "touch", isPrimary: true }));
    b.canvas.dispatchEvent(pointerEvent("pointerdown", { pointerId: 2, pointerType: "touch", isPrimary: false }));

    expect(inputA.isExtraFinger("touch", 1)).toBe(false);
    expect(inputB.isExtraFinger("touch", 2)).toBe(false);

    inputA.dispose();
    inputB.dispose();
    a.editor.dispose();
    b.editor.dispose();
    a.canvas.remove();
    b.canvas.remove();
  });

  it("dispatches wheel consumption and suppresses contextmenu after right-drag pan", () => {
    const { editor, canvas, camera, fakeOrbit, adapter } = makeSetup();
    const detach = editor.scene.attach(adapter);
    const unbind = adapter.bindViewport({ canvas, getCamera: () => camera, orbit: fakeOrbit });

    const wheels: number[] = [];
    const menus: number[] = [];
    editor.pointer.register({
      id: "wheel-and-menu",
      layer: "default",
      onWheel: (w) => {
        if (!w.ctrlKey) return false;
        wheels.push(w.deltaY);
        return true;
      },
      onContextMenu: (m) => {
        menus.push(m.clientX);
        return true;
      },
    });

    const ctrlWheel = new WheelEvent("wheel", { deltaY: -120, ctrlKey: true, cancelable: true });
    canvas.dispatchEvent(ctrlWheel);
    expect(ctrlWheel.defaultPrevented).toBe(true);
    expect(wheels).toEqual([-120]);

    // Stationary right-click -> fires contextmenu
    canvas.dispatchEvent(pointerEvent("pointerdown", { button: 2, clientX: 100, clientY: 100, pointerId: 1 }));
    const ctxOk = new MouseEvent("contextmenu", { clientX: 101, clientY: 100, cancelable: true });
    canvas.dispatchEvent(ctxOk);
    expect(ctxOk.defaultPrevented).toBe(true);
    expect(menus).toEqual([101]);

    // Right-drag pan (> 5px) -> suppresses native menu and does not dispatch contextmenu
    canvas.dispatchEvent(pointerEvent("pointerdown", { button: 2, clientX: 100, clientY: 100, pointerId: 2 }));
    const ctxPan = new MouseEvent("contextmenu", { clientX: 130, clientY: 100, cancelable: true });
    canvas.dispatchEvent(ctxPan);
    expect(ctxPan.defaultPrevented).toBe(true);
    expect(menus).toEqual([101]);

    unbind();
    detach();
    editor.dispose();
    canvas.remove();
  });

  it("lets tap pointerup reach document/canvas controls and dispatches tap after gizmo dragging clears", () => {
    const { editor, canvas, camera, fakeOrbit, adapter } = makeSetup();
    const detach = editor.scene.attach(adapter);
    const unbind = adapter.bindViewport({ canvas, getCamera: () => camera, orbit: fakeOrbit });

    // Simulate TransformControls (canvas bubble) setting dragging on pointerdown
    // and clearing dragging on pointerup, plus TrackballControls (document bubble)
    // cleaning up its active pointer list on pointerup.
    const events: string[] = [];
    const onCanvasDown = () => {
      events.push("gizmo:down");
      adapter.runtime.setDragging(true);
    };
    const onCanvasUp = () => {
      events.push("gizmo:up");
      adapter.runtime.setDragging(false);
    };
    const onDocUp = () => {
      events.push("trackball:doc-up");
    };
    canvas.addEventListener("pointerdown", onCanvasDown);
    canvas.addEventListener("pointerup", onCanvasUp);
    document.addEventListener("pointerup", onDocUp);

    let draggingAtTap: boolean | null = null;
    editor.pointer.register({
      id: "inspect-tap",
      layer: "modal",
      onTap: () => {
        events.push("router:tap");
        draggingAtTap = editor.pointer.dragging || adapter.runtime.dragging;
        return true;
      },
    });

    canvas.dispatchEvent(pointerEvent("pointerdown", { clientX: 200, clientY: 150, pointerId: 1 }));
    expect(editor.pointer.dragging).toBe(true);
    canvas.dispatchEvent(pointerEvent("pointerup", { clientX: 200, clientY: 150, pointerId: 1 }));

    expect(draggingAtTap).toBe(false);
    expect(events).toEqual(["gizmo:down", "gizmo:up", "trackball:doc-up", "router:tap"]);

    canvas.removeEventListener("pointerdown", onCanvasDown);
    canvas.removeEventListener("pointerup", onCanvasUp);
    document.removeEventListener("pointerup", onDocUp);
    unbind();
    detach();
    editor.dispose();
    canvas.remove();
  });

  it("suppresses single-finger tap on the first finger after a second finger starts a pinch", () => {
    const { editor, canvas, camera, fakeOrbit, adapter } = makeSetup();
    const detach = editor.scene.attach(adapter);
    const unbind = adapter.bindViewport({ canvas, getCamera: () => camera, orbit: fakeOrbit });

    const taps: number[] = [];
    editor.pointer.register({
      id: "tap-listener",
      layer: "default",
      onTap: (tap) => {
        taps.push(tap.pointerId ?? -1);
        return true;
      },
    });

    // Finger 1 stays stationary while finger 2 pinches; neither finger may fire onTap on release.
    canvas.dispatchEvent(
      pointerEvent("pointerdown", { clientX: 50, clientY: 50, pointerId: 1, pointerType: "touch", isPrimary: true }),
    );
    canvas.dispatchEvent(
      pointerEvent("pointerdown", { clientX: 150, clientY: 150, pointerId: 2, pointerType: "touch", isPrimary: false }),
    );
    canvas.dispatchEvent(
      pointerEvent("pointermove", { clientX: 200, clientY: 200, pointerId: 2, pointerType: "touch", isPrimary: false }),
    );
    canvas.dispatchEvent(
      pointerEvent("pointerup", { clientX: 50, clientY: 50, pointerId: 1, pointerType: "touch", isPrimary: true }),
    );
    canvas.dispatchEvent(
      pointerEvent("pointerup", { clientX: 200, clientY: 200, pointerId: 2, pointerType: "touch", isPrimary: false }),
    );

    expect(taps).toEqual([]);

    unbind();
    detach();
    editor.dispose();
    canvas.remove();
  });
});
