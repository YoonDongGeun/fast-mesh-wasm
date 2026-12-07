// Unit tests for the headless EditorCore architecture:
// - SceneResources deterministic LIFO overlay-before-model disposal
// - EditorCamera & EditorScene renderer attachment/detachment
// - EditorInput exclusive pointer dispatch, drag listeners, and afterStroke
// - ToolRegistry & ToolSession open/switch/cancel/dispose + AbortSignal
// - EditorCore full lifecycle cascade (`dispose()`)
// - ThreeRendererAdapter integration with EditorScene
import { init, type MeshHandle, Scene } from "fast-mesh-wasm";
import { createSceneStore } from "fast-mesh-wasm/store";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { AppState } from "../src/app/state/app-state";
import {
  type CameraViewport,
  EditorCamera,
  EditorCore,
  type EditorRenderer,
  SceneResources,
  type ToolDefinition,
} from "../src/editor-core";
import { ThreeRendererAdapter } from "../src/viewport/ux/three-renderer-adapter";
import { setDragging } from "../src/viewport/ux/view";

const TRI_POS = new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
const TRI_IDX = new Uint32Array([0, 1, 2]);

beforeAll(async () => {
  await init();
});

function makeCore() {
  const scene = new Scene();
  const store = createSceneStore(scene);
  const state = new AppState();
  const editor = new EditorCore({ store, state });
  return { scene, store, state, editor };
}

describe("SceneResources", () => {
  it("releases dependent overlays in reverse (LIFO) order BEFORE the model itself", () => {
    const res = new SceneResources();
    const m1 = 1 as unknown as MeshHandle;
    const order: string[] = [];

    res.ownModel(m1, () => order.push("model:1"));
    res.own(() => order.push("overlay:A"), { meshes: [m1] });
    res.own(() => order.push("overlay:B"), { meshes: [m1] });

    expect(res.modelCount).toBe(1);
    expect(res.overlayCount).toBe(2);

    res.releaseModel(m1);

    expect(order).toEqual(["overlay:B", "overlay:A", "model:1"]);
    expect(res.modelCount).toBe(0);
    expect(res.overlayCount).toBe(0);
  });

  it("auto-releases signal-bound overlays when AbortSignal fires and diffs live meshes in retainModels", () => {
    const res = new SceneResources();
    const m1 = 10 as unknown as MeshHandle;
    const m2 = 20 as unknown as MeshHandle;
    const ac = new AbortController();
    const events: string[] = [];

    res.ownModel(m1, () => events.push("m1"));
    res.ownModel(m2, () => events.push("m2"));
    res.own(() => events.push("tool-overlay"), { meshes: [m1], signal: ac.signal });

    ac.abort();
    expect(events).toEqual(["tool-overlay"]);
    expect(res.overlayCount).toBe(0);

    res.retainModels([m1]);
    expect(events).toEqual(["tool-overlay", "m2"]);
    expect(res.modelCount).toBe(1);

    res.dispose();
    expect(events).toEqual(["tool-overlay", "m2", "m1"]);
    expect(res.disposed).toBe(true);
  });
});

describe("EditorCamera & EditorScene", () => {
  it("forwards commands to the latest attached CameraViewport and cleanly detaches", () => {
    const cam = new EditorCamera();
    const m1 = 1 as unknown as MeshHandle;
    const vp: CameraViewport = {
      focusOn: vi.fn(),
      resetView: vi.fn(),
      requestPreset: vi.fn(),
    };

    // Headless no-op before attach
    cam.focusOn(m1);
    expect(cam.attached).toBe(false);

    const detach = cam.attach(vp);
    expect(cam.attached).toBe(true);
    cam.focusOn(m1);
    cam.resetView();
    cam.requestPreset?.("top");

    expect(vp.focusOn).toHaveBeenCalledWith(m1, undefined);
    expect(vp.resetView).toHaveBeenCalledTimes(1);
    expect(vp.requestPreset).toHaveBeenCalledWith("top");

    detach();
    expect(cam.attached).toBe(false);
  });
});

describe("EditorCore lifecycle, ToolSession, EditorInput, and Renderer attachment", () => {
  it("manages ToolSession open/switch/cancel/dispose with fresh toolLifetime AbortSignals", () => {
    const { editor, state } = makeCore();
    const log: string[] = [];
    let activeSignal: AbortSignal | null = null;

    const customDef: ToolDefinition = {
      id: "offset",
      selection: "single",
      open: ({ signal, resources }) => {
        activeSignal = signal;
        log.push("open:offset");
        resources.own(() => log.push("res:offset"), { signal });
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
    expect(editor.scene.resources.overlayCount).toBe(1);

    editor.cancelTool();
    expect(state.getSnapshot().activeTool).toBeNull();
    expect(editor.tools.activeId).toBeNull();
    expect(activeSignal!.aborted).toBe(true);
    expect(editor.scene.resources.overlayCount).toBe(0);
    expect(log).toEqual(["open:offset", "cancel:offset", "dispose:offset", "res:offset"]);

    editor.dispose();
  });

  it("syncs selection across SceneStore and AppState.multi and routes pointers only to active owner", () => {
    const { editor, store, state } = makeCore();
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
    editor.input.bindPointer(null, idleHandler);
    editor.input.bindPointer("segmentCut", segHandler);

    const sample = { phase: "down" as const, clientX: 10, clientY: 20, button: 0, shiftKey: false, pointerType: "mouse" };
    expect(editor.input.dispatchPointer(sample)).toBe(true);
    expect(idleHandler).toHaveBeenCalledTimes(1);
    expect(segHandler).toHaveBeenCalledTimes(0);

    state.patchSegmentCut({ armed: true });
    expect(editor.input.activeOwner).toBe("segmentCut");
    expect(editor.input.dispatchPointer(sample)).toBe(true);
    expect(idleHandler).toHaveBeenCalledTimes(1);
    expect(segHandler).toHaveBeenCalledTimes(1);

    expect(editor.input.dismiss()).toBe(true);
    expect(editor.input.activeOwner).toBeNull();

    editor.dispose();
  });

  it("queues history actions in afterStroke until strokeLanding resolves and ignores while stroking", async () => {
    const { editor } = makeCore();
    const ran = vi.fn();

    editor.input.setStroking(true, null);
    editor.input.afterStroke(ran);
    expect(ran).not.toHaveBeenCalled();

    let finishStroke!: () => void;
    const landing = new Promise<void>((resolve) => {
      finishStroke = resolve;
    });
    editor.input.setStroking(false, landing);
    editor.input.afterStroke(ran);
    expect(ran).not.toHaveBeenCalled();

    finishStroke();
    await Promise.resolve();
    await Promise.resolve();
    expect(ran).toHaveBeenCalledTimes(1);

    editor.dispose();
  });

  it("aborts lifetime, detaches renderer, releases SceneResources, and runs onDispose on editor.dispose()", () => {
    const { editor, store, state } = makeCore();
    const events: string[] = [];

    const m1 = store.addMesh(TRI_POS, TRI_IDX);
    state.listMesh(m1, { name: "Mesh1", triangles: 1, center: [0, 0, 0], radius: 1 });
    editor.scene.resources.ownModel(m1, () => events.push("model:released"));
    editor.scene.resources.own(() => events.push("overlay:released"), { meshes: [m1] });

    const renderer: EditorRenderer = {
      id: "mock",
      attach: () => () => events.push("renderer:detached"),
      dispose: () => events.push("renderer:disposed"),
    };
    editor.scene.attach(renderer);
    editor.onDispose(() => events.push("custom:cleanup"));

    expect(editor.lifetime.aborted).toBe(false);
    expect(editor.scene.attached).toBe(true);

    editor.dispose();

    expect(editor.disposed).toBe(true);
    expect(editor.lifetime.aborted).toBe(true);
    expect(editor.scene.attached).toBe(false);
    expect(events).toContain("custom:cleanup");
    expect(events).toContain("renderer:detached");
    expect(events).toContain("renderer:disposed");
    expect(events.indexOf("overlay:released")).toBeLessThan(events.indexOf("model:released"));
  });

  it("connects ThreeRendererAdapter to EditorScene and bridges view dragging state into EditorInput", () => {
    const { editor, state } = makeCore();
    const adapter = new ThreeRendererAdapter({ app: state, editor });
    const detach = editor.scene.attach(adapter);

    expect(editor.scene.renderer).toBe(adapter);
    setDragging(true);
    expect(editor.input.dragging).toBe(true);
    setDragging(false);
    expect(editor.input.dragging).toBe(false);

    detach();
    expect(editor.scene.attached).toBe(false);
    editor.dispose();
  });
});
