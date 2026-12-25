import { createTestEditor } from "./helpers/editor-harness";
// @vitest-environment jsdom
// Headless Collision Controller (#306): verifies that active collision pair
// colouring, group contact colouring, and inter-object rules/overrides stay
// alive at the workspace level across ToolDrawer close/switch/reopen without
// mounting a hidden `[data-background-collision]` DOM tree, and that
// standalone `<CollisionPanel />` continues to work without a provider.
import type { MeshHandle, Scene } from "fast-mesh-wasm";
import { createSceneStore, meshState } from "fast-mesh-wasm/store";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Engine } from "../src/engine/types";
import { Editor } from "../src/editor-core";
import { SceneProvider } from "fast-mesh-wasm/react";
import { EditorProvider } from "../src/editor-core/react";
import { featureChunks } from "../src/app/ux/feature-chunks";
import { SceneTreePanel } from "../src/editors/mesh/SceneTreePanel";
import { ToolDrawer } from "../src/editors/mesh/ToolDrawer";
import { CollisionPanel } from "../src/features/collision/ui/CollisionPanel";
import {
  CollisionControllerProvider,
  useCollisionController,
} from "../src/features/collision/ux/collision-controller";
import type { Loader } from "../src/io/loader";
import type { EditorContextProps } from "../src/shell/editors/registry";

vi.mock("../src/features/home/ui/mesh-preview", () => ({ useMeshPreview: () => ({ url: null, empty: false }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const cleanups: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const fn of cleanups.splice(0).reverse()) {
    await fn();
  }
});

class MockMeshHandle {
  constructor(public readonly __mesh: number) {}
}

function createCollisionMockScene() {
  let nextId = 0;
  const setDefaultCollisionRule = vi.fn();
  const setCollisionRule = vi.fn();
  const clearCollisionRule = vi.fn();
  const setFieldInteraction = vi.fn();

  const scene = {
    addMesh: () => new MockMeshHandle(++nextId) as unknown as MeshHandle,
    removeMesh: () => {},
    matrix4: () => new Float64Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
    onChanges: () => () => {},
    canUndo: () => false,
    canRedo: () => false,
    views: () => ({
      positions: () => new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      indices: () => new Uint32Array([0, 1, 2]),
      bounds: () => ({ min: [0, 0, 0], max: [1, 1, 1] }),
    }),
    coloring: () => undefined,
    meshDistance: () => ({ distance: 0.5, pointA: [0, 0, 0], pointB: [0.5, 0, 0] }),
    intersects: () => false,
    findContacts: () => [],
    analyze: () => ({ loops: [], components: [{ closed: true }], orientationConflicts: 0 }),
    setDefaultCollisionRule,
    setCollisionRule,
    clearCollisionRule,
    setFieldInteraction,
    beginStep: vi.fn(),
    endStep: vi.fn(),
    cancelStep: vi.fn(),
  } as unknown as Scene;

  return { scene, setDefaultCollisionRule, setCollisionRule, clearCollisionRule, setFieldInteraction };
}

function addSampleMesh(editor: Editor, store: ReturnType<typeof createSceneStore>, name: string) {
  return editor.document.addMesh(store, {
    name,
    positions: new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    indices: new Uint32Array([0, 1, 2]),
    center: [0, 0, 0],
    radius: 1,
    volumeId: null,
    preset: null,
  });
}

function makeCtx(
  editor: Editor,
  scene: Scene,
  store = createSceneStore(scene),
): EditorContextProps {
  cleanups.push(() => editor.dispose());
  return {
    editor,
    engine: { mode: "local", scene, threads: () => 1, isolated: false } as unknown as Engine,
    loader: {} as Loader,
    files: {
      loadFiles: vi.fn(),
      cancelLoad: vi.fn(),
      loadPhantom: vi.fn(),
      loadSample: vi.fn(),
      loadDemo: vi.fn(),
    },
    onOpenHelp: vi.fn(),
  };
}

function setSelectValue(el: HTMLSelectElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
  if (setter) {
    setter.call(el, value);
  } else {
    el.value = value;
  }
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

function setInputValue(el: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (setter) {
    setter.call(el, value);
  } else {
    el.value = value;
  }
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("Headless CollisionControllerProvider (#306)", () => {
  it("renders no hidden [data-background-collision] node and preserves pair colouring, rule settings, and pair overrides across drawer close/switch/reopen", async () => {
    const mock = createCollisionMockScene();
    const store = createSceneStore(mock.scene);
    const { editor } = createTestEditor({ store, followStore: false, trackHistory: false });
    const itemA = addSampleMesh(editor, store, "UpperJaw");
    const itemB = addSampleMesh(editor, store, "LowerJaw");

    await act(async () => {
      await featureChunks.collision.load();
      await featureChunks.meshEdit.load();
    });

    const ctx = makeCtx(editor, mock.scene, store);
    const container = document.createElement("div");
    document.body.appendChild(container);
    let root!: Root;

    await act(async () => {
      root = createRoot(container);
      root.render(
        createElement(
          SceneProvider,
          { store },
          createElement(
            EditorProvider,
            { editor: ctx.editor },
            createElement(
              CollisionControllerProvider,
              { scene: mock.scene },
              createElement(ToolDrawer, ctx),
            ),
          ),
        ),
      );
    });
    cleanups.push(async () => {
      await act(async () => root.unmount());
      container.remove();
      store.dispose();
    });

    // With drawer closed, no hidden collision DOM node exists, yet pair colouring is already active.
    expect(container.querySelector("[data-background-collision]")).toBeNull();
    expect(container.querySelector("[data-tool-drawer]")).toBeNull();
    expect(container.querySelector('[data-tour="collision"]')).toBeNull();
    expect(meshState(store.getSnapshot(), itemA.mesh).desired.coloring).not.toBeNull();
    expect(meshState(store.getSnapshot(), itemB.mesh).desired.coloring).not.toBeNull();

    // Open the Collision drawer and configure default rule, stiffness, margin, and a pair override.
    await act(async () => {
      editor.openTool("collision");
    });
    expect(container.querySelector('[data-tool-drawer="collision"]')).not.toBeNull();
    expect(container.querySelector("[data-background-collision]")).toBeNull();

    const defaultModeSelect = container.querySelector<HTMLSelectElement>("[data-collision-default-mode]")!;
    const pairModeSelect = container.querySelector<HTMLSelectElement>("[data-collision-pair-mode]")!;
    const stiffnessInput = container.querySelector<HTMLInputElement>("[data-collision-stiffness]")!;
    const marginInput = container.querySelector<HTMLInputElement>("[data-collision-margin]")!;

    await act(async () => {
      setSelectValue(defaultModeSelect, "rigid");
      setInputValue(stiffnessInput, "1.25");
      setInputValue(marginInput, "0.35");
      setSelectValue(pairModeSelect, "softDeform");
    });

    expect(mock.setDefaultCollisionRule).toHaveBeenCalled();
    expect(mock.setCollisionRule).toHaveBeenCalledWith(
      itemA.mesh,
      itemB.mesh,
      expect.objectContaining({ mode: "softDeform", stiffness: 1.25, contactMargin: 0.35 }),
    );

    const displaySpy = vi.spyOn(store, "setDisplay");
    mock.clearCollisionRule.mockClear();

    // Close the drawer (activeTool -> null): no hidden DOM node, pair colouring & rules stay alive.
    await act(async () => {
      editor.closeTool();
    });
    expect(container.querySelector("[data-tool-drawer]")).toBeNull();
    expect(container.querySelector("[data-background-collision]")).toBeNull();
    expect(container.querySelector('[data-tour="collision"]')).toBeNull();
    expect(displaySpy).not.toHaveBeenCalledWith(itemA.mesh, { coloring: null });
    expect(displaySpy).not.toHaveBeenCalledWith(itemB.mesh, { coloring: null });
    expect(meshState(store.getSnapshot(), itemA.mesh).desired.coloring).not.toBeNull();
    expect(meshState(store.getSnapshot(), itemB.mesh).desired.coloring).not.toBeNull();
    expect(mock.clearCollisionRule).not.toHaveBeenCalled();

    // Switch to another tool: still no hidden collision DOM node, colouring stays alive.
    await act(async () => {
      editor.openTool("planeCut");
    });
    expect(container.querySelector('[data-tool-drawer="planeCut"]')).not.toBeNull();
    expect(container.querySelector("[data-background-collision]")).toBeNull();
    expect(meshState(store.getSnapshot(), itemA.mesh).desired.coloring).not.toBeNull();
    expect(meshState(store.getSnapshot(), itemB.mesh).desired.coloring).not.toBeNull();

    // Reopen Collision drawer: persisted stiffness, contact margin, and pair override are intact.
    await act(async () => {
      editor.openTool("collision");
    });
    expect(container.querySelector('[data-tool-drawer="collision"]')).not.toBeNull();
    expect(container.querySelector("[data-background-collision]")).toBeNull();
    expect(container.querySelector<HTMLSelectElement>("[data-collision-default-mode]")!.value).toBe("rigid");
    expect(container.querySelector<HTMLSelectElement>("[data-collision-pair-mode]")!.value).toBe("softDeform");
    expect(container.querySelector<HTMLButtonElement>("[data-collision-pair-clear]")!.disabled).toBe(false);
    expect(Number(container.querySelector<HTMLInputElement>("[data-collision-stiffness]")!.value)).toBeCloseTo(1.25, 4);
    expect(Number(container.querySelector<HTMLInputElement>("[data-collision-margin]")!.value)).toBeCloseTo(0.35, 4);
  });

  it("keeps group contact colouring alive across drawer close/switch and releases cleanly on mode change", async () => {
    const mock = createCollisionMockScene();
    const store = createSceneStore(mock.scene);
    const contactGroupSpy = vi.spyOn(store, "setContactGroup");
    const { editor } = createTestEditor({ store, followStore: false, trackHistory: false });
    const itemA = addSampleMesh(editor, store, "ToothA");
    const itemB = addSampleMesh(editor, store, "ToothB");
    addSampleMesh(editor, store, "ToothC");

    await act(async () => {
      await featureChunks.collision.load();
    });

    const ctx = makeCtx(editor, mock.scene, store);
    const container = document.createElement("div");
    document.body.appendChild(container);
    let root!: Root;

    await act(async () => {
      root = createRoot(container);
      root.render(
        createElement(
          SceneProvider,
          { store },
          createElement(
            EditorProvider,
            { editor: ctx.editor },
            createElement(
              CollisionControllerProvider,
              { scene: mock.scene },
              createElement(ToolDrawer, ctx),
            ),
          ),
        ),
      );
    });
    cleanups.push(async () => {
      await act(async () => root.unmount());
      container.remove();
      store.dispose();
    });

    // Switch into Group mode and open Collision drawer.
    await act(async () => {
      editor.document.setGroup({ members: [itemA.mesh, itemB.mesh], pairs: "all" });
      editor.document.setCollisionMode("group");
      editor.openTool("collision");
    });

    expect(contactGroupSpy).toHaveBeenCalledWith(
      "showcase",
      expect.objectContaining({ meshes: [itemA.mesh, itemB.mesh] }),
    );
    expect(meshState(store.getSnapshot(), itemA.mesh).desired.coloring).not.toBeNull();
    expect(meshState(store.getSnapshot(), itemB.mesh).desired.coloring).not.toBeNull();

    // Close the drawer: contact group must stay registered without any hidden DOM mount.
    contactGroupSpy.mockClear();
    await act(async () => {
      editor.closeTool();
    });
    expect(container.querySelector("[data-tool-drawer]")).toBeNull();
    expect(container.querySelector("[data-background-collision]")).toBeNull();
    expect(contactGroupSpy).not.toHaveBeenCalledWith("showcase", null);
    expect(meshState(store.getSnapshot(), itemA.mesh).desired.coloring).not.toBeNull();
    expect(meshState(store.getSnapshot(), itemB.mesh).desired.coloring).not.toBeNull();

    // Switch to another tool, then reopen Collision: group mode UI reflects the live group.
    await act(async () => {
      editor.openTool("transform");
    });
    expect(container.querySelector('[data-tool-drawer="transform"]')).not.toBeNull();
    expect(container.querySelector("[data-background-collision]")).toBeNull();

    await act(async () => {
      editor.openTool("collision");
    });
    expect(container.querySelector('[data-control="all-pairs"]')).not.toBeNull();

    // Leaving Group mode back to Pair releases the "showcase" contact group cleanly.
    await act(async () => {
      editor.document.setCollisionMode("pair");
    });
    expect(contactGroupSpy).toHaveBeenCalledWith("showcase", null);
  });

  it("coordinates with SceneTreePanel Analyze Groups without duplicate contact-group errors across drawer close", async () => {
    const mock = createCollisionMockScene();
    const store = createSceneStore(mock.scene);
    const contactGroupSpy = vi.spyOn(store, "setContactGroup");
    const { editor } = createTestEditor({ store, followStore: false, trackHistory: false });
    const upper = addSampleMesh(editor, store, "UpperJaw.stl");
    const lower = addSampleMesh(editor, store, "LowerJaw.stl");

    await act(async () => {
      await featureChunks.collision.load();
    });

    const ctx = makeCtx(editor, mock.scene, store);
    const container = document.createElement("div");
    document.body.appendChild(container);
    let root!: Root;

    await act(async () => {
      root = createRoot(container);
      root.render(
        createElement(
          SceneProvider,
          { store },
          createElement(
            EditorProvider,
            { editor: ctx.editor },
            createElement(
              CollisionControllerProvider,
              { scene: mock.scene },
              createElement(SceneTreePanel, {onLoad: vi.fn(),
                onCancelLoad: vi.fn(),
                onLoadPhantom: vi.fn(),
                onLoadSample: vi.fn(),
                onLoadDemo: vi.fn(),
                onFocus: vi.fn(),
              }),
              createElement(ToolDrawer, ctx),
            ),
          ),
        ),
      );
    });
    cleanups.push(async () => {
      await act(async () => root.unmount());
      container.remove();
      store.dispose();
    });

    // Create an Analyze Group, click Tune to hand off to Collision Group mode, then close the drawer.
    await act(async () => {
      editor.document.createAnalyzeGroup([upper.mesh, lower.mesh], "Occlusion");
    });
    const groupId = editor.document.getSnapshot().meshGroups[0].id;
    const tuneBtn = container.querySelector(`[data-action="group-tune-${groupId}"]`) as HTMLButtonElement;
    expect(tuneBtn).not.toBeNull();

    await act(async () => {
      tuneBtn.click();
    });
    expect(editor.document.getSnapshot().collisionMode).toBe("group");
    expect(contactGroupSpy).toHaveBeenCalledWith("showcase", expect.objectContaining({ meshes: [upper.mesh, lower.mesh] }));

    // Closing the drawer keeps "showcase" alive without SceneTreePanel trying to reclaim showcase-named-*.
    contactGroupSpy.mockClear();
    await act(async () => {
      editor.closeTool();
    });
    expect(container.querySelector("[data-background-collision]")).toBeNull();
    expect(contactGroupSpy).not.toHaveBeenCalledWith(`showcase-named-${groupId}`, expect.anything());

    // Switching back to Pair mode releases "showcase" and restores the Analyze Group cleanly.
    await act(async () => {
      editor.document.setCollisionMode("pair");
    });
    expect(contactGroupSpy).toHaveBeenCalledWith("showcase", null);
    expect(contactGroupSpy).toHaveBeenCalledWith(
      `showcase-named-${groupId}`,
      expect.objectContaining({ meshes: [upper.mesh, lower.mesh] }),
    );
  });

  it("supports standalone <CollisionPanel /> rendered directly without CollisionControllerProvider", async () => {
    const mock = createCollisionMockScene();
    const store = createSceneStore(mock.scene);
    const contactGroupSpy = vi.spyOn(store, "setContactGroup");
    const { editor } = createTestEditor({ store, followStore: false, trackHistory: false });
    const itemA = addSampleMesh(editor, store, "PartA");
    const itemB = addSampleMesh(editor, store, "PartB");

    const ctx = makeCtx(editor, mock.scene, store);
    const container = document.createElement("div");
    document.body.appendChild(container);
    let root!: Root;

    await act(async () => {
      root = createRoot(container);
      root.render(
        createElement(
          SceneProvider,
          { store },
          createElement(
            EditorProvider,
            { editor: ctx.editor },
            createElement(CollisionPanel, { scene: mock.scene }),
          ),
        ),
      );
    });
    cleanups.push(async () => {
      await act(async () => root.unmount());
      container.remove();
      ctx.editor.dispose();
      store.dispose();
    });

    // Standalone pair colouring and rule controls work identically.
    expect(meshState(store.getSnapshot(), itemA.mesh).desired.coloring).not.toBeNull();
    expect(meshState(store.getSnapshot(), itemB.mesh).desired.coloring).not.toBeNull();

    const defaultModeSelect = container.querySelector<HTMLSelectElement>("[data-collision-default-mode]")!;
    const pairModeSelect = container.querySelector<HTMLSelectElement>("[data-collision-pair-mode]")!;
    await act(async () => {
      setSelectValue(defaultModeSelect, "rigid");
      setSelectValue(pairModeSelect, "cut");
    });
    expect(mock.setDefaultCollisionRule).toHaveBeenCalledWith(expect.objectContaining({ mode: "rigid" }));
    expect(mock.setCollisionRule).toHaveBeenCalledWith(
      itemA.mesh,
      itemB.mesh,
      expect.objectContaining({ mode: "cut" }),
    );

    // Switching to Group mode inside standalone CollisionPanel sets the contact group.
    const groupBtn = container.querySelector<HTMLButtonElement>('[data-mode="group"]')!;
    await act(async () => {
      groupBtn.click();
    });
    expect(container.querySelector('[data-control="all-pairs"]')).not.toBeNull();
    expect(contactGroupSpy).toHaveBeenCalledWith(
      "showcase",
      expect.objectContaining({ meshes: [itemA.mesh, itemB.mesh] }),
    );
  });

  it("throws from useCollisionController() when called outside CollisionControllerProvider", async () => {
    function Consumer() {
      useCollisionController();
      return null;
    }
    const container = document.createElement("div");
    const root = createRoot(container);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(
        act(async () => {
          root.render(createElement(Consumer));
        }),
      ).rejects.toThrow("useCollisionController must be used within a CollisionControllerProvider");
    } finally {
      errSpy.mockRestore();
      await act(async () => root.unmount());
    }
  });
});
