// Unit tests for the headless Editor architecture built on `fast-mesh-wasm/editor`:
// - CleanupRegistry deterministic reverse-order overlay-before-mesh disposal
// - CameraBridge & EditorScene renderer attachment/detachment
// - ShowcasePointerRouter exclusive pointer dispatch, drag listeners, and afterStroke
// - ToolManager & ToolSession open/switch/cancel/dispose + AbortSignal
// - Editor full lifecycle teardown (`dispose()`) & EditorCore interface conformance
// - ThreeViewportAdapter integration with EditorScene
import { init, type MeshHandle, Scene } from "fast-mesh-wasm";
import { createSceneStore } from "fast-mesh-wasm/store";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { ActiveToolId } from "../src/editor-core/state/types";
import type { CameraPreset, CameraStep } from "../src/editor-core/state/types";
import type { InteractionKind } from "../src/editor-core/interaction-controller";
import {
  BaseEditorCore,
  CameraBridge,
  type CameraPort,
  CleanupRegistry,
  Editor,
  type EditorCore,
  EditorView,
  HANDLE_INPUT_SLOTS,
  MODAL_INPUT_SLOTS,
  SCENE_INPUT_SLOTS,
  type ShowcaseToolDefinition,
  type ViewportRenderer,
} from "../src/editor-core";
import { ThreeViewportAdapter } from "../src/viewport/ux/three-viewport-adapter";

const TRI_POS = new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
const TRI_IDX = new Uint32Array([0, 1, 2]);

beforeAll(async () => {
  await init();
});

function makeEditor() {
  const scene = new Scene();
  const store = createSceneStore(scene);
  const editor = new Editor({ store });
  return { scene, store, state: editor.document, editor };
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
    const cam = new CameraBridge<CameraPreset, CameraStep>();
    const m1 = 1 as unknown as MeshHandle;
    const port: CameraPort<CameraPreset, CameraStep> = {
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
    cam.requestPreset("top");

    expect(port.focusOn).toHaveBeenCalledWith(m1, undefined);
    expect(port.resetView).toHaveBeenCalledTimes(1);
    expect(port.requestPreset).toHaveBeenCalledWith("top");

    detach();
    expect(cam.attached).toBe(false);
  });
});

describe("Editor lifecycle, ToolManager, PointerRouter, and EditorScene", () => {
  it("satisfies the official EditorCore interface from fast-mesh-wasm/editor", () => {
    const { editor } = makeEditor();
    const core: EditorCore<typeof editor.document, ActiveToolId, InteractionKind, CameraPreset, CameraStep> = editor;
    expect(core.store).toBe(editor.store);
    expect(core.state).toBe(editor.state);
    expect(core.scene).toBe(editor.scene);
    expect(core.pointer).toBe(editor.pointer);
    expect(core.tools).toBe(editor.tools);
    expect(core.disposed).toBe(false);
    core.dispose();
    expect(core.disposed).toBe(true);
  });

  it("manages ToolSession open/cancel/dispose with fresh AbortSignals", () => {
    const { editor, state } = makeEditor();
    const log: string[] = [];
    let activeSignal: AbortSignal | null = null;

    const customDef: ShowcaseToolDefinition = {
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
    expect(editor.scene.cleanup.overlayCount).toBe(1);

    editor.cancelTool();
    expect(editor.view.getSnapshot().activeTool).toBeNull();
    expect(editor.tools.activeId).toBeNull();
    expect(activeSignal!.aborted).toBe(true);
    expect(editor.scene.cleanup.overlayCount).toBe(0);
    expect(log).toEqual(["open:offset", "cancel:offset", "dispose:offset", "res:offset"]);

    editor.dispose();
  });

  it("syncs selection across SceneStore and EditorDocument.multi and routes pointers only to active owner", () => {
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

    editor.toolState.patchSegmentCut({ armed: true });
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
    editor.scene.cleanup.trackMesh(m1, () => events.push("mesh:released"));
    editor.scene.cleanup.trackOverlay(() => events.push("overlay:released"), { meshes: [m1] });

    const renderer: ViewportRenderer<CameraPreset, CameraStep> = {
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
    expect(events.indexOf("overlay:released")).toBeLessThan(events.indexOf("mesh:released"));
  });

  it("connects ThreeViewportAdapter to EditorScene and bridges dragging state into PointerRouter", () => {
    const { editor } = makeEditor();
    const adapter = new ThreeViewportAdapter({ editor });
    const detach = editor.scene.attach(adapter);

    expect(editor.scene.renderer).toBe(adapter);
    adapter.runtime.setDragging(true);
    expect(editor.pointer.dragging).toBe(true);
    adapter.runtime.setDragging(false);
    expect(editor.pointer.dragging).toBe(false);

    detach();
    expect(editor.scene.attached).toBe(false);
    editor.dispose();
  });

  it("clears planeCutPreview and segmentCut.armed cleanly via Editor.tools on switch, close, cancel, and dispose", () => {
    const { store, editor } = makeEditor();
    const { toolState, view } = editor;
    const mesh = store.addMesh(TRI_POS, TRI_IDX);

    // 1. Switching away from planeCut clears planeCutPreview.
    editor.openTool("planeCut");
    toolState.setPlaneCutPreview({ mesh, axis: "z", offset: 0.25, customNormal: [0, 0, 1] });
    expect(toolState.getSnapshot().planeCutPreview).not.toBeNull();
    editor.openTool("sculpt");
    expect(toolState.getSnapshot().planeCutPreview).toBeNull();

    // 2. Closing segmentCut via closeTool() disarms segmentCut.armed while preserving mode.
    editor.openTool("segmentCut");
    toolState.patchSegmentCut({ armed: true, mode: "seeds" });
    editor.closeTool();
    expect(toolState.getSnapshot().segmentCut.armed).toBe(false);
    expect(toolState.getSnapshot().segmentCut.mode).toBe("seeds");

    // 3. cancelTool() on segmentCut disarms segmentCut.armed.
    editor.openTool("segmentCut");
    toolState.patchSegmentCut({ armed: true, mode: "seeds" });
    editor.cancelTool();
    expect(toolState.getSnapshot().segmentCut.armed).toBe(false);
    expect(view.getSnapshot().activeTool).toBeNull();

    // 4. Plain EditorView.setActiveTool without Editor stays a pure setter (does not clear tool state).
    const orphanView = new EditorView();
    orphanView.setActiveTool("planeCut");
    toolState.setPlaneCutPreview({ mesh, axis: "x", offset: 0, customNormal: [1, 0, 0] });
    orphanView.setActiveTool(null);
    expect(toolState.getSnapshot().planeCutPreview).not.toBeNull();

    // 5. editor.dispose() disposes active tool session cleanly.
    editor.openTool("planeCut");
    toolState.setPlaneCutPreview({ mesh, axis: "y", offset: 0, customNormal: [0, 1, 0] });
    editor.dispose();
    expect(toolState.getSnapshot().planeCutPreview).toBeNull();
  });

  it("extends BaseEditorCore and exposes declarative modal (12), handles (3), and scene (3) InputGroups on editor.pointer", () => {
    const { editor } = makeEditor();
    expect(editor).toBeInstanceOf(BaseEditorCore);
    expect("inputs" in editor).toBe(false);
    expect(editor.pointer.modal.slots).toEqual(MODAL_INPUT_SLOTS);
    expect(editor.pointer.modal.slots).toHaveLength(12);
    expect(editor.pointer.handles.slots).toEqual(HANDLE_INPUT_SLOTS);
    expect(editor.pointer.handles.slots).toHaveLength(3);
    expect(editor.pointer.scene.slots).toEqual(SCENE_INPUT_SLOTS);
    expect(editor.pointer.scene.slots).toHaveLength(3);
    editor.dispose();
  });

  it("dispatches editor.pointer InputGroups strictly in declared slot precedence order regardless of bind order", () => {
    const { editor } = makeEditor();
    const sample = { phase: "down" as const, clientX: 10, clientY: 20, button: 0, shiftKey: false, pointerType: "mouse" };
    const tapSample = {
      downX: 10,
      downY: 20,
      clientX: 10,
      clientY: 20,
      button: 0,
      shiftKey: false,
      pointerType: "mouse",
    };

    // 1. Modal slots: bind deformSurface before deformCage -> deformCage still runs first.
    const modalOrder: string[] = [];
    editor.pointer.modal.bindSlot("deformSurface", {
      id: "deform-surface-drag",
      owner: "wave6Deform",
      onPointer: () => {
        modalOrder.push("deformSurface");
        return false;
      },
    });
    editor.pointer.modal.bindSlot("deformCage", {
      id: "deform-ffd-cage",
      owner: "wave6Deform",
      onPointer: () => {
        modalOrder.push("deformCage");
        return false;
      },
    });
    editor.toolState.updateWave6((w) => ({ ...w, deform: { ...w.deform, activeTool: "ffdCage" } }));
    editor.pointer.dispatch(sample);
    expect(modalOrder).toEqual(["deformCage", "deformSurface"]);
    editor.toolState.disarmWave6Tools();

    // 2. Handle slots: bind sliceDrag, sectionDrag, planeCut -> planeCut > sectionDrag > sliceDrag.
    const handleOrder: string[] = [];
    editor.pointer.handles.bindSlot("sliceDrag", {
      id: "ct-slice-handle",
      onPointer: () => {
        handleOrder.push("sliceDrag");
        return false;
      },
    });
    editor.pointer.handles.bindSlot("sectionDrag", {
      id: "section-plane-handle",
      onPointer: () => {
        handleOrder.push("sectionDrag");
        return false;
      },
    });
    editor.pointer.handles.bindSlot("planeCut", {
      id: "plane-cut-handle",
      onPointer: () => {
        handleOrder.push("planeCut");
        return false;
      },
    });
    editor.pointer.dispatch(sample);
    expect(handleOrder).toEqual(["planeCut", "sectionDrag", "sliceDrag"]);

    // 3. Scene slots: bind hoverRay, contextMenu, selectionTap -> selectionTap > contextMenu > hoverRay.
    const scenePointerOrder: string[] = [];
    const sceneTapOrder: string[] = [];
    editor.pointer.scene.bindSlot("hoverRay", {
      id: "hover-ray",
      onPointer: () => {
        scenePointerOrder.push("hoverRay");
        return false;
      },
      onTap: () => {
        sceneTapOrder.push("hoverRay");
        return false;
      },
    });
    editor.pointer.scene.bindSlot("contextMenu", {
      id: "viewport-context-menu",
      onPointer: () => {
        scenePointerOrder.push("contextMenu");
        return false;
      },
      onTap: () => {
        sceneTapOrder.push("contextMenu");
        return false;
      },
    });
    editor.pointer.scene.bindSlot("selectionTap", {
      id: "viewport-selection-tap",
      onPointer: () => {
        scenePointerOrder.push("selectionTap");
        return false;
      },
      onTap: () => {
        sceneTapOrder.push("selectionTap");
        return false;
      },
    });
    editor.pointer.dispatch(sample);
    expect(scenePointerOrder).toEqual(["selectionTap", "contextMenu", "hoverRay"]);
    editor.pointer.dispatchTap(tapSample);
    expect(sceneTapOrder).toEqual(["selectionTap", "contextMenu", "hoverRay"]);

    editor.dispose();
  });

  it("disposes editor.pointer InputGroups on editor.dispose() so bound slot handlers stop receiving events", () => {
    const { editor } = makeEditor();
    const modalFn = vi.fn(() => true);
    const handleFn = vi.fn(() => true);
    const sceneFn = vi.fn(() => true);

    editor.pointer.modal.bindSlot("sculpt", { owner: "sculpt", onPointer: modalFn });
    editor.pointer.handles.bindSlot("planeCut", { onPointer: handleFn });
    editor.pointer.scene.bindSlot("hoverRay", { onPointer: sceneFn });

    const sample = { phase: "down" as const, clientX: 5, clientY: 5, button: 0, shiftKey: false, pointerType: "mouse" };
    expect(editor.pointer.dispatch(sample)).toBe(true);
    expect(handleFn).toHaveBeenCalledTimes(1);

    editor.dispose();

    expect(editor.pointer.modal.isBound("sculpt")).toBe(false);
    expect(editor.pointer.handles.isBound("planeCut")).toBe(false);
    expect(editor.pointer.scene.isBound("hoverRay")).toBe(false);
    expect(editor.pointer.dispatch(sample)).toBe(false);
    expect(modalFn).not.toHaveBeenCalled();
    expect(handleFn).toHaveBeenCalledTimes(1);
    expect(sceneFn).not.toHaveBeenCalled();
  });

  it("reports 'dispose' (not 'unregister') to active capture and clears all 3 groups on standalone pointer.dispose()", () => {
    const { editor } = makeEditor();
    const lostReasons: string[] = [];
    const handleFn = vi.fn(() => "capture" as const);

    editor.pointer.modal.bindSlot("sculpt", { owner: "sculpt", onPointer: () => "pass" });
    editor.pointer.handles.bindSlot("planeCut", {
      onPointer: handleFn,
      onCaptureLost: (reason) => lostReasons.push(reason),
    });
    editor.pointer.scene.bindSlot("hoverRay", { onPointer: () => "pass" });

    const sample = { phase: "down" as const, clientX: 5, clientY: 5, button: 0, shiftKey: false, pointerType: "mouse" };
    expect(editor.pointer.dispatchPointer(sample)).toBe("capture");
    expect(editor.pointer.activeCapture).not.toBeNull();

    editor.pointer.dispose();

    expect(lostReasons).toEqual(["dispose"]);
    expect(editor.pointer.modal.isBound("sculpt")).toBe(false);
    expect(editor.pointer.handles.isBound("planeCut")).toBe(false);
    expect(editor.pointer.scene.isBound("hoverRay")).toBe(false);
    editor.dispose();
  });

  it("exposes 3 peer stores (no workspace) with workspace fields on editor.view", () => {
    const { editor } = makeEditor();
    expect("workspace" in editor).toBe(false);
    const snap = editor.view.getSnapshot() as unknown as Record<string, unknown>;
    for (const key of [
      "activeEditor",
      "activeTab",
      "activeTool",
      "toast",
      "commandPaletteOpen",
      "jobs",
      "historyStack",
      "historyOpen",
      "historyNotice",
    ]) {
      expect(key in snap, `expected ${key} on editor.view.getSnapshot()`).toBe(true);
    }
    editor.dispose();
  });
});
