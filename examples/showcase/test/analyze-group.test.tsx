// @vitest-environment jsdom
import type { MeshHandle, Scene } from "fast-mesh-wasm";
import { SceneProvider } from "fast-mesh-wasm/react";
import { createSceneStore } from "fast-mesh-wasm/store";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppState, useApp } from "../src/app/state/app-state";
import { EditorProvider } from "../src/editor-core/react";
import { SceneTreePanel } from "../src/editors/mesh/SceneTreePanel";
import { createTestEditor } from "./helpers/editor-harness";
import { GroupMode } from "../src/features/collision/ui/GroupMode";
import { contactHeatmap } from "fast-mesh-wasm/store";
import { SculptToolbox } from "../src/features/sculpt/ui/Toolbox";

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

function createAnalyzeMockScene() {
  let nextId = 0;
  const scene = {
    addMesh: () => new MockMeshHandle(++nextId) as unknown as MeshHandle,
    removeMesh: () => {},
    onChanges: () => () => {},
    canUndo: () => false,
    canRedo: () => false,
    views: () => ({
      positions: () => new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      indices: () => new Uint32Array([0, 1, 2]),
      bounds: () => ({ min: [0, 0, 0], max: [1, 1, 1] }),
    }),
    setCollisionRule: vi.fn(),
    clearCollisionRule: vi.fn(),
    coloring: () => undefined,
    meshDistance: () => null,
    intersects: () => false,
    beginStep: vi.fn(),
    endStep: vi.fn(),
    cancelStep: vi.fn(),
  } as unknown as Scene;

  return { scene };
}

function addSampleMesh(app: AppState, store: ReturnType<typeof createSceneStore>, name: string) {
  return app.addMesh(store, {
    name,
    positions: new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    indices: new Uint32Array([0, 1, 2]),
    center: [0, 0, 0],
    radius: 1,
    volumeId: null,
    preset: null,
  });
}

describe("Shift-Select Right-Click Analyze Groups & Sculpt Topology Modes", () => {
  it("Shift-selects 2 meshes, right-clicks to create an Analyze Group, toggles Solo, and ungroups safely", async () => {
    const mock = createAnalyzeMockScene();
    const store = createSceneStore(mock.scene);
    const contactGroupSpy = vi.spyOn(store, "setContactGroup");
    const displaySpy = vi.spyOn(store, "setDisplay");
    const app = new AppState();
    const { editor } = createTestEditor({ store, app, followStore: false, trackHistory: false });
    const upper = addSampleMesh(app, store, "UpperJaw.stl");
    const lower = addSampleMesh(app, store, "LowerJaw.stl");
    const scan = addSampleMesh(app, store, "ArchBase.stl");

    const container = document.createElement("div");
    document.body.appendChild(container);
    let root: Root;

    await act(async () => {
      root = createRoot(container);
      root.render(
        createElement(
          SceneProvider,
          { store },
          createElement(
            EditorProvider,
            { editor },
            createElement(SceneTreePanel, {
              app,
              onLoad: vi.fn(),
              onCancelLoad: vi.fn(),
              onLoadPhantom: vi.fn(),
              onLoadSample: vi.fn(),
              onLoadDemo: vi.fn(),
              onFocus: vi.fn(),
            }),
          ),
        ),
      );
    });
    cleanups.push(async () => {
      await act(async () => root.unmount());
      container.remove();
      editor.dispose();
      store.dispose();
    });

    const upperBtn = container.querySelector('[data-mesh="UpperJaw.stl"] .scene-row-select') as HTMLButtonElement;
    const lowerBtn = container.querySelector('[data-mesh="LowerJaw.stl"] .scene-row-select') as HTMLButtonElement;

    // Select UpperJaw, then Shift+Click LowerJaw
    await act(async () => {
      upperBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await act(async () => {
      lowerBtn.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true }));
    });

    expect(app.getSnapshot().multi).toEqual([upper.mesh, lower.mesh]);
    expect(container.querySelector('[data-panel="scene-multi-banner"]')).not.toBeNull();

    // Right-click LowerJaw row to open the portal SceneContextMenu
    const lowerRow = container.querySelector('[data-mesh="LowerJaw.stl"]') as HTMLLIElement;
    await act(async () => {
      lowerRow.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 120, clientY: 160 }));
    });

    const createBtn = document.body.querySelector('[data-action="ctx-create-analyze-group"]') as HTMLButtonElement;
    expect(createBtn).not.toBeNull();

    await act(async () => {
      createBtn.click();
    });

    // Context menu closes; Analyze Group exists with heatmap colored immediately
    expect(document.body.querySelector('[data-panel="scene-context-menu"]')).toBeNull();
    const groups = app.getSnapshot().meshGroups;
    expect(groups.length).toBe(1);
    expect(groups[0].name).toBe("UpperJaw ↔ LowerJaw");
    expect(groups[0].colored).toBe(true);
    expect(groups[0].members).toEqual([upper.mesh, lower.mesh]);
    expect(app.getSnapshot().collisionMode).toBe("pair");
    expect(contactGroupSpy).toHaveBeenCalledWith(
      `showcase-named-${groups[0].id}`,
      expect.objectContaining({ meshes: [upper.mesh, lower.mesh] }),
    );

    // Toggle Solo -> hides ArchBase while keeping UpperJaw & LowerJaw visible
    const groupId = groups[0].id;
    const soloBtn = container.querySelector(`[data-action="group-solo-${groupId}"]`) as HTMLButtonElement;
    displaySpy.mockClear();
    await act(async () => {
      soloBtn.click();
    });
    expect(soloBtn.getAttribute("aria-pressed")).toBe("true");
    expect(displaySpy).toHaveBeenCalledWith(upper.mesh, { visible: true });
    expect(displaySpy).toHaveBeenCalledWith(lower.mesh, { visible: true });
    expect(displaySpy).toHaveBeenCalledWith(scan.mesh, { visible: false });

    // Ungroup restores hidden meshes and removes only the group (all 3 meshes stay in scene)
    displaySpy.mockClear();
    const ungroupBtn = container.querySelector(`[data-action="group-ungroup-${groupId}"]`) as HTMLButtonElement;
    await act(async () => {
      ungroupBtn.click();
    });
    expect(app.getSnapshot().meshGroups.length).toBe(0);
    expect(app.getSnapshot().items.length).toBe(3);
    expect(displaySpy).toHaveBeenCalledWith(scan.mesh, { visible: true });
  });

  it("switches clearly between Vertex Only, Edge Split, and Dyntopo sculpt modes", async () => {
    const mock = createAnalyzeMockScene();
    const store = createSceneStore(mock.scene);
    const app = new AppState();
    const item = addSampleMesh(app, store, "SculptTarget.stl");
    const { editor, dispose } = createTestEditor({ store, app, followStore: false, trackHistory: false });
    const container = document.createElement("div");
    document.body.appendChild(container);
    let root: Root;

    await act(async () => {
      root = createRoot(container);
      root.render(
        createElement(
          SceneProvider,
          { store },
          createElement(EditorProvider, { editor }, createElement(SculptToolbox, { selection: item.mesh })),
        ),
      );
    });
    cleanups.push(async () => {
      await act(async () => root.unmount());
      container.remove();
      dispose();
      store.dispose();
    });

    const vertexBtn = container.querySelector('[data-action="sculpt-topology-vertex"]') as HTMLButtonElement;
    const splitBtn = container.querySelector('[data-action="sculpt-topology-split"]') as HTMLButtonElement;
    const dyntopoBtn = container.querySelector('[data-action="sculpt-topology-dyntopo"]') as HTMLButtonElement;

    await act(async () => {
      dyntopoBtn.click();
    });
    expect(app.getSnapshot().sculptDyntopo).toBe(true);
    expect(dyntopoBtn.getAttribute("aria-pressed")).toBe("true");

    await act(async () => {
      splitBtn.click();
    });
    expect(app.getSnapshot().sculptDyntopo).toBe(false);
    expect(app.getSnapshot().sculptLiveRemesh).toBe(true);
    expect(splitBtn.getAttribute("aria-pressed")).toBe("true");

    await act(async () => {
      vertexBtn.click();
    });
    expect(app.getSnapshot().sculptDyntopo).toBe(false);
    expect(app.getSnapshot().sculptLiveRemesh).toBe(false);
    expect(app.getSnapshot().sculptRemesh).toBe(false);
    expect(vertexBtn.getAttribute("aria-pressed")).toBe("true");
  });

  it("handles Analyze Distance banner, overlapping Analyze Groups, and Tune drawer handoff without SceneStore collision errors", async () => {
    const mock = createAnalyzeMockScene();
    const store = createSceneStore(mock.scene);
    const contactGroupSpy = vi.spyOn(store, "setContactGroup");
    const app = new AppState();
    const { editor } = createTestEditor({ store, app, followStore: false, trackHistory: false });
    const upper = addSampleMesh(app, store, "UpperJaw.stl");
    const lower = addSampleMesh(app, store, "LowerJaw.stl");
    const scan = addSampleMesh(app, store, "ArchBase.stl");

    function Harness() {
      const items = useApp(app, (s) => s.items);
      const activeTool = useApp(app, (s) => s.activeTool);
      const collisionMode = useApp(app, (s) => s.collisionMode);
      const group = useApp(app, (s) => s.group);
      const heat = contactHeatmap({ depth: 0.5, gap: 0.5, tolerance: 0.02, exactDepth: true });
      return createElement(
        "div",
        null,
        createElement(SceneTreePanel, {
          app,
          onLoad: vi.fn(),
          onCancelLoad: vi.fn(),
          onLoadPhantom: vi.fn(),
          onLoadSample: vi.fn(),
          onLoadDemo: vi.fn(),
          onFocus: vi.fn(),
        }),
        activeTool === "collision" && collisionMode === "group"
          ? createElement(GroupMode, { scene: mock.scene, items, group, heat })
          : null,
      );
    }

    const container = document.createElement("div");
    document.body.appendChild(container);
    let root: Root;

    await act(async () => {
      root = createRoot(container);
      root.render(
        createElement(
          SceneProvider,
          { store },
          createElement(EditorProvider, { editor }, createElement(Harness)),
        ),
      );
    });
    cleanups.push(async () => {
      await act(async () => root.unmount());
      container.remove();
      editor.dispose();
      store.dispose();
    });

    // 1. Shift-select UpperJaw + LowerJaw and click the multi-select Analyze Distance button
    const upperBtn = container.querySelector('[data-mesh="UpperJaw.stl"] .scene-row-select') as HTMLButtonElement;
    const lowerBtn = container.querySelector('[data-mesh="LowerJaw.stl"] .scene-row-select') as HTMLButtonElement;
    const scanBtn = container.querySelector('[data-mesh="ArchBase.stl"] .scene-row-select') as HTMLButtonElement;

    await act(async () => {
      upperBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await act(async () => {
      lowerBtn.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true }));
    });

    const analyzeBtn = container.querySelector('[data-action="multi-create-analyze-group"]') as HTMLButtonElement;
    expect(analyzeBtn).not.toBeNull();
    await act(async () => {
      analyzeBtn.click();
    });

    const g1 = app.getSnapshot().meshGroups[0];
    expect(g1.colored).toBe(true);
    expect(app.getSnapshot().collisionMode).toBe("pair");

    // 2. Shift-select UpperJaw + ArchBase -> create a second overlapping Analyze Group without throwing
    await act(async () => {
      upperBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await act(async () => {
      scanBtn.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true }));
    });
    const analyzeBtn2 = container.querySelector('[data-action="multi-create-analyze-group"]') as HTMLButtonElement;
    await act(async () => {
      analyzeBtn2.click();
    });

    const afterSecond = app.getSnapshot().meshGroups;
    expect(afterSecond.length).toBe(2);
    expect(afterSecond[0].colored).toBe(false);
    expect(afterSecond[1].colored).toBe(true);

    // 3. Click Tune on group 2 -> hands off cleanly from showcase-named-2 to showcase without throwing
    const tuneBtn = container.querySelector(`[data-action="group-tune-${afterSecond[1].id}"]`) as HTMLButtonElement;
    await act(async () => {
      tuneBtn.click();
    });
    expect(app.getSnapshot().activeTool).toBe("collision");
    expect(app.getSnapshot().collisionMode).toBe("group");
    expect(contactGroupSpy).toHaveBeenCalledWith("showcase", expect.objectContaining({ meshes: [upper.mesh, scan.mesh] }));

    // 4. Closing Collision tool releases "showcase" and restores "showcase-named-2" without throwing
    contactGroupSpy.mockClear();
    await act(async () => {
      app.setActiveTool(null);
    });
    expect(contactGroupSpy).toHaveBeenCalledWith(
      `showcase-named-${afterSecond[1].id}`,
      expect.objectContaining({ meshes: [upper.mesh, scan.mesh] }),
    );
  });

  it("defaults sculpt to Vertex Only with averageNormal inflate and supports radius presets, co-directed filter, and Reset to Defaults", async () => {
    const mock = createAnalyzeMockScene();
    const store = createSceneStore(mock.scene);
    const app = new AppState();
    const item = addSampleMesh(app, store, "Tooth.stl");
    const { editor, dispose } = createTestEditor({ store, app, followStore: false, trackHistory: false });

    expect(app.getSnapshot().sculptLiveRemesh).toBe(false);
    expect(app.getSnapshot().sculptDyntopo).toBe(false);
    expect(app.getSnapshot().sculptMethods.inflate).toBe("averageNormal");

    const container = document.createElement("div");
    document.body.appendChild(container);
    let root: Root;

    await act(async () => {
      root = createRoot(container);
      root.render(
        createElement(
          SceneProvider,
          { store },
          createElement(EditorProvider, { editor }, createElement(SculptToolbox, { selection: item.mesh })),
        ),
      );
    });
    cleanups.push(async () => {
      await act(async () => root.unmount());
      container.remove();
      dispose();
      store.dispose();
    });

    // Arm Inflate card
    const inflateBtn = container.querySelector('[data-action="sculpt-tool-inflate"]') as HTMLButtonElement;
    await act(async () => {
      inflateBtn.click();
    });
    expect(app.getSnapshot().sculpt?.tool).toBe("inflate");

    // Click radius preset pill -> updates armed brush radius
    const presets = [...container.querySelectorAll('[data-action="sculpt-radius-preset"]')] as HTMLButtonElement[];
    expect(presets.length).toBe(4);
    const firstVal = Number(presets[0].dataset.preset);
    await act(async () => {
      presets[0].click();
    });
    expect(app.getSnapshot().sculpt?.radius).toBeCloseTo(firstVal, 5);

    // Toggle "Edit Only Co-directed Surface" -> sets normalAngle filter
    const coDirected = container.querySelector('[data-action="sculpt-codirected"]') as HTMLInputElement;
    await act(async () => {
      coDirected.click();
    });
    expect(app.getSnapshot().sculptFilter.kind).toBe("normalAngle");

    // Enable Edge Split, then click Reset to Defaults -> restores Vertex Only + averageNormal + none filter
    const splitBtn = container.querySelector('[data-action="sculpt-topology-split"]') as HTMLButtonElement;
    await act(async () => {
      splitBtn.click();
    });
    expect(app.getSnapshot().sculptLiveRemesh).toBe(true);

    const resetBtn = container.querySelector('[data-action="sculpt-reset-defaults"]') as HTMLButtonElement;
    await act(async () => {
      resetBtn.click();
    });
    expect(app.getSnapshot().sculptLiveRemesh).toBe(false);
    expect(app.getSnapshot().sculptDyntopo).toBe(false);
    expect(app.getSnapshot().sculptMethods.inflate).toBe("averageNormal");
    expect(app.getSnapshot().sculptFilter.kind).toBe("none");
  });
});
