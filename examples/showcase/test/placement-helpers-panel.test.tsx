// @vitest-environment jsdom
// The transform panel's placement helpers (#256) on the real engine: the
// buttons move, lay flat and bake the selected mesh, each one undo step;
// those that need clicks say what to click, and can be cancelled; the command
// palette offers the same.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("fast-mesh-wasm", async () => {
  return await import("../../../packages/fast-mesh-wasm/dist/web.js");
});

import { init, Scene } from "fast-mesh-wasm";
import { SceneProvider } from "fast-mesh-wasm/react";
import { createSceneStore, type SceneStore } from "fast-mesh-wasm/store";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Editor } from "../src/editor-core";
import type { Item } from "../src/editor-core/state/types";
import { EditorProvider } from "../src/editor-core/react";
import { TransformPanel } from "../src/features/transform/ui/TransformPanel";
import { readPlacedMesh } from "../src/features/transform/ux/placement-helpers";
import { worldBounds } from "../src/features/transform/ux/placement-math";
import { buildCommandPaletteItems } from "../src/shell/ux/command-registry";
import { createTestEditor } from "./helpers/editor-harness";
import { tap } from "./helpers/pointer";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const cleanups: (() => void)[] = [];

beforeAll(async () => {
  const candidates = [
    resolve(process.cwd(), "../../packages/fast-mesh-wasm/dist/wasm/fast_mesh_wasm_bg.wasm"),
    resolve(process.cwd(), "packages/fast-mesh-wasm/dist/wasm/fast_mesh_wasm_bg.wasm"),
  ];
  const wasmPath = candidates.find((p) => existsSync(p));
  if (!wasmPath) {
    throw new Error(`Missing prebuilt Wasm binary in: ${candidates.join(", ")}`);
  }
  await init(readFileSync(wasmPath));
});

afterEach(() => {
  for (const fn of cleanups.splice(0).reverse()) {
    fn();
  }
});

/** A box of half extents (1, 2, 3) centred on (10, 20, 30); triangles 10 and 11 are its +X face. */
function addBox(store: SceneStore, editor: Editor, name: string): Item {
  const [cx, cy, cz] = [10, 20, 30];
  const positions = Float64Array.from([
    cx - 1, cy - 2, cz - 3,
    cx + 1, cy - 2, cz - 3,
    cx + 1, cy + 2, cz - 3,
    cx - 1, cy + 2, cz - 3,
    cx - 1, cy - 2, cz + 3,
    cx + 1, cy - 2, cz + 3,
    cx + 1, cy + 2, cz + 3,
    cx - 1, cy + 2, cz + 3,
  ]);
  const indices = Uint32Array.from([
    0, 2, 1, 0, 3, 2,
    4, 5, 6, 4, 6, 7,
    0, 1, 5, 0, 5, 4,
    2, 3, 7, 2, 7, 6,
    0, 4, 7, 0, 7, 3,
    1, 2, 6, 1, 6, 5,
  ]);
  return editor.document.addMesh(store, {
    name,
    positions,
    indices,
    center: [cx, cy, cz],
    radius: Math.hypot(1, 2, 3),
    volumeId: null,
    preset: null,
  });
}

function setup() {
  const scene = new Scene();
  const store = createSceneStore(scene);
  const { editor } = createTestEditor({ store  });
  const item = addBox(store, editor, "Part");
  store.select(item.mesh);
  scene.clearHistory();
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(
      <SceneProvider store={store}>
        <EditorProvider editor={editor}>
          <TransformPanel mode="translate" onMode={() => {}} />
        </EditorProvider>
      </SceneProvider>,
    );
  });
  cleanups.push(() => {
    act(() => root.unmount());
    host.remove();
    editor.dispose();
    store.dispose();
    scene.free();
  });
  return { scene, store, editor, item, host };
}

async function click(el: Element | null): Promise<void> {
  expect(el).not.toBeNull();
  await act(async () => {
    (el as HTMLElement).click();
    await Promise.resolve();
    await Promise.resolve();
  });
}

function bounds(scene: Scene, item: Item) {
  const b = worldBounds(readPlacedMesh(scene, item.mesh))!;
  return { min: b.min.map((v) => v + 0), max: b.max.map((v) => v + 0) };
}

describe("placement helpers panel (#256)", () => {
  it("moves the centre and the bottom centre to the origin, one undo step each, reporting in the unit", async () => {
    const { scene, store, item, host } = setup();
    await click(host.querySelector('[data-placement-action="origin-center"]'));
    expect(bounds(scene, item)).toEqual({ min: [-1, -2, -3], max: [1, 2, 3] });
    expect(host.querySelector("[data-placement-report]")?.textContent).toContain("mm");
    await act(async () => {
      store.undo();
    });
    expect(scene.placement(item.mesh).translation).toEqual([0, 0, 0]);
    expect(scene.canUndo()).toBe(false);

    await click(host.querySelector('[data-placement-action="origin-bottom"]'));
    expect(bounds(scene, item)).toEqual({ min: [-1, -2, 0], max: [1, 2, 6] });

    // With Y up the bottom is the lowest Y.
    const upSelect = host.querySelector<HTMLSelectElement>("[data-placement-up]")!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
      setter?.call(upSelect, "y");
      upSelect.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await click(host.querySelector('[data-placement-action="origin-bottom"]'));
    expect(bounds(scene, item)).toEqual({ min: [-1, 0, -3], max: [1, 4, 3] });
    expect(host.querySelector("[data-placement-report]")?.className).toBe("report");
  });

  it("asks for a face to lay the mesh on, from the quick card too, and lays it on the one clicked", async () => {
    const { scene, store, editor, item, host } = setup();
    const lay = host.querySelector('[data-placement-action="lay-flat"]')!;
    const card = host.querySelector('[data-transform-card="lay-flat"]')!;
    const pressed = () => [lay, card].map((button) => button.getAttribute("aria-pressed"));
    const up = host.querySelector<HTMLSelectElement>("[data-placement-up]")!;
    await click(card);
    expect(editor.toolbox.getSnapshot()).toEqual({ tool: "placement", subTool: "layFlat" });
    expect(pressed()).toEqual(["true", "true"]);
    expect(up.disabled).toBe(true);
    expect(host.querySelector("[data-placement-prompt]")?.textContent).toBe("Click the face to lay the mesh on. Cancel");

    await click(host.querySelector("[data-placement-cancel]"));
    expect(editor.toolbox.getSnapshot()).toEqual({ tool: "placement", subTool: null });
    expect(pressed()).toEqual(["false", "false"]);
    expect(up.disabled).toBe(false);
    await click(lay);
    await click(lay);
    expect(host.querySelector("[data-placement-prompt]")).toBeNull();

    await click(lay);
    await act(async () => {
      tap(editor, [20, 20, 30], [11, 20, 30]);
      await vi.waitFor(() => expect(editor.toolbox.getSnapshot().subTool).toBeNull());
    });
    // The +X face now faces down on Z = 0; the box turned about its centre.
    expect(bounds(scene, item)).toEqual({ min: [7, 18, 0], max: [13, 22, 2] });
    expect(host.querySelector("[data-placement-report]")?.textContent).toBe("Laid flat on Z = 0");
    await act(async () => {
      store.undo();
    });
    expect(scene.canUndo()).toBe(false);
  });

  it("asks for one point after the other, and shows a report with the mesh it is about", async () => {
    const { store, editor, host } = setup();
    const other = addBox(store, editor, "Other");
    const prompt = () => host.querySelector("[data-placement-prompt]")?.textContent;
    await click(host.querySelector('[data-placement-action="align-points"]'));
    expect(prompt()).toMatch(/^Click point 1 of 2: .* turns onto \+Z\. Cancel$/);
    for (const y of [20, 20]) {
      await act(async () => {
        tap(editor, [20, 20, 30], [11, y, 30]);
        await new Promise((r) => setTimeout(r, 0));
      });
    }
    // Two clicks on one spot say no direction.
    const report = () => host.querySelector("[data-placement-report]");
    expect(prompt()).toBeUndefined();
    expect(report()?.className).toBe("report error");
    const mesh = store.getSnapshot().selection;
    await act(async () => store.select(other.mesh));
    expect(report()).toBeNull();
    await act(async () => store.select(mesh));
    expect(report()).not.toBeNull();
  });

  it("applies the transform as one undo step and reads 1x scale after", async () => {
    const { scene, store, item, host } = setup();
    await act(async () => {
      store.setPlacement(item.mesh, { rotation: [0, -1, 0, 1, 0, 0, 0, 0, 1], translation: [5, -7, 2], scale: [2, 1, 1] });
      scene.clearHistory();
    });
    const before = bounds(scene, item);
    const positions = Array.from(scene.views(item.mesh).positions());
    await click(host.querySelector('[data-placement-action="apply-transform"]'));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(scene.placement(item.mesh)).toEqual({ rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [0, 0, 0], scale: [1, 1, 1] });
    expect(bounds(scene, item)).toEqual(before);
    expect(host.querySelector<HTMLInputElement>('[data-transform-scale="x"]')?.value).toBe("1");
    expect(host.querySelector("[data-placement-report]")?.textContent).toContain("identity");
    await act(async () => {
      store.undo();
    });
    expect(scene.placement(item.mesh).translation).toEqual([5, -7, 2]);
    expect(Array.from(scene.views(item.mesh).positions())).toEqual(positions);
    expect(scene.canUndo()).toBe(false);
  });

  it("disables the helpers on a locked mesh", async () => {
    const { editor, item, host } = setup();
    await act(async () => editor.document.setMeshLocked(item.mesh, true));
    expect(host.querySelector<HTMLButtonElement>('[data-placement-action="origin-center"]')?.disabled).toBe(true);
    expect(host.querySelector<HTMLButtonElement>('[data-placement-action="lay-flat"]')?.disabled).toBe(true);
  });

  it("offers the helpers in the command palette", async () => {
    const { scene, store, editor, item } = setup();
    const ctx = { editor,
      items: editor.document.getSnapshot().items,
      selection: item.mesh,
      canUndo: false,
      canRedo: false,
      ortho: false,
      units: "mm" as const,
      onSelectItem: () => {},
      onSetMode: () => {},
      onResetView: () => {},
      onUndo: () => {},
      onRedo: () => {},
      onOpenHelp: () => {},
    };
    const cmds = buildCommandPaletteItems(ctx).filter((c) => c.id.startsWith("placement:"));
    expect(cmds.map((c) => c.id)).toEqual([
      "placement:origin-center",
      "placement:origin-bottom",
      "placement:lay-flat",
      "placement:align-points",
      "placement:datum-321",
      "placement:apply-transform",
    ]);
    await act(async () => cmds[0].run());
    expect(editor.view.getSnapshot().activeTab).toBe("select");
    expect(bounds(scene, item)).toEqual({ min: [-1, -2, -3], max: [1, 2, 3] });
    await act(async () => cmds[4].run());
    expect(editor.toolbox.getSnapshot()).toEqual({ tool: "placement", subTool: "datum321" });
    await act(async () => store.select(null));
    const disabled = buildCommandPaletteItems(ctx).filter((c) => c.id.startsWith("placement:") && c.disabled === true);
    expect(disabled).toHaveLength(cmds.length);
  });

  it("persists upAxis and alignTargetAxis across TransformPanel unmount/remount and matches CommandPalette execution", async () => {
    const scene = new Scene();
    const store = createSceneStore(scene);
    const { editor } = createTestEditor({ store  });
    const item = addBox(store, editor, "RemountPart");
    store.select(item.mesh);
    scene.clearHistory();

    const mountPanel = () => {
      const host = document.createElement("div");
      document.body.appendChild(host);
      const root = createRoot(host);
      act(() => {
        root.render(
          <SceneProvider store={store}>
            <EditorProvider editor={editor}>
              <TransformPanel mode="translate" onMode={() => {}} />
            </EditorProvider>
          </SceneProvider>,
        );
      });
      return {
        host,
        unmount: () => {
          act(() => root.unmount());
          host.remove();
        },
      };
    };

    const first = mountPanel();
    const selectSetter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!;
    await act(async () => {
      const upSelect = first.host.querySelector<HTMLSelectElement>("[data-placement-up]")!;
      selectSetter.call(upSelect, "y");
      upSelect.dispatchEvent(new Event("change", { bubbles: true }));
      const targetSelect = first.host.querySelector<HTMLSelectElement>("[data-placement-target]")!;
      selectSetter.call(targetSelect, "-x");
      targetSelect.dispatchEvent(new Event("change", { bubbles: true }));
    });
    first.unmount();

    // Remounted panel reads persisted options from editor.commands.transform.state (not hardcoded defaults).
    const second = mountPanel();
    expect(second.host.querySelector<HTMLSelectElement>("[data-placement-up]")?.value).toBe("y");
    expect(second.host.querySelector<HTMLSelectElement>("[data-placement-target]")?.value).toBe("-x");
    second.unmount();

    // Headless CommandPalette uses the same persisted upAxis ("y") after panel unmount.
    const originBottom = buildCommandPaletteItems({ editor,
      items: editor.document.getSnapshot().items,
      selection: item.mesh,
      canUndo: false,
      canRedo: false,
      ortho: false,
      units: "mm",
      onSelectItem: () => {},
      onSetMode: () => {},
      onResetView: () => {},
      onUndo: () => {},
      onRedo: () => {},
      onOpenHelp: () => {},
    }).find((c) => c.id === "placement:origin-bottom")!;
    originBottom.run();
    // With Y up, box bottom lies at Y = 0 rather than Z = 0.
    expect(bounds(scene, item)).toEqual({ min: [-1, 0, -3], max: [1, 4, 3] });

    editor.dispose();
    store.dispose();
    scene.free();
  });
});
