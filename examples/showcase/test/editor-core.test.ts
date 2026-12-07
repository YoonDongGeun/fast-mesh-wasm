// Unit tests for the headless Editor architecture:
// - CleanupRegistry deterministic reverse-order overlay-before-mesh disposal
// - CameraBridge & ViewportBridge renderer attachment/detachment
// - PointerRouter exclusive pointer dispatch, drag listeners, and afterStroke
// - ToolManager & ToolSession open/switch/cancel/dispose + AbortSignal
// - Editor full lifecycle teardown (`dispose()`)
// - ThreeViewportAdapter integration with ViewportBridge
import { init, type MeshHandle, Scene } from "fast-mesh-wasm";
import { createSceneStore } from "fast-mesh-wasm/store";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { AppState } from "../src/app/state/app-state";
import {
  CameraBridge,
  type CameraPort,
  CleanupRegistry,
  Editor,
  type ToolDefinition,
  type ViewportRenderer,
} from "../src/editor-core";
import { ThreeViewportAdapter } from "../src/viewport/ux/three-viewport-adapter";
import { setDragging } from "../src/viewport/ux/view";

const TRI_POS = new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
const TRI_IDX = new Uint32Array([0, 1, 2]);

beforeAll(async () => {
  await init();
});

function makeEditor() {
  const scene = new Scene();
  const store = createSceneStore(scene);
  const state = new AppState();
  const editor = new Editor({ store, state });
  return { scene, store, state, editor };
}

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

  it("auto-releases signal-bound overlays on AbortSignal and diffs live meshes in syncLiveMeshes", () => {
    const cleanup = new CleanupRegistry();
    const m1 = 10 as unknown as MeshHandle;
    const m2 = 20 as unknown as MeshHandle;
    const ac = new AbortController();
    const events: string[] = [];

    cleanup.trackMesh(m1, () => events.push("m1"));
    cleanup.trackMesh(m2, () => events.push("m2"));
    cleanup.trackOverlay(() => events.push("tool-overlay"), { meshes: [m1], signal: ac.signal });

    ac.abort();
    expect(events).toEqual(["tool-overlay"]);
    expect(cleanup.overlayCount).toBe(0);

    cleanup.syncLiveMeshes([m1]);
    expect(events).toEqual(["tool-overlay", "m2"]);
    expect(cleanup.meshCount).toBe(1);

    cleanup.dispose();
    expect(events).toEqual(["tool-overlay", "m2", "m1"]);
    expect(cleanup.disposed).toBe(true);
  });
});

describe("CameraBridge", () => {
  it("forwards commands to the latest attached CameraPort and cleanly detaches", () => {
    const cam = new CameraBridge();
    const m1 = 1 as unknown as MeshHandle;
    const port: CameraPort = {
      focusOn: vi.fn(),
      resetView: vi.fn(),
      requestPreset: vi.fn(),
    };

    cam.focusOn(m1);
    expect(cam.attached).toBe(false);

    const detach = cam.attach(port);
    expect(cam.attached).toBe(true);
    cam.focusOn(m1);
    cam.resetView();
    cam.requestPreset?.("top");

    expect(port.focusOn).toHaveBeenCalledWith(m1, undefined);
    expect(port.resetView).toHaveBeenCalledTimes(1);
    expect(port.requestPreset).toHaveBeenCalledWith("top");

    detach();
    expect(cam.attached).toBe(false);
  });
});

describe("Editor lifecycle, ToolManager, PointerRouter, and ViewportBridge", () => {
  it("manages ToolSession open/cancel/dispose with fresh AbortSignals", () => {
    const { editor, state } = makeEditor();
    const log: string[] = [];
    let activeSignal: AbortSignal | null = null;

    const customDef: ToolDefinition = {
      id: "offset",
      selection: "single",
      open: ({ signal, cleanup }) => {
        activeSignal = signal;
        log.push("open:offset");
        cleanup.trackOverlay(() => log.push("res:offset"), { signal });
        return {
          cancel: () => log.push("cancel:offset"),
          dispose: () => log.push("dispose:offset"),
        };
      },
    };
    editor.tools.register(customDef);

    editor.openTool("offset");
    expect(editor.tools.activeId).toBe("offset");
    expect(activeSignal).not.toBeNull();
    expect(activeSignal!.aborted).toBe(false);
    expect(editor.viewport.cleanup.overlayCount).toBe(1);

    editor.cancelTool();
    expect(state.getSnapshot().activeTool).toBeNull();
    expect(editor.tools.activeId).toBeNull();
    expect(activeSignal!.aborted).toBe(true);
    expect(editor.viewport.cleanup.overlayCount).toBe(0);
    expect(log).toEqual(["open:offset", "cancel:offset", "dispose:offset", "res:offset"]);

    editor.dispose();
  });

  it("syncs selection across SceneStore and AppState.multi and routes pointers only to active owner", () => {
    const { editor, store, state } = makeEditor();
    const m1 = store.addMesh(TRI_POS, TRI_IDX);
    const m2 = store.addMesh(TRI_POS, TRI_IDX);
    state.listMesh(m1, { name: "A", triangles: 1, center: [0, 0, 0], radius: 1 });
    state.listMesh(m2, { name: "B", triangles: 1, center: [0, 0, 0], radius: 1 });

    editor.select(m1, false);
    editor.select(m2, true);
    expect(store.getSnapshot().selection).toBe(m1);
    expect(state.getSnapshot().multi).toEqual([m1, m2]);

    const idleHandler = vi.fn(() => true);
    const segHandler = vi.fn(() => true);
    editor.pointer.bind(null, idleHandler);
    editor.pointer.bind("segmentCut", segHandler);

    const sample = { phase: "down" as const, clientX: 10, clientY: 20, button: 0, shiftKey: false, pointerType: "mouse" };
    expect(editor.pointer.dispatch(sample)).toBe(true);
    expect(idleHandler).toHaveBeenCalledTimes(1);
    expect(segHandler).toHaveBeenCalledTimes(0);

    state.patchSegmentCut({ armed: true });
    expect(editor.pointer.activeOwner).toBe("segmentCut");
    expect(editor.pointer.dispatch(sample)).toBe(true);
    expect(idleHandler).toHaveBeenCalledTimes(1);
    expect(segHandler).toHaveBeenCalledTimes(1);

    expect(editor.pointer.dismiss()).toBe(true);
    expect(editor.pointer.activeOwner).toBeNull();

    editor.dispose();
  });

  it("queues history actions in afterStroke until strokeLanding resolves and ignores while stroking", async () => {
    const { editor } = makeEditor();
    const ran = vi.fn();

    editor.pointer.setStroking(true, null);
    editor.pointer.afterStroke(ran);
    expect(ran).not.toHaveBeenCalled();

    let finishStroke!: () => void;
    const landing = new Promise<void>((resolve) => {
      finishStroke = resolve;
    });
    editor.pointer.setStroking(false, landing);
    editor.pointer.afterStroke(ran);
    expect(ran).not.toHaveBeenCalled();

    finishStroke();
    await Promise.resolve();
    await Promise.resolve();
    expect(ran).toHaveBeenCalledTimes(1);

    editor.dispose();
  });

  it("aborts lifetime, detaches renderer, runs CleanupRegistry, and calls onDispose on editor.dispose()", () => {
    const { editor, store, state } = makeEditor();
    const events: string[] = [];

    const m1 = store.addMesh(TRI_POS, TRI_IDX);
    state.listMesh(m1, { name: "Mesh1", triangles: 1, center: [0, 0, 0], radius: 1 });
    editor.viewport.cleanup.trackMesh(m1, () => events.push("mesh:released"));
    editor.viewport.cleanup.trackOverlay(() => events.push("overlay:released"), { meshes: [m1] });

    const renderer: ViewportRenderer = {
      id: "mock",
      attach: () => () => events.push("renderer:detached"),
      dispose: () => events.push("renderer:disposed"),
    };
    editor.viewport.attach(renderer);
    editor.onDispose(() => events.push("custom:cleanup"));

    expect(editor.lifetime.aborted).toBe(false);
    expect(editor.viewport.attached).toBe(true);

    editor.dispose();

    expect(editor.disposed).toBe(true);
    expect(editor.lifetime.aborted).toBe(true);
    expect(editor.viewport.attached).toBe(false);
    expect(events).toContain("custom:cleanup");
    expect(events).toContain("renderer:detached");
    expect(events).toContain("renderer:disposed");
    expect(events.indexOf("overlay:released")).toBeLessThan(events.indexOf("mesh:released"));
  });

  it("connects ThreeViewportAdapter to ViewportBridge and bridges dragging state into PointerRouter", () => {
    const { editor, state } = makeEditor();
    const adapter = new ThreeViewportAdapter({ app: state, editor });
    const detach = editor.viewport.attach(adapter);

    expect(editor.viewport.renderer).toBe(adapter);
    setDragging(true);
    expect(editor.pointer.dragging).toBe(true);
    setDragging(false);
    expect(editor.pointer.dragging).toBe(false);

    detach();
    expect(editor.viewport.attached).toBe(false);
    editor.dispose();
  });
});
