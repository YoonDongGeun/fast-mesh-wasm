// @vitest-environment jsdom
// Unit tests for CanvasInputAdapter and ThreeViewportAdapter navigation-lock wiring:
// - Tap vs drag discrimination within/outside tapSlop
// - Synchronous capture stops propagation ahead of TrackballControls and locks navigation
// - Deferred async claimCapture (Worker raycast pattern) locks orbit mid-drag and unlocks on release
// - Multi-touch 2nd finger cancels active capture and isolates per-viewport FingerTrackers
// - Wheel consumption and non-drag ContextMenu dispatch
// - Lazy 3D world ray computation
// - A viewport that is detached and attached again, as React's strict mode does
import type { MeshHandle, Scene } from "fast-mesh-wasm";
import { createSceneStore } from "fast-mesh-wasm/store";
import { act, createElement, StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import * as THREE from "three";
import { TrackballControls } from "three/addons/controls/TrackballControls.js";
import { describe, expect, it, vi } from "vitest";
import { Editor, type PointerDispatchContext, type PointerRay } from "../src/editor-core";
import { CanvasInputAdapter } from "../src/viewport/ux/canvas-input-adapter";
import { ThreeViewportAdapter } from "../src/viewport/ux/three-viewport-adapter";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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
  const editor = new Editor({ store });
  const canvas = makeCanvas();
  const camera = new THREE.PerspectiveCamera(45, 400 / 300, 0.1, 100);
  camera.position.set(0, 0, 5);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const fakeOrbit = { enabled: true } as unknown as TrackballControls;
  const adapter = new ThreeViewportAdapter({ editor });
  return { scene, store, state: editor.document, editor, canvas, camera, fakeOrbit, adapter };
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

  it("lets a second finger pinch at once where a tool has taken the first at its press", () => {
    const { editor, canvas, camera, adapter } = makeSetup();
    canvas.setPointerCapture = () => {};
    canvas.releasePointerCapture = () => {};
    const orbit = new TrackballControls(camera, canvas);
    orbit.staticMoving = true;
    orbit.handleResize();
    const detach = editor.scene.attach(adapter);
    const unbind = adapter.bindViewport({ canvas, getCamera: () => camera, orbit });
    editor.pointer.register({
      id: "drag-tool",
      layer: "modal",
      onPointer: (s, { isCaptured }) => {
        if (isCaptured) {
          return "consume";
        }
        return s.phase === "down" && !s.isExtraFinger ? "capture" : "pass";
      },
    });
    const finger = (type: string, pointerId: number, clientX: number, clientY: number) => {
      const touch = { clientX, clientY, pointerId, pointerType: "touch", isPrimary: pointerId === 1 };
      canvas.dispatchEvent(pointerEvent(type, touch));
      orbit.update();
    };
    const seen = () => camera.position.clone().sub(orbit.target);

    finger("pointerdown", 1, 100, 100);
    finger("pointermove", 1, 160, 100);
    expect(camera.position.toArray()).toEqual([0, 0, 5]);

    // From 100 apart to 200: nearer, and not turned.
    finger("pointerdown", 2, 260, 100);
    expect(camera.position.toArray()).toEqual([0, 0, 5]);
    finger("pointermove", 1, 110, 100);
    finger("pointermove", 2, 310, 100);
    const pinched = seen();
    expect(pinched.length()).toBeLessThan(4);
    expect(pinched.angleTo(new THREE.Vector3(0, 0, 1))).toBeCloseTo(0, 6);

    // The finger that stays turns the camera on from there.
    finger("pointerup", 1, 110, 100);
    finger("pointermove", 2, 312, 100);
    expect(seen().length()).toBeCloseTo(pinched.length(), 6);
    expect(seen().angleTo(pinched)).toBeGreaterThan(0);
    expect(seen().angleTo(pinched)).toBeLessThan(0.1);
    finger("pointerup", 2, 312, 100);

    unbind();
    detach();
    orbit.dispose();
    editor.dispose();
    canvas.remove();
  });

  it("takes the pointer away from what holds it, or waits to, when its canvas goes", () => {
    const { editor, canvas, camera, fakeOrbit, adapter } = makeSetup();
    const detach = editor.scene.attach(adapter);
    const unbind = adapter.bindViewport({ canvas, getCamera: () => camera, orbit: fakeOrbit });
    const heard: string[] = [];
    let waiting: PointerDispatchContext | null = null;
    editor.pointer.register({
      id: "tool",
      layer: "modal",
      onPointer: (s, ctx) => {
        heard.push(`${s.pointerId} ${s.phase}${ctx.isCaptured ? " held" : ""}`);
        if (s.phase === "down" && s.pointerId === 2) {
          waiting = ctx;
          return "pass";
        }
        return s.phase === "down" ? "capture" : "consume";
      },
    });
    canvas.dispatchEvent(pointerEvent("pointerdown", { clientX: 200, clientY: 150, pointerId: 2, pointerType: "pen" }));
    canvas.dispatchEvent(pointerEvent("pointerdown", { clientX: 200, clientY: 150, pointerId: 1 }));
    expect(editor.scene.camera.navigationLocked).toBe(true);

    unbind();
    expect(heard).toEqual(["2 down", "1 down", "2 cancel", "1 cancel held"]);
    expect(editor.pointer.activeCapture).toBeNull();
    expect(editor.scene.camera.navigationLocked).toBe(false);
    expect(waiting!.isPointerActive()).toBe(false);
    expect(waiting!.claimCapture()).toBe(false);

    // Nothing is left to let go of on another canvas.
    const next = makeCanvas();
    const rebind = adapter.bindViewport({ canvas: next, getCamera: () => camera, orbit: fakeOrbit });
    next.dispatchEvent(pointerEvent("pointermove", { clientX: 210, clientY: 150, pointerId: 1 }));
    expect(heard.at(-1)).toBe("1 move");
    rebind();
    detach();
    editor.dispose();
    canvas.remove();
    next.remove();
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

  it("exposes adapter.camera, syncs navigationLock in either bind/attach order, forwards focusOn, and restores headless fallback on detach", () => {
    // Case 1: bindViewport() BEFORE editor.scene.attach(adapter)
    const first = makeSetup();
    expect(first.adapter.camera).toBeDefined();
    const releasePreLock = first.editor.scene.camera.lockNavigation("pre-attach-lock");
    const unbind1 = first.adapter.bindViewport({
      canvas: first.canvas,
      getCamera: () => first.camera,
      orbit: first.fakeOrbit,
    });
    expect(first.fakeOrbit.enabled).toBe(true);
    const detach1 = first.editor.scene.attach(first.adapter);
    expect(first.editor.scene.camera.active).toBe(first.adapter.camera);
    expect(first.fakeOrbit.enabled).toBe(false);
    releasePreLock();
    expect(first.fakeOrbit.enabled).toBe(true);

    const releaseWhileAttached = first.editor.scene.camera.lockNavigation("tool-lock");
    expect(first.fakeOrbit.enabled).toBe(false);

    const mesh = first.store.addMesh(new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), new Uint32Array([0, 1, 2]));
    first.editor.scene.camera.focusOn(mesh, [0, 0, 1]);
    expect(first.editor.view.getSnapshot().focusRequest?.mesh).toBe(mesh);

    // Detaching while locked restores headless fallback CameraPort and unlocks detached orbit
    detach1();
    expect(first.fakeOrbit.enabled).toBe(true);
    expect(first.editor.scene.camera.active).not.toBeNull();
    expect(first.editor.scene.camera.active).not.toBe(first.adapter.camera);
    const mesh2 = first.store.addMesh(new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), new Uint32Array([0, 1, 2]));
    first.editor.scene.camera.focusOn(mesh2, [1, 0, 0]);
    expect(first.editor.view.getSnapshot().focusRequest?.mesh).toBe(mesh2);

    releaseWhileAttached();
    unbind1();
    first.editor.dispose();
    first.canvas.remove();

    // Case 2: bindViewport() AFTER editor.scene.attach(adapter)
    const second = makeSetup();
    const detach2 = second.editor.scene.attach(second.adapter);
    const releaseBeforeBind = second.editor.scene.camera.lockNavigation("locked-before-bind");
    const unbind2 = second.adapter.bindViewport({
      canvas: second.canvas,
      getCamera: () => second.camera,
      orbit: second.fakeOrbit,
    });
    expect(second.fakeOrbit.enabled).toBe(false);
    releaseBeforeBind();
    expect(second.fakeOrbit.enabled).toBe(true);
    const releaseAfterBind = second.editor.scene.camera.lockNavigation("locked-after-bind");
    expect(second.fakeOrbit.enabled).toBe(false);
    releaseAfterBind();
    expect(second.fakeOrbit.enabled).toBe(true);

    unbind2();
    detach2();
    second.editor.dispose();
    second.canvas.remove();
  });

  it("tells where its camera is and how it sees, while a canvas is bound", () => {
    const { editor, canvas, camera, fakeOrbit, adapter } = makeSetup();
    const detach = editor.scene.attach(adapter);
    expect(editor.scene.camera.pose()).toBeNull();
    const unbind = adapter.bindViewport({ canvas, getCamera: () => camera, orbit: fakeOrbit });
    camera.position.set(4, 0, 0);
    camera.lookAt(0, 0, 0);
    const near = (v: readonly number[]) => v.map((x) => expect.closeTo(x, 6));
    const pose = editor.scene.camera.pose()!;
    expect(pose).toMatchObject({
      position: [4, 0, 0],
      direction: near([-1, 0, 0]),
      right: near([0, 0, -1]),
      up: near([0, 1, 0]),
      fov: 45,
    });
    // What it looks at is in the middle of the picture.
    const middle = new THREE.Vector3(0, 0, 0).applyMatrix4(new THREE.Matrix4().fromArray([...pose.viewProjection]));
    expect([middle.x, middle.y]).toEqual(near([0, 0]));
    unbind();
    expect(editor.scene.camera.pose()).toBeNull();
    detach();
    editor.dispose();
    canvas.remove();
  });

  it("restores orbit.enabled = true when bindViewport() cleanup runs while navigationLock is held", () => {
    const { editor, canvas, camera, fakeOrbit, adapter } = makeSetup();
    const detach = editor.scene.attach(adapter);
    const unbind = adapter.bindViewport({ canvas, getCamera: () => camera, orbit: fakeOrbit });

    const releaseLock = editor.scene.camera.lockNavigation("tool-lock");
    expect(fakeOrbit.enabled).toBe(false);

    unbind();
    expect(fakeOrbit.enabled).toBe(true);
    expect(editor.scene.camera.navigationLocked).toBe(true);

    const orbit2 = { enabled: true } as unknown as TrackballControls;
    const unbind2 = adapter.bindViewport({ canvas, getCamera: () => camera, orbit: orbit2 });
    expect(orbit2.enabled).toBe(false);
    expect(fakeOrbit.enabled).toBe(true);

    releaseLock();
    expect(orbit2.enabled).toBe(true);
    expect(fakeOrbit.enabled).toBe(true);

    unbind2();
    detach();
    editor.dispose();
    canvas.remove();
  });

  it("restores previous orbit on rebind overwrite while locked and ignores stale unbind", () => {
    const { editor, canvas, camera, fakeOrbit: orbitA, adapter } = makeSetup();
    const orbitB = { enabled: true } as unknown as TrackballControls;
    const detach = editor.scene.attach(adapter);
    const unbindA = adapter.bindViewport({ canvas, getCamera: () => camera, orbit: orbitA });

    const releaseLock = editor.scene.camera.lockNavigation("tool-lock");
    expect(orbitA.enabled).toBe(false);

    const unbindB = adapter.bindViewport({ canvas, getCamera: () => camera, orbit: orbitB });
    expect(orbitA.enabled).toBe(true);
    expect(orbitB.enabled).toBe(false);

    // Stale unbindA must not touch orbitB
    unbindA();
    expect(orbitA.enabled).toBe(true);
    expect(orbitB.enabled).toBe(false);

    releaseLock();
    expect(orbitB.enabled).toBe(true);

    unbindB();
    detach();
    editor.dispose();
    canvas.remove();
  });

  it("restores orbit.enabled = true when adapter.dispose() runs while navigationLock is held", () => {
    const { editor, canvas, camera, fakeOrbit, adapter } = makeSetup();
    const detach = editor.scene.attach(adapter);
    const unbind = adapter.bindViewport({ canvas, getCamera: () => camera, orbit: fakeOrbit });

    const releaseLock = editor.scene.camera.lockNavigation("tool-lock");
    expect(fakeOrbit.enabled).toBe(false);

    adapter.dispose();
    expect(fakeOrbit.enabled).toBe(true);

    releaseLock();
    unbind();
    detach();
    editor.dispose();
    canvas.remove();
  });

  it("restores runtime.orbit.enabled = true on unbind and dispose when binding.orbit is omitted", () => {
    const { editor, canvas, camera, adapter } = makeSetup();
    const runtimeOrbit = { enabled: true } as unknown as TrackballControls;
    adapter.runtime.orbit = runtimeOrbit;

    const detach = editor.scene.attach(adapter);
    const unbind = adapter.bindViewport({ canvas, getCamera: () => camera });
    const releaseLock = editor.scene.camera.lockNavigation("tool-lock");
    expect(runtimeOrbit.enabled).toBe(false);

    unbind();
    expect(runtimeOrbit.enabled).toBe(true);

    const unbind2 = adapter.bindViewport({ canvas, getCamera: () => camera });
    expect(runtimeOrbit.enabled).toBe(false);

    adapter.dispose();
    expect(runtimeOrbit.enabled).toBe(true);

    releaseLock();
    unbind2();
    detach();
    editor.dispose();
    canvas.remove();
  });

  describe("attached, detached and attached again", () => {
    const setup = () => {
      const all = makeSetup();
      const { editor, canvas, camera, fakeOrbit, adapter } = all;
      const taps = vi.fn(() => true);
      editor.pointer.register({ id: "tap", layer: "default", onTap: taps });
      return {
        ...all,
        taps,
        attach: () => editor.scene.attach(adapter),
        bind: () => adapter.bindViewport({ canvas, getCamera: () => camera, orbit: fakeOrbit }),
        tap: () => {
          canvas.dispatchEvent(pointerEvent("pointerdown", { clientX: 200, clientY: 150 }));
          canvas.dispatchEvent(pointerEvent("pointerup", { clientX: 200, clientY: 150 }));
        },
      };
    };

    // The canvas is there before the viewport is attached, or after it, as in the app.
    for (const order of ["bind first", "attach first"]) {
      it(`takes input in React's strict mode, which does that to every effect: ${order}`, async () => {
        const { taps, attach, bind, tap, fakeOrbit, editor, canvas } = setup();
        const Attached = () => (useEffect(attach, []), null);
        const Bound = () => (useEffect(bind, []), null);
        const [first, second] = order === "bind first" ? [Bound, Attached] : [Attached, Bound];
        const root = createRoot(document.createElement("div"));
        const show = (...parts: (() => null)[]) =>
          act(async () => root.render(createElement(StrictMode, null, ...parts.map((part) => createElement(part)))));
        await show(first);
        await show(first, second);
        tap();
        expect(taps).toHaveBeenCalledTimes(1);

        await act(async () => root.unmount());
        tap();
        expect(taps).toHaveBeenCalledTimes(1);
        expect(fakeOrbit.enabled).toBe(true);
        editor.dispose();
        canvas.remove();
      });
    }

    it("keeps the canvas it is bound to", () => {
      const { taps, attach, bind, tap, editor, canvas } = setup();
      const unbind = bind();
      attach()();
      tap();
      expect(taps).not.toHaveBeenCalled();
      const detach = attach();
      tap();
      expect(taps).toHaveBeenCalledTimes(1);
      unbind();
      tap();
      expect(taps).toHaveBeenCalledTimes(1);
      detach();
      editor.dispose();
      canvas.remove();
    });
  });
});
