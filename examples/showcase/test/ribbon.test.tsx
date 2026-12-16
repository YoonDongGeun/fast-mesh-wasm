// @vitest-environment jsdom
// Workspace tabs, single active right inspector slot matching,
// EditorTopBar + MeshToolStrip + ViewportQuickBar + SculptToolbox DOM preservation tests (#228).
import type { MeshHandle, Scene } from "fast-mesh-wasm";
import { SceneProvider } from "fast-mesh-wasm/react";
import { createSceneStore } from "fast-mesh-wasm/store";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Engine } from "../src/engine/types";
import { AppState } from "../src/app/state/app-state";
import { MeshToolStrip } from "../src/editors/mesh/MeshToolStrip";
import { ViewportQuickBar } from "../src/editors/mesh/ViewportQuickBar";
import { registerBuiltinEditors } from "../src/editors/register-builtin";
import { EditorProvider } from "../src/editor-core/react";
import { createTestEditor } from "./helpers/editor-harness";
import { SculptToolbox } from "../src/features/sculpt/ui/Toolbox";
import type { Loader } from "../src/io/loader";
import type { EditorFileActions } from "../src/shell/editors/registry";
import { EditorTopBar } from "../src/shell/ui/EditorTopBar";
import { tabMatchesSlot, WORKBENCH_TABS } from "../src/shell/ux/workbench-tabs";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const cleanups: (() => Promise<void> | void)[] = [];

afterEach(async () => {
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
  } as unknown as Scene;
}

describe("Workbench Tabs & Shell Slot Routing (#228)", () => {
  it("maps each workspace tab to a focused active inspector slot without stacking all domains", () => {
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

    expect(tabMatchesSlot("repair", "repair")).toBe(true);
    expect(tabMatchesSlot("repair", "modeling")).toBe(false);
    expect(tabMatchesSlot("repair", "volume")).toBe(false);

    expect(tabMatchesSlot("sculpt", "sculpt")).toBe(true);
    expect(tabMatchesSlot("sculpt", "repair")).toBe(false);

    expect(tabMatchesSlot("align", "align")).toBe(true);
    expect(tabMatchesSlot("align", "collision")).toBe(true);
    expect(tabMatchesSlot("align", "inspect")).toBe(false);

    expect(tabMatchesSlot("volume", "volume")).toBe(true);
    expect(tabMatchesSlot("inspect", "inspect")).toBe(true);
  });

  it("renders EditorTopBar, MeshToolStrip, ViewportQuickBar, and SculptToolbox cleanly", async () => {
    registerBuiltinEditors();
    const scene = createMockScene();
    const { store, app, editor } = createTestEditor({
      store: createSceneStore(scene),
      followStore: false,
      trackHistory: false,
    });
    const item = app.addMesh(store, {
      name: "SculptSphere",
      positions: Float64Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      indices: Uint32Array.from([0, 1, 2]),
      center: [0, 0, 0],
      radius: 1,
      volumeId: null,
      preset: null,
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const onSetMode = vi.fn();
    let root: Root;
    const engine: Engine = { mode: "local", scene, threads: () => 1, isolated: false };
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
              createElement(EditorTopBar, {
                app,
                editor,
                engine,
                loader,
                files,
                onOpenHelp: () => {},
              }),
              createElement(MeshToolStrip, { app }),
              createElement(ViewportQuickBar, {
              app,
              mode: "translate",
              wireframe: false,
              onSetMode,
              onResetView: () => {},
            }),
              createElement(SculptToolbox, { app, selection: item.mesh }),
            ),
          ),
        ),
      );
    });

    cleanups.push(async () => {
      await act(async () => root.unmount());
      container.remove();
      app.removeMesh(store, item);
      editor.dispose();
      store.dispose();
    });

    const topbar = container.querySelector(".editor-topbar");
    const toolstrip = container.querySelector(".mesh-toolstrip");
    expect(topbar).not.toBeNull();
    expect(toolstrip).not.toBeNull();
    expect(topbar?.contains(toolstrip)).toBe(false);

    expect(topbar?.querySelector('[data-action="undo"]')).not.toBeNull();
    expect(topbar?.querySelector('[data-action="redo"]')).not.toBeNull();
    expect(topbar?.querySelector('[data-action="command-palette"]')).not.toBeNull();
    expect(topbar?.querySelector('[data-action="ribbon-units"]')).not.toBeNull();
    expect(topbar?.querySelector('[data-action="help"]')).not.toBeNull();
    expect(topbar?.querySelectorAll("[data-ribbon-tab]").length).toBe(7);

    const radiusInput = container.querySelector('label.field[title="Brush radius"] input');
    const inflateBtn = container.querySelector<HTMLButtonElement>('[data-action="sculpt-tool-inflate"]');
    expect(radiusInput).not.toBeNull();
    expect(inflateBtn).not.toBeNull();
    expect(inflateBtn?.disabled).toBe(false);

    // Clicking a category tab activates its toolstrip.
    const sculptTabBtn = container.querySelector<HTMLButtonElement>('[data-ribbon-tab="sculpt"]')!;
    await act(async () => {
      sculptTabBtn.click();
    });
    expect(app.getSnapshot().activeTab).toBe("sculpt");
    expect(toolstrip?.querySelector('[data-tool-btn="sculpt"]')).not.toBeNull();

    // Arming sculpt then clicking Scale in ViewportQuickBar disarms sculpt cleanly.
    await act(async () => {
      inflateBtn?.click();
    });
    expect(app.getSnapshot().sculpt?.tool).toBe("inflate");

    const scaleBtn = container.querySelector<HTMLButtonElement>('[data-vqb-action="scale"]')!;
    await act(async () => {
      scaleBtn.click();
    });
    expect(onSetMode).toHaveBeenCalledWith("scale");
    expect(app.getSnapshot().sculpt).toBeNull();
  });
});
