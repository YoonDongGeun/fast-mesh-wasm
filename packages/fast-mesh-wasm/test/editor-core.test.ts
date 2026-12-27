// Unit tests for the headless `fast-mesh-wasm/editor` subpath:
// - CleanupRegistry reverse-order overlay-before-mesh disposal & error isolation
// - CameraBridge & EditorScene renderer/camera attachment, stacking, and teardown
// - PointerRouter dispatch order, capture, and drag listeners
// - EditorCore interface conformance
// - Package export layout (React-free, DOM-free, Three.js-free, WASM-glue-free)
import { existsSync, readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BaseEditorCore,
  CameraBridge,
  type CameraPort,
  type CameraPose,
  CleanupRegistry,
  type CommandRunnerOptions,
  type EditorCommand,
  type EditorCore,
  EditorScene,
  NavigationLock,
  type PointerCaptureInfo,
  PointerRouter,
  type PointerSample,
  Tool,
  ToolBox,
  TransactionManager,
  type ViewportRenderer,
} from "../src/editor/index.js";
import type { MeshHandle } from "../src/handles.js";
import type { SceneStore } from "../src/store/index.js";

const SAMPLE: PointerSample = {
  phase: "down",
  clientX: 12,
  clientY: 34,
  button: 0,
  shiftKey: false,
  pointerType: "mouse",
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("CleanupRegistry", () => {
  it("releases dependent overlays in reverse order BEFORE the mesh itself", () => {
    const cleanup = new CleanupRegistry();
    const m1 = 1 as unknown as MeshHandle;
    const order: string[] = [];

    cleanup.trackMesh(m1, () => order.push("mesh:1"));
    cleanup.trackOverlay(() => order.push("overlay:A"), { meshes: [m1] });
    cleanup.trackOverlay(() => order.push("overlay:B"), { meshes: [m1] });

    expect(cleanup.meshCount).toBe(1);
    expect(cleanup.overlayCount).toBe(2);

    cleanup.releaseMesh(m1);

    expect(order).toEqual(["overlay:B", "overlay:A", "mesh:1"]);
    expect(cleanup.meshCount).toBe(0);
    expect(cleanup.overlayCount).toBe(0);
  });

  it("auto-releases signal-bound overlays, diffs syncLiveMeshes, and runs immediately after dispose", () => {
    const cleanup = new CleanupRegistry();
    const m1 = 10 as unknown as MeshHandle;
    const m2 = 20 as unknown as MeshHandle;
    const ac = new AbortController();
    const events: string[] = [];

    const untrackM1 = cleanup.trackMesh(m1, () => events.push("m1:old"));
    cleanup.trackMesh(m1, () => events.push("m1:new"));
    expect(events).toEqual(["m1:old"]);
    // Stale untrack handle does not release the replacement callback.
    untrackM1();
    expect(cleanup.meshCount).toBe(1);

    cleanup.trackMesh(m2, () => events.push("m2"));
    cleanup.trackOverlay(() => events.push("tool-overlay"), { meshes: [m1], signal: ac.signal });

    ac.abort();
    expect(events).toEqual(["m1:old", "tool-overlay"]);
    expect(cleanup.overlayCount).toBe(0);

    cleanup.syncLiveMeshes([m1]);
    expect(events).toEqual(["m1:old", "tool-overlay", "m2"]);
    expect(cleanup.meshCount).toBe(1);

    cleanup.dispose();
    cleanup.dispose(); // idempotent
    expect(events).toEqual(["m1:old", "tool-overlay", "m2", "m1:new"]);
    expect(cleanup.disposed).toBe(true);

    // Tracking after dispose executes the cleanup immediately.
    cleanup.trackMesh(m2, () => events.push("late:mesh"));
    cleanup.trackOverlay(() => events.push("late:overlay"));
    expect(events.slice(-2)).toEqual(["late:mesh", "late:overlay"]);
  });

  it("isolates throwing callbacks via reportError so remaining cleanups still run", () => {
    const reported: unknown[] = [];
    vi.stubGlobal("reportError", (err: unknown) => reported.push(err));

    const cleanup = new CleanupRegistry();
    const m1 = 1 as unknown as MeshHandle;
    const order: string[] = [];
    const boom = new Error("overlay failed");

    cleanup.trackMesh(m1, () => order.push("mesh:1"));
    cleanup.trackOverlay(() => order.push("overlay:A"), { meshes: [m1] });
    cleanup.trackOverlay(
      () => {
        order.push("overlay:B");
        throw boom;
      },
      { meshes: [m1] },
    );

    cleanup.releaseMesh(m1);

    expect(order).toEqual(["overlay:B", "overlay:A", "mesh:1"]);
    expect(reported).toEqual([boom]);
  });
});

describe("CameraBridge & EditorScene", () => {
  it("forwards camera commands to the latest attached CameraPort and handles AbortSignal", () => {
    type Preset = "top" | "front";
    type Step = { kind: "zoom"; delta: number };

    const cam = new CameraBridge<Preset, Step>();
    const m1 = 1 as unknown as MeshHandle;
    const port1: CameraPort<Preset, Step> = {
      focusOn: vi.fn(),
      focusBox: vi.fn(),
      resetView: vi.fn(),
      requestPreset: vi.fn(),
      requestDirection: vi.fn(),
      requestStep: vi.fn(),
    };
    const port2: CameraPort<Preset, Step> = {
      focusOn: vi.fn(),
      resetView: vi.fn(),
    };

    // Safe no-ops while detached.
    cam.focusOn(m1);
    cam.focusBox({ center: [0, 0, 0], radius: 2 });
    cam.resetView();
    cam.requestPreset("top");
    cam.requestDirection([0, 0, 1], [0, 1, 0]);
    cam.requestStep({ kind: "zoom", delta: 1 });
    expect(cam.attached).toBe(false);
    expect(cam.active).toBeNull();

    const detach1 = cam.attach(port1);
    expect(cam.attached).toBe(true);
    expect(cam.active).toBe(port1);

    cam.focusOn(m1, [1, 0, 0]);
    cam.focusBox({ center: [1, 2, 3], radius: 4 }, [0, 1, 0]);
    cam.resetView();
    cam.requestPreset("top");
    cam.requestDirection([0, 0, 1], [0, 1, 0]);
    cam.requestStep({ kind: "zoom", delta: -1 });

    expect(port1.focusOn).toHaveBeenCalledWith(m1, [1, 0, 0]);
    expect(port1.focusBox).toHaveBeenCalledWith({ center: [1, 2, 3], radius: 4 }, [0, 1, 0]);
    expect(port1.resetView).toHaveBeenCalledTimes(1);
    expect(port1.requestPreset).toHaveBeenCalledWith("top");
    expect(port1.requestDirection).toHaveBeenCalledWith([0, 0, 1], [0, 1, 0]);
    expect(port1.requestStep).toHaveBeenCalledWith({ kind: "zoom", delta: -1 });

    // Stacking a second port routes to it until aborted.
    const ac = new AbortController();
    cam.attach(port2, ac.signal);
    expect(cam.active).toBe(port2);
    cam.resetView();
    expect(port2.resetView).toHaveBeenCalledTimes(1);
    expect(port1.resetView).toHaveBeenCalledTimes(1);

    ac.abort();
    expect(cam.active).toBe(port1);

    detach1();
    expect(cam.attached).toBe(false);
  });

  it("tells where the camera of the active port is, if that port knows", () => {
    const pose: CameraPose = {
      position: [0, 0, 10],
      direction: [0, 0, -1],
      right: [1, 0, 0],
      up: [0, 1, 0],
      fov: 45,
      viewProjection: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    };
    const cam = new CameraBridge();
    expect(cam.pose()).toBeNull();
    const headless = { focusOn: () => {}, resetView: () => {} };
    cam.attach(headless);
    expect(cam.pose()).toBeNull();
    const detach = cam.attach({ ...headless, pose: () => pose });
    expect(cam.pose()).toBe(pose);
    detach();
    expect(cam.pose()).toBeNull();
  });

  it("attaches and swaps ViewportRenderer, forwards its CameraPort, and disposes cleanly", () => {
    const scene = new EditorScene<"top", string>();
    const events: string[] = [];
    const camPort: CameraPort<"top", string> = {
      focusOn: vi.fn(),
      resetView: vi.fn(),
    };

    const r1: ViewportRenderer<"top", string> = {
      id: "r1",
      camera: camPort,
      attach: (s) => {
        expect(s).toBe(scene);
        events.push("r1:attach");
        return () => events.push("r1:detach");
      },
      dispose: () => events.push("r1:dispose"),
    };
    const r2: ViewportRenderer<"top", string> = {
      id: "r2",
      attach: () => {
        events.push("r2:attach");
        return () => events.push("r2:detach");
      },
      dispose: () => events.push("r2:dispose"),
    };

    const m1 = 1 as unknown as MeshHandle;
    scene.cleanup.trackMesh(m1, () => events.push("mesh:1"));
    scene.cleanup.trackOverlay(() => events.push("overlay:1"), { meshes: [m1] });

    scene.attach(r1);
    expect(scene.attached).toBe(true);
    expect(scene.renderer).toBe(r1);
    expect(scene.camera.active).toBe(camPort);

    // Replacing r1 detaches and disposes r1 (and its camera port) before attaching r2.
    const ac = new AbortController();
    scene.attach(r2, ac.signal);
    expect(scene.renderer).toBe(r2);
    expect(scene.camera.attached).toBe(false);
    expect(events).toEqual(["r1:attach", "r1:detach", "r1:dispose", "r2:attach"]);

    ac.abort();
    expect(scene.attached).toBe(false);
    expect(events).toEqual(["r1:attach", "r1:detach", "r1:dispose", "r2:attach", "r2:detach", "r2:dispose"]);

    scene.dispose();
    expect(scene.cleanup.disposed).toBe(true);
    expect(events.slice(-2)).toEqual(["overlay:1", "mesh:1"]);
  });
});

describe("PointerRouter", () => {
  it("asks the first enabled handler that takes a sample, supports AbortSignal and drag listeners", () => {
    const router = new PointerRouter();
    let cutting = false;

    const below = vi.fn(() => true);
    const cut = vi.fn(() => true);
    const ac = new AbortController();

    router.register({ id: "below", layer: "default", onPointer: below });
    router.register({ id: "cut", layer: "modal", enabled: () => cutting, onPointer: cut }, ac.signal);

    expect(router.dispatch(SAMPLE)).toBe(true);
    expect(below).toHaveBeenCalledTimes(1);
    expect(cut).toHaveBeenCalledTimes(0);

    cutting = true;
    expect(router.dispatch(SAMPLE)).toBe(true);
    expect(below).toHaveBeenCalledTimes(1);
    expect(cut).toHaveBeenCalledTimes(1);

    // Aborting takes the handler away.
    ac.abort();
    expect(router.dispatch(SAMPLE)).toBe(true);
    expect(below).toHaveBeenCalledTimes(2);
    expect(cut).toHaveBeenCalledTimes(1);

    // Drag notifications
    const drags: boolean[] = [];
    const dragAc = new AbortController();
    router.onDragChange((d) => drags.push(d), dragAc.signal);
    router.setDragging(true);
    router.setDragging(true); // duplicate ignored
    router.setDragging(false);
    dragAc.abort();
    router.setDragging(true);
    expect(drags).toEqual([true, false]);

    router.dispose();
    expect(router.dispatch(SAMPLE)).toBe(false);
  });

  it("supports layered priority dispatch, sync/async capture with NavigationLock, and tap/wheel/contextmenu", () => {
    let active: "sculpt" | "pick" | null = null;
    const lock = new NavigationLock();
    const router = new PointerRouter(lock);

    const log: string[] = [];
    const captures: (PointerCaptureInfo | null)[] = [];
    router.onCaptureChange((c) => captures.push(c));

    // Default layer (mesh selection)
    router.register({
      id: "default-select",
      layer: "default",
      onTap: () => {
        log.push("default:tap");
        return true;
      },
      onContextMenu: () => {
        log.push("default:contextmenu");
        return true;
      },
    });

    // Handle layer (3D gizmo / section handle: only captures on hit x < 50)
    router.register({
      id: "section-handle",
      layer: "handle",
      onPointer: (s, ctx) => {
        if (s.phase === "down" && s.clientX < 50) {
          log.push("handle:down-capture");
          return "capture";
        }
        if (ctx.isCaptured && (s.phase === "move" || s.phase === "up")) {
          log.push(`handle:${s.phase}`);
          return "consume";
        }
        return "pass";
      },
      onCaptureLost: (reason) => {
        log.push(`handle:lost:${reason}`);
      },
    });

    // Modal layer (only while picking)
    router.register({
      id: "pick-tool",
      layer: "modal",
      enabled: () => active === "pick",
      onTap: () => {
        log.push("modal:pick-tap");
        return true;
      },
    });

    // 1. Synchronous handle capture locks navigation, routes move/up exclusively, suppresses tap.
    expect(router.dispatchPointer({ ...SAMPLE, phase: "down", pointerId: 1, clientX: 20 })).toBe("capture");
    expect(lock.locked).toBe(true);
    expect(lock.reasons).toEqual(["pointer:section-handle"]);
    expect(router.activeCapture).toEqual({ pointerId: 1, handlerId: "section-handle", deferred: false });
    expect(router.isTapSuppressed(1)).toBe(true);

    expect(router.dispatchPointer({ ...SAMPLE, phase: "move", pointerId: 1, clientX: 80 })).toBe("consume");
    expect(router.dispatchPointer({ ...SAMPLE, phase: "up", pointerId: 1, clientX: 80 })).toBe("consume");
    expect(lock.locked).toBe(false);
    expect(router.activeCapture).toBeNull();
    // Suppressed tap does not fire default tap.
    expect(router.dispatchTap({ clientX: 80, clientY: 34, downX: 20, downY: 34, button: 0, shiftKey: false, pointerType: "mouse", pointerId: 1 })).toBe(false);

    // 2. Miss on handle (clientX >= 50) passes down and fires default tap when idle, modal tap while picking.
    expect(router.dispatchPointer({ ...SAMPLE, phase: "down", pointerId: 2, clientX: 100 })).toBe("pass");
    expect(router.dispatchPointer({ ...SAMPLE, phase: "up", pointerId: 2, clientX: 100 })).toBe("pass");
    expect(router.dispatchTap({ clientX: 100, clientY: 34, downX: 100, downY: 34, button: 0, shiftKey: false, pointerType: "mouse", pointerId: 2 })).toBe(true);

    active = "pick";
    expect(router.dispatchTap({ clientX: 100, clientY: 34, downX: 100, downY: 34, button: 0, shiftKey: false, pointerType: "mouse", pointerId: 3 })).toBe(true);
    expect(router.dispatchContextMenu({ clientX: 100, clientY: 34, shiftKey: false })).toBe(true);

    expect(log).toEqual([
      "handle:down-capture",
      "handle:move",
      "handle:up",
      "default:tap",
      "modal:pick-tap",
      "default:contextmenu",
    ]);

    // 3. Deferred async claimCapture (simulating Worker BVH raycast for Sculpt).
    active = "sculpt";
    let savedClaim: (() => boolean) | null = null;
    let savedActive: (() => boolean) | null = null;
    const sculptLog: string[] = [];
    const ac = new AbortController();
    router.register(
      {
        id: "sculpt",
        layer: "modal",
        enabled: () => active === "sculpt",
        onWheel: (w) => {
          if (!w.ctrlKey) return false;
          sculptLog.push(`wheel:${w.deltaY}`);
          return true;
        },
        onPointer: (s, ctx) => {
          if (s.phase === "down") {
            savedClaim = ctx.claimCapture;
            savedActive = ctx.isPointerActive;
            return "pass";
          }
          if (ctx.isCaptured) {
            sculptLog.push(`sculpt:${s.phase}`);
            return "consume";
          }
          return "pass";
        },
        onCaptureLost: (reason) => {
          sculptLog.push(`sculpt:lost:${reason}`);
        },
      },
      ac.signal,
    );

    expect(router.dispatchWheel({ clientX: 0, clientY: 0, deltaX: 0, deltaY: -10, ctrlKey: true, shiftKey: false, altKey: false, metaKey: false })).toBe(true);
    expect(router.dispatchWheel({ clientX: 0, clientY: 0, deltaX: 0, deltaY: -10, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false })).toBe(false);

    expect(router.dispatchPointer({ ...SAMPLE, phase: "down", pointerId: 7, clientX: 120 })).toBe("pass");
    expect(lock.locked).toBe(false);
    expect(savedActive!()).toBe(true);
    expect(savedClaim!()).toBe(true);
    expect(lock.locked).toBe(true);
    expect(router.activeCapture).toEqual({ pointerId: 7, handlerId: "sculpt", deferred: true });

    // Multi-touch cancels active capture and unlocks navigation.
    router.cancelActiveCapture("multitouch");
    expect(lock.locked).toBe(false);
    expect(router.activeCapture).toBeNull();

    // Claiming after pointerup fails safely.
    expect(router.dispatchPointer({ ...SAMPLE, phase: "up", pointerId: 7, clientX: 120 })).toBe("pass");
    expect(savedActive!()).toBe(false);
    expect(savedClaim!()).toBe(false);

    expect(sculptLog).toEqual(["wheel:-10", "sculpt:lost:multitouch"]);
    expect(captures.some((c) => c?.handlerId === "sculpt" && c.deferred)).toBe(true);

    ac.abort();
    router.dispose();
    lock.dispose();
  });
});

describe("NavigationLock", () => {
  it("ref-counts concurrent locks, auto-releases on AbortSignal, and syncs CameraBridge", () => {
    const cam = new CameraBridge();
    const states: boolean[] = [];
    const port: CameraPort = {
      focusOn: vi.fn(),
      resetView: vi.fn(),
      setNavigationEnabled: (enabled) => states.push(enabled),
    };

    cam.attach(port);
    expect(states).toEqual([true]);

    const releaseGizmo = cam.lockNavigation("gizmo");
    const ac = new AbortController();
    cam.lockNavigation("sculpt", ac.signal);

    expect(cam.navigationLocked).toBe(true);
    expect(cam.navigationLock.lockCount).toBe(2);
    expect(cam.navigationLock.reasons).toEqual(["gizmo", "sculpt"]);
    expect(states).toEqual([true, false]);

    // Releasing first token keeps navigation locked while second remains.
    releaseGizmo();
    releaseGizmo(); // idempotent
    expect(cam.navigationLocked).toBe(true);
    expect(states).toEqual([true, false]);

    // Aborting second token unlocks navigation.
    ac.abort();
    expect(cam.navigationLocked).toBe(false);
    expect(states).toEqual([true, false, true]);

    // Dispose unlocks cleanly.
    cam.lockNavigation("drag");
    expect(cam.navigationLocked).toBe(true);
    cam.dispose();
    expect(cam.navigationLocked).toBe(false);
  });
});

describe("EditorCore", () => {
  it("allows implementing EditorCore with custom state, tools, and camera types", () => {
    type MyTools = { measure: "ruler" | "angle" };
    class MinimalEditor implements EditorCore<{ unit: string }, MyTools> {
      readonly store = {} as SceneStore;
      readonly transactions = new TransactionManager({ host: this.store });
      readonly state = { unit: "mm" };
      readonly pointer = new PointerRouter();
      readonly scene = new EditorScene();
      readonly toolbox = new ToolBox<MyTools>({ pointer: this.pointer });
      readonly #ac = new AbortController();

      get lifetime(): AbortSignal {
        return this.#ac.signal;
      }
      get disposed(): boolean {
        return this.#ac.signal.aborted;
      }
      select(): void {}
      clearSelection(): void {}
      openTool<K extends keyof MyTools>(tool: K, subTool?: MyTools[K] | null): void {
        this.toolbox.open(tool, subTool);
      }
      closeTool(): void {
        this.toolbox.close();
      }
      undo(): void {}
      redo(): void {}
      onDispose(cleanup: () => void): void {
        this.#ac.signal.addEventListener("abort", cleanup, { once: true });
      }
      dispose(): void {
        this.toolbox.dispose();
        this.#ac.abort();
        this.scene.dispose();
        this.pointer.dispose();
      }
    }

    const ed = new MinimalEditor();
    const core: EditorCore<{ unit: string }, MyTools> = ed;
    core.openTool("measure", "ruler");
    expect(core.toolbox.getSnapshot()).toEqual({ tool: "measure", subTool: "ruler" });
    core.dispose();
    expect(core.disposed).toBe(true);
    expect(core.lifetime.aborted).toBe(true);
    expect(core.toolbox.getSnapshot()).toEqual({ tool: null, subTool: null });
  });

  it("opens tools on the editor's pointer, and closes them before it is disposed", () => {
    const log: string[] = [];
    class Draw extends Tool {
      readonly id = "draw";
      override readonly input = {
        onPointer: () => {
          log.push("draw:pointer");
          return true;
        },
      };
      override onClose(): void {
        log.push("draw:close");
      }
    }
    class TestEditor extends BaseEditorCore<null, { draw: never; panel: never }> {
      readonly state = null;
      select(): void {}
      clearSelection(): void {}
      protected override onBeforeDispose(): void {
        log.push("beforeDispose");
      }
    }
    const store = { cancelStep: () => {}, getSnapshot: () => ({ selection: null }) } as unknown as SceneStore;
    const ed = new TestEditor({ store });
    ed.toolbox.add(new Draw({}));
    ed.openTool("draw");
    expect(ed.pointer.dispatch(SAMPLE)).toBe(true);
    ed.closeTool();
    expect(ed.pointer.dispatch(SAMPLE)).toBe(false);
    ed.openTool("draw");
    ed.dispose();
    expect(log).toEqual(["draw:pointer", "draw:close", "draw:close", "beforeDispose"]);
  });

  it("lets the open tool keep what it is in the middle of, also when the editor is disposed", () => {
    const calls: string[] = [];
    const store = {
      getSnapshot: () => ({ selection: null }),
      beginStep: () => calls.push("begin"),
      endStep: () => calls.push("end"),
      cancelStep: () => calls.push("cancel"),
    } as unknown as SceneStore;
    class TestEditor extends BaseEditorCore<null, { draw: never }> {
      readonly state = null;
      select(): void {}
      clearSelection(): void {}
    }
    for (const leave of ["closeTool", "dispose"] as const) {
      const ed = new TestEditor({ store });
      class Draw extends Tool {
        readonly id = "draw";
        readonly stroke = ed.transactions.begin({ label: "Stroke" });
        override onClose(): void {
          void this.stroke?.commit();
        }
      }
      ed.toolbox.add(new Draw({}));
      ed.openTool("draw");
      ed[leave]();
      expect(calls.splice(0), leave).toEqual(["begin", "end"]);
    }
  });

  it("provides BaseEditorCore with navigation lock wiring, command registry, busy/stroke-guarded undo/redo, and ordered idempotent disposal", async () => {
    const meshA = 42 as unknown as MeshHandle;
    const storeCalls: string[] = [];
    const mockStore = {
      getSnapshot: () => ({ selection: meshA }),
      beginStep: () => storeCalls.push("begin"),
      endStep: () => {
        storeCalls.push("end");
        return true;
      },
      cancelStep: () => storeCalls.push("cancel"),
      recordEntry: () => storeCalls.push("entry"),
      undo: () => storeCalls.push("undo"),
      redo: () => storeCalls.push("redo"),
    } as unknown as SceneStore;

    const events: string[] = [];
    class TestEditor extends BaseEditorCore<null> {
      readonly state = null;

      select(): void {}
      clearSelection(): void {}
      protected override onBeforeDispose(): void {
        events.push(`beforeDispose:aborted=${this.lifetime.aborted}`);
      }
    }

    const ed = new TestEditor({ store: mockStore });

    // Navigation lock is automatically attached to scene.camera.navigationLock.
    ed.pointer.register({
      id: "lock-test",
      layer: "handle",
      onPointer: (s) => (s.phase === "down" ? "capture" : "consume"),
    });
    expect(ed.scene.camera.navigationLocked).toBe(false);
    expect(ed.pointer.dispatchPointer({ ...SAMPLE, phase: "down", pointerId: 1 })).toBe("capture");
    expect(ed.scene.camera.navigationLocked).toBe(true);
    ed.pointer.dispatchPointer({ ...SAMPLE, phase: "up", pointerId: 1 });
    expect(ed.scene.camera.navigationLocked).toBe(false);

    // Exposes selectedMesh, busy, lifetime, disposed.
    expect(ed.selectedMesh).toBe(meshA);
    expect(ed.busy).toBe(false);
    expect(ed.disposed).toBe(false);
    expect(ed.lifetime.aborted).toBe(false);

    // Command registry with AbortSignal.
    const cmdAc = new AbortController();
    const cmdA: EditorCommand<[], void> = {
      id: "a",
      label: "A",
      canExecute: () => true,
      execute: () => {},
    };
    const cmdB: EditorCommand<[], void> = {
      id: "b",
      label: "B",
      canExecute: () => true,
      execute: () => {},
    };
    ed.registerCommand(cmdA);
    ed.registerCommand(cmdB, cmdAc.signal);
    expect(ed.getCommand("a")).toBe(cmdA);
    expect(ed.getCommand("b")).toBe(cmdB);
    cmdAc.abort();
    expect(ed.getCommand("b")).toBeUndefined();
    expect(ed.getCommand("a")).toBe(cmdA);

    ed.undo();
    ed.redo();
    expect(storeCalls).toEqual(["undo", "redo"]);

    // Guarded when runner is busy.
    storeCalls.length = 0;
    ed.runner.runSync({ label: "BusyOp" }, () => {
      expect(ed.busy).toBe(true);
      ed.undo();
      ed.redo();
    });
    expect(storeCalls).toEqual(["begin", "end"]);

    // Disposal order: onBeforeDispose (before lifetime abort) -> lifetime abort -> reverse cleanups -> commands cleared.
    ed.lifetime.addEventListener("abort", () => events.push("lifetime:abort"));
    ed.onDispose(() => events.push("cleanup:1"));
    ed.onDispose(() => events.push("cleanup:2"));

    ed.dispose();
    ed.dispose(); // idempotent

    expect(ed.disposed).toBe(true);
    expect(ed.lifetime.aborted).toBe(true);
    expect(ed.getCommand("a")).toBeUndefined();
    expect(events).toEqual([
      "beforeDispose:aborted=false",
      "lifetime:abort",
      "cleanup:2",
      "cleanup:1",
    ]);
  });

  it("undoes and redoes in turn with the transactions, and cancels them on dispose", async () => {
    const calls: string[] = [];
    const store = {
      getSnapshot: () => ({ selection: null }),
      beginStep: (meta?: { label?: string }) => calls.push(`begin ${meta?.label}`),
      endStep: () => calls.push("end"),
      cancelStep: () => calls.push("cancel"),
      undo: () => calls.push("undo"),
      redo: () => calls.push("redo"),
    } as unknown as SceneStore;
    class TestEditor extends BaseEditorCore<null> {
      readonly state = null;
      select(): void {}
      clearSelection(): void {}
    }
    const onAfterCancel = vi.fn();
    const ed = new TestEditor({ store, onAfterCancel });

    const stroke = ed.transactions.begin({ label: "Stroke" });
    ed.undo();
    expect(calls).toEqual(["begin Stroke"]);
    let land!: () => void;
    void stroke?.commit(new Promise<void>((resolve) => {
      land = resolve;
    }));
    ed.undo();
    ed.redo();
    const next = ed.transactions.begin({ label: "Next" });
    expect(calls).toEqual(["begin Stroke"]);
    land();
    await next?.ready;
    expect(calls).toEqual(["begin Stroke", "end", "undo", "redo", "begin Next"]);

    ed.dispose();
    expect(calls.at(-1)).toBe("cancel");
    expect(onAfterCancel).toHaveBeenCalledTimes(1);
    ed.undo();
    expect(calls.at(-1)).toBe("cancel");
  });

  it("lets the application refuse a change, of a tool or of a command", () => {
    const calls: string[] = [];
    const store = {
      getSnapshot: () => ({ selection: null }),
      beginStep: (meta?: { label?: string }) => calls.push(`begin ${meta?.label}`),
      endStep: () => calls.push("end"),
      cancelStep: () => calls.push("cancel"),
    } as unknown as SceneStore;
    class TestEditor extends BaseEditorCore<null> {
      readonly state = null;
      select(): void {}
      clearSelection(): void {}
    }
    const ed = new TestEditor({ store, mayEdit: ({ label }) => label !== "Refused" });
    expect(ed.transactions.begin({ label: "Refused" })).toBeNull();
    expect(ed.runner.runSync({ label: "Refused" }, () => "ran")).toBeUndefined();
    expect(ed.runner.runSync({ label: "Rename" }, () => "ran")).toBe("ran");
    expect(calls).toEqual(["begin Rename", "end"]);
    ed.dispose();
  });

  it("ignores forged transactions and lifetime keys in untyped runnerOptions", () => {
    const storeCalls: string[] = [];
    const mockStore = {
      getSnapshot: () => ({ selection: null }),
      beginStep: () => storeCalls.push("begin"),
      endStep: () => {
        storeCalls.push("end");
        return true;
      },
      cancelStep: () => storeCalls.push("cancel"),
      recordEntry: () => storeCalls.push("entry"),
      undo: () => storeCalls.push("undo"),
      redo: () => storeCalls.push("redo"),
    } as unknown as SceneStore;

    class TestEditor extends BaseEditorCore<null> {
      readonly state = null;
      select(): void {}
      clearSelection(): void {}
    }

    const fakeHostCalls: string[] = [];
    const fakeHost = {
      beginStep: () => fakeHostCalls.push("fake:begin"),
      endStep: () => {
        fakeHostCalls.push("fake:end");
        return true;
      },
      cancelStep: () => fakeHostCalls.push("fake:cancel"),
      recordEntry: () => fakeHostCalls.push("fake:entry"),
    };
    const fakeAc = new AbortController();
    const forgedEd = new TestEditor({
      store: mockStore,
      runnerOptions: {
        transactions: new TransactionManager({ host: fakeHost }),
        lifetime: fakeAc.signal,
      } as unknown as Omit<CommandRunnerOptions, "transactions" | "lifetime">,
    });

    const forgedRuns = vi.fn();
    forgedEd.runner.runSync({ label: "RealHostOp" }, forgedRuns);
    expect(storeCalls).toEqual(["begin", "end"]);
    expect(fakeHostCalls).toEqual([]);

    fakeAc.abort();
    forgedEd.runner.runSync({ label: "AfterFakeAbort" }, forgedRuns);
    expect(forgedRuns).toHaveBeenCalledTimes(2);
    expect(storeCalls).toEqual(["begin", "end", "begin", "end"]);
    expect(fakeHostCalls).toEqual([]);
    forgedEd.dispose();
  });
});

describe("fast-mesh-wasm/editor package", () => {
  it("exports ./editor free of React, DOM, three.js, and WebAssembly glue", () => {
    const dist = new URL("../dist/", import.meta.url);
    expect(existsSync(new URL("editor.js", dist))).toBe(true);
    expect(existsSync(new URL("editor.d.ts", dist))).toBe(true);

    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    expect(pkg.exports["./editor"]).toEqual({ types: "./dist/editor.d.ts", default: "./dist/editor.js" });

    const graph = (file: string, seen = new Set<string>()): Set<string> => {
      if (seen.has(file)) {
        return seen;
      }
      seen.add(file);
      const src = readFileSync(new URL(file, dist), "utf8");
      for (const m of src.matchAll(/(?:import|export)\s[^"']*?from\s*["']([^"']+)["']|import\s*["']([^"']+)["']/g)) {
        const spec = m[1] ?? m[2];
        if (spec.startsWith("./")) {
          graph(new URL(spec, new URL(file, dist)).href.slice(dist.href.length), seen);
        } else {
          seen.add(spec);
        }
      }
      return seen;
    };

    const files = [...graph("editor.js")];
    expect(files.filter((f) => /react|three|fast_mesh_wasm\.js|^wasm\//.test(f))).toEqual([]);
    for (const f of files.filter((f) => f.endsWith(".js"))) {
      expect(readFileSync(new URL(f, dist), "utf8"), f).not.toMatch(/\bimport\(/);
    }
  });
});
