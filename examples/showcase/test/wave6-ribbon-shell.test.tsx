// @vitest-environment jsdom
// Wave 6 Showcase shell wiring verification:
// - 8 WORKBENCH_TABS preserved + extended InspectorSlot routing (`select`, `deform`, `points`)
// - MeshTopTools / MeshToolStrip / ViewportQuickBar Wave 6 quick tools & disarming
// - CommandPalette Wave 6 tool commands
// - Clean jsdom rendering of all Wave 6 panels & FaceSelectionMarquee without eager Wasm loading
import type { MeshHandle, Scene } from "fast-mesh-wasm";
import { SceneProvider } from "fast-mesh-wasm/react";
import { createSceneStore } from "fast-mesh-wasm/store";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Engine } from "../src/app/App";
import { EditorProvider } from "../src/editor-core/react";

vi.mock("../src/app/ux/feature-chunks", () => ({ preloadTab: () => {} }));
import { MeshTopTools, MeshToolStrip } from "../src/editors/mesh/MeshToolStrip";
import { ViewportQuickBar } from "../src/editors/mesh/ViewportQuickBar";
import { CollisionPanel } from "../src/features/collision/ui/CollisionPanel";
import { ColorMapsPanel } from "../src/features/inspect/ui/ColorMapsPanel";
import { MeasurePanel } from "../src/features/inspect/ui/MeasurePanel";
import { MetrologyPanel } from "../src/features/inspect/ui/MetrologyPanel";
import { SectionPanel } from "../src/features/inspect/ui/SectionPanel";
import { ModelingPanel } from "../src/features/mesh-edit/ui/ModelingPanel";
import { PointsPanel } from "../src/features/points/ui/PointsPanel";
import { DeformPanel } from "../src/features/sculpt/ui/DeformPanel";
import { FaceSelectionMarquee } from "../src/features/select/ui/FaceSelectionLayer";
import { SelectPanel } from "../src/features/select/ui/SelectPanel";
import { setFaceSelectionMarquee } from "../src/features/select/ux/face-selection-marquee";
import type { Loader } from "../src/io/loader";
import type { EditorFileActions } from "../src/shell/editors/registry";
import { buildCommandPaletteItems } from "../src/shell/ux/command-registry";
import { tabMatchesSlot, WORKBENCH_TABS } from "../src/shell/ux/workbench-tabs";
import { createTestEditor } from "./helpers/editor-harness";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const cleanups: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  setFaceSelectionMarquee(null);
  vi.restoreAllMocks();
  for (const fn of cleanups.splice(0).reverse()) {
    await fn();
  }
});

function createMockScene(): Scene {
  let nextId = 0;
  return {
    addMesh: () => ({ __mesh: ++nextId }) as unknown as MeshHandle,
    removeMesh: () => {},
    onChanges: () => () => {},
    canUndo: () => false,
    canRedo: () => false,
    views: () => ({
      positions: () => new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      indices: () => new Uint32Array([0, 1, 2]),
      normals: () => null,
      colors: () => null,
    }),
  } as unknown as Scene;
}

describe("Wave 6 Shell Slot Routing, CommandPalette & Lazy Wasm Safety", () => {
  it("preserves the 8 WORKBENCH_TABS IDs and routes select/deform/points slots cleanly", () => {
    expect(WORKBENCH_TABS.map((t) => t.id)).toEqual([
      "home",
      "select",
      "repair",
      "edit",
      "sculpt",
      "align",
      "volume",
      "inspect",
    ]);

    expect(tabMatchesSlot("select", "transform")).toBe(true);
    expect(tabMatchesSlot("select", "select")).toBe(true);
    expect(tabMatchesSlot("select", "deform")).toBe(false);

    expect(tabMatchesSlot("sculpt", "sculpt")).toBe(true);
    expect(tabMatchesSlot("sculpt", "deform")).toBe(true);
    expect(tabMatchesSlot("sculpt", "select")).toBe(false);

    expect(tabMatchesSlot("align", "points")).toBe(true);
    expect(tabMatchesSlot("align", "align")).toBe(true);
    expect(tabMatchesSlot("align", "collision")).toBe(true);
    expect(tabMatchesSlot("align", "inspect")).toBe(false);
  });

  it("mounts all Wave 6 panels and FaceSelectionMarquee in jsdom without Wasm init and handles ToolStrip + CommandPalette tools", async () => {
    const mockScene = createMockScene();
    const store = createSceneStore(mockScene);
    const { editor } = createTestEditor();
    const item = editor.document.addMesh(store, {
      name: "ShellPart",
      positions: Float64Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      indices: Uint32Array.from([0, 1, 2]),
      center: [0, 0, 0],
      radius: 1,
      volumeId: null,
      preset: null,
    });
    store.select(item.mesh);

    const container = document.createElement("div");
    document.body.appendChild(container);
    const onSetMode = vi.fn();
    let root: Root;
    const engine: Engine = { mode: "local", scene: mockScene, threads: () => 1, isolated: false };
    const loader = {} as Loader;
    const files: EditorFileActions = {
      loadFiles: () => {},
      cancelLoad: () => {},
      loadPhantom: () => {},
      loadSample: () => {},
      loadDemo: () => {},
    };

    await act(async () => {
      root = createRoot(container);
      root.render(
        createElement(
          SceneProvider,
          { store },
          createElement(
            EditorProvider,
            { editor },
            createElement(
              "div",
              null,
              createElement(MeshTopTools, { editor, engine, loader, files, onOpenHelp: () => {} }),
              createElement(MeshToolStrip, {}),
              createElement(ViewportQuickBar, {mode: "translate",
                wireframe: false,
                onSetMode,
                onResetView: () => {},
              }),
              createElement(FaceSelectionMarquee),
              createElement(SelectPanel, { store }),
              createElement(DeformPanel, { store }),
              createElement(PointsPanel, { store }),
              createElement(ModelingPanel),
              createElement(CollisionPanel, { scene: mockScene }),
              createElement(MeasurePanel, { scene: mockScene }),
              createElement(SectionPanel, { scene: mockScene }),
              createElement(ColorMapsPanel),
              createElement(MetrologyPanel),
            ),
          ),
        ),
      );
    });

    cleanups.push(async () => {
      await act(async () => root.unmount());
      container.remove();
      editor.dispose();
      editor.document.removeMesh(store, item);
      store.dispose();
    });

    // Switch to Select category -> Face Select tool button + SelectPanel lasso
    const selectTab = container.querySelector<HTMLButtonElement>('[data-ribbon-tab="select"]')!;
    await act(async () => {
      selectTab.click();
    });
    expect(editor.view.getSnapshot().activeTab).toBe("select");
    expect(container.querySelector('[data-tool-btn="faceSelect"]')).not.toBeNull();

    const lassoBtn = container.querySelector<HTMLButtonElement>('[data-select-tool="lasso"]')!;
    expect(lassoBtn).not.toBeNull();
    await act(async () => {
      lassoBtn.click();
    });
    expect(editor.toolState.getSnapshot().wave6.select.activeTool).toBe("lasso");

    // Marquee SVG renders when marquee state is active
    await act(async () => {
      setFaceSelectionMarquee({
        kind: "box",
        x0: 10,
        y0: 20,
        x1: 120,
        y1: 90,
        width: 400,
        height: 300,
      });
    });
    expect(container.querySelector('[data-select-marquee-overlay="true"]')).not.toBeNull();

    // Gizmo Scale button in ViewportQuickBar disarms active Wave 6 tools cleanly
    const scaleBtn = container.querySelector<HTMLButtonElement>('[data-vqb-action="scale"]')!;
    await act(async () => {
      scaleBtn.click();
    });
    expect(onSetMode).toHaveBeenCalledWith("scale");
    expect(editor.toolState.getSnapshot().wave6.select.activeTool).toBeNull();

    // Switch to Sculpt -> Deform tool button & DeformPanel ARAP algorithm
    const sculptTab = container.querySelector<HTMLButtonElement>('[data-ribbon-tab="sculpt"]')!;
    await act(async () => {
      sculptTab.click();
    });
    expect(container.querySelector('[data-tool-btn="deform"]')).not.toBeNull();
    const arapBtn = container.querySelector<HTMLButtonElement>('[data-deform-algo="arap"]')!;
    expect(arapBtn).not.toBeNull();
    await act(async () => {
      arapBtn.click();
    });
    expect(editor.toolState.getSnapshot().wave6.deform.algorithm).toBe("arap");

    // Print, Align, and Inspect category Wave 6 tool buttons exist
    await act(async () => {
      editor.openTool("faceSelect");
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-ribbon-tab="print"]')!.click();
    });
    expect(container.querySelector('[data-tool-btn="hollow"]')).not.toBeNull();
    expect(container.querySelector('[data-tool-btn="drain"]')).not.toBeNull();
    expect(container.querySelector('[data-tool-btn="stamp"]')).not.toBeNull();

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-ribbon-tab="align"]')!.click();
    });
    expect(container.querySelector('[data-tool-btn="points"]')).not.toBeNull();
    expect(container.querySelector('[data-tool-btn="collision"]')).not.toBeNull();
    expect(container.querySelector('[data-tool-btn="align"]')).not.toBeNull();

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-ribbon-tab="inspect"]')!.click();
    });
    expect(container.querySelector('[data-tool-btn="inspectMaps"]')).not.toBeNull();
    expect(container.querySelector('[data-tool-btn="inspectMetrology"]')).not.toBeNull();
    expect(container.querySelector("[data-inspect-maps]")).not.toBeNull();

    // CommandPalette Wave 6 items
    const cmds = buildCommandPaletteItems({ editor,
      items: editor.document.getSnapshot().items,
      selection: item.mesh,
      canUndo: false,
      canRedo: false,
      ortho: false,
      units: "mm",
      onSelectItem: () => {},
      onSetMode,
      onResetView: () => {},
      onUndo: () => {},
      onRedo: () => {},
      onOpenHelp: () => {},
    });
    const drainCmd = cmds.find((c) => c.id === "tool:print-drain-hole");
    expect(drainCmd).toBeDefined();
    drainCmd!.run();
    expect(editor.view.getSnapshot()).toMatchObject({ activeTab: "print", rightVisible: true });
    expect(editor.toolbox.getSnapshot()).toEqual({ tool: "drain", subTool: "drainHole" });
  });
});
