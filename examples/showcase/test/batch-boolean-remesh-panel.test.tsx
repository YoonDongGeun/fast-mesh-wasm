// @vitest-environment jsdom
// The Modeling panel's #254 sections wired to a real wasm Scene: the
// multi-mesh boolean lists the shift-clicked meshes and runs on three of
// them (undo restores them), and the isotropic remesh shows the triangle
// count and mean edge, defaults its target to that mean, and reports the
// counts before and after.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { MeshHandle, SceneLike } from "fast-mesh-wasm";
import { SceneProvider } from "fast-mesh-wasm/react";
import { createSceneStore, type SceneStore } from "fast-mesh-wasm/store";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { init, Scene } from "../../../packages/fast-mesh-wasm/dist/web.js";
import type { Engine } from "../src/app/App";
import type { Editor } from "../src/editor-core";
import type { Item } from "../src/editor-core/document/types";
import { MeshTopTools, MeshToolStrip } from "../src/editors/mesh/MeshToolStrip";
import { ModelingPanel } from "../src/features/mesh-edit/ui/ModelingPanel";
import { STATS_DELAY_MS } from "../src/features/mesh-edit/ux/use-edge-stats";
import { selectMesh } from "../src/features/select/ux/selection";
import type { Loader } from "../src/io/loader";
import type { EditorFileActions } from "../src/shell/editors/registry";
import { EditorProvider } from "../src/editor-core/react";
import { createTestEditor } from "./helpers/editor-harness";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() =>
  init(readFileSync(resolve(__dirname, "../../../packages/fast-mesh-wasm/dist/wasm/fast_mesh_wasm_bg.wasm"))),
);

const cleanups: (() => void)[] = [];

afterEach(() => {
  vi.useRealTimers();
  while (cleanups.length > 0) {
    cleanups.pop()?.();
  }
});

function addBox(store: SceneStore, editor: Editor, name: string, c: readonly [number, number, number]): Item {
  const [cx, cy, cz] = c;
  const [x0, x1, y0, y1, z0, z1] = [cx - 1, cx + 1, cy - 1, cy + 1, cz - 1, cz + 1];
  return editor.document.addMesh(store, {
    name,
    positions: Float64Array.from([x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1]),
    indices: Uint32Array.from([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 2, 3, 7, 2, 7, 6, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5]),
    center: [cx, cy, cz],
    radius: Math.sqrt(3),
    volumeId: null,
    preset: null,
  });
}

function liveTriangles(scene: SceneLike, mesh: MeshHandle): number {
  const idx = scene.views(mesh).indices();
  let n = 0;
  for (let k = 0; k + 2 < idx.length; k += 3) {
    if (idx[k] !== 0 || idx[k + 1] !== 0 || idx[k + 2] !== 0) {
      n++;
    }
  }
  return n;
}

function setup() {
  const scene = new Scene();
  const store = createSceneStore(scene);
  const { editor } = createTestEditor({ store, followStore: false, trackHistory: false });
  editor.document.follow(store);
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  cleanups.push(() => {
    act(() => root.unmount());
    container.remove();
    editor.dispose();
    store.dispose();
    scene.free();
  });
  const mount = () =>
    act(() => {
      root.render(
        createElement(
          SceneProvider,
          { store },
          createElement(EditorProvider, { editor }, createElement(ModelingPanel)),
        ),
      );
    });
  return { scene, store, editor, container, mount };
}

async function click(el: Element | null): Promise<void> {
  expect(el).not.toBeNull();
  await act(async () => {
    (el as HTMLElement).click();
    for (let k = 0; k < 10; k++) {
      await Promise.resolve();
    }
  });
}

async function setChecked(el: HTMLInputElement | null, checked: boolean): Promise<void> {
  expect(el).not.toBeNull();
  if (el!.checked !== checked) {
    await click(el);
  }
}

async function typeInto(el: HTMLInputElement | null, value: string): Promise<void> {
  expect(el).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, value);
    el!.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("Modeling panel: multi-mesh boolean", () => {
  it("lists the shift-clicked meshes and runs on three of them, one undo restoring them", async () => {
    const { scene, store, editor, container, mount } = setup();
    const a = addBox(store, editor, "A", [0, 0, 0]);
    const b = addBox(store, editor, "B", [1, 0, 0]);
    const c = addBox(store, editor, "C", [0, 1, 0]);
    selectMesh(editor.document, (m) => store.select(m), null, a.mesh, false);
    mount();

    const run = () => container.querySelector<HTMLButtonElement>("[data-batch-boolean-run]");
    // One mesh selected: not enough to run.
    expect(run()?.disabled).toBe(true);

    act(() => {
      selectMesh(editor.document, (m) => store.select(m), store.getSnapshot().selection, b.mesh, true);
      selectMesh(editor.document, (m) => store.select(m), store.getSnapshot().selection, c.mesh, true);
    });
    const listed = Array.from(container.querySelectorAll("[data-batch-boolean-inputs] li")).map((li) => li.textContent);
    expect(listed).toEqual(["A (primary)", "B", "C"]);
    expect(run()?.disabled).toBe(false);
    expect(run()?.textContent).toBe("Run on 3 meshes");

    // Primary minus the others, the inputs removed.
    await click(container.querySelector('[data-batch-boolean-op="subtract"]'));
    expect(container.querySelector('[data-batch-boolean-op="subtract"]')?.getAttribute("aria-pressed")).toBe("true");
    await setChecked(container.querySelector<HTMLInputElement>("[data-batch-boolean-keep]"), false);
    await click(run());

    const report = container.querySelector('[data-tool-report="Multi-mesh boolean"]');
    expect(report?.classList.contains("error")).toBe(false);
    expect(report?.textContent).toMatch(/^Multi-mesh boolean: Difference of 3 meshes → A: \d+ triangles/);
    expect(editor.document.getSnapshot().items).toEqual([a]);
    expect(store.getSnapshot().selection).toBe(a.mesh);

    act(() => store.undo());
    expect(editor.document.getSnapshot().items).toEqual([a, b, c]);
    expect([a, b, c].map((i) => liveTriangles(scene, i.mesh))).toEqual([12, 12, 12]);
  });

  it("keeps the inputs by default and adds the result as a new mesh", async () => {
    const { store, editor, container, mount } = setup();
    const inputs = [addBox(store, editor, "A", [0, 0, 0]), addBox(store, editor, "B", [1, 0, 0]), addBox(store, editor, "C", [0, 1, 0])];
    inputs.forEach((it, i) => selectMesh(editor.document, (m) => store.select(m), store.getSnapshot().selection, it.mesh, i > 0));
    mount();

    expect(container.querySelector<HTMLInputElement>("[data-batch-boolean-keep]")?.checked).toBe(true);
    expect(container.querySelector<HTMLSelectElement>("[data-batch-boolean-method]")?.value).toBe("manifold");
    await click(container.querySelector("[data-batch-boolean-run]"));
    expect(editor.document.getSnapshot().items.map((i) => i.name)).toEqual(["A", "B", "C", "A union +2"]);
    expect(container.querySelector('[data-tool-report="Multi-mesh boolean"]')?.textContent).toContain("inputs kept");
  });
});

describe("Mesh Edit tool strip", () => {
  it("opens each #254 tool section cleanly", async () => {
    const { scene, store, editor } = setup();
    const a = addBox(store, editor, "A", [0, 0, 0]);
    store.select(a.mesh);
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const engine: Engine = { mode: "local", scene, threads: () => 1, isolated: false };
    const loader = {} as Loader;
    const files: EditorFileActions = {
      loadFiles: () => {},
      cancelLoad: () => {},
      loadPhantom: () => {},
      loadSample: () => {},
      loadDemo: () => {},
    };
    cleanups.push(() => {
      act(() => root.unmount());
      host.remove();
      editor.dispose();
    });
    act(() => {
      root.render(
        createElement(
          SceneProvider,
          { store },
          createElement(
            EditorProvider,
            { editor },
            createElement(MeshTopTools, { editor, engine, loader, files, onOpenHelp: () => {} }),
            createElement(MeshToolStrip, {}),
            createElement(ModelingPanel),
          ),
        ),
      );
    });
    await click(host.querySelector('[data-ribbon-tab="edit"]'));
    for (const [tool, section] of [
      ["batchBoolean", "[data-batch-boolean-section]"],
      ["remesh", "[data-isotropic-section]"],
    ] as const) {
      await click(host.querySelector(`[data-tool-btn="${tool}"]`));
      expect(editor.toolbox.getSnapshot().tool).toBe(tool);
      expect(host.querySelector<HTMLElement>(section)).not.toBeNull();
    }
  });
});

describe("Modeling panel: isotropic remesh", () => {
  it("defaults the target to the mean edge length and reports the triangle counts", async () => {
    vi.useFakeTimers();
    const { scene, store, editor, container, mount } = setup();
    const a = addBox(store, editor, "A", [0, 0, 0]);
    store.select(a.mesh);
    mount();

    // A 2-unit cube: 12 triangles, edges 2 and the face diagonals 2√2.
    const mean = (8 * 2 + 4 * 2 * Math.SQRT2) / 12;
    const stats = container.querySelector("[data-isotropic-stats]")?.textContent ?? "";
    expect(stats).toContain("A: 12 triangles");
    const edge = container.querySelector<HTMLInputElement>("[data-isotropic-edge]");
    expect(Number(edge?.value)).toBeCloseTo(Number(mean.toPrecision(3)), 10);
    expect(container.querySelector("[data-isotropic-edge-mean]")?.getAttribute("aria-pressed")).toBe("true");

    await typeInto(edge, "0.5");
    expect(container.querySelector("[data-isotropic-edge-mean]")?.getAttribute("aria-pressed")).toBe("false");
    // About 24 / (√3/4 · 0.25) triangles.
    expect(container.querySelector("[data-isotropic-stats]")?.textContent).toContain("about 222 triangles");
    await typeInto(container.querySelector<HTMLInputElement>("[data-isotropic-iterations]"), "3");
    await setChecked(container.querySelector<HTMLInputElement>("[data-isotropic-creases]"), false);
    expect(container.querySelector("[data-isotropic-crease-angle]")).toBeNull();

    const repair = vi.spyOn(store, "repair");
    await click(container.querySelector("[data-isotropic-run]"));
    expect(repair).toHaveBeenCalledWith(a.mesh, {
      op: "remeshSurface",
      targetEdgeLength: 0.5,
      iterations: 3,
      lockBoundaries: true,
      lockCreases: false,
      mode: "isotropic",
    });
    const report = container.querySelector('[data-tool-report="Isotropic remesh"]');
    expect(report?.classList.contains("error")).toBe(false);
    const after = liveTriangles(scene, a.mesh);
    expect(after).toBeGreaterThan(12);
    expect(report?.textContent).toContain(`12 → ${after.toLocaleString("en")} triangles`);
    expect(report?.textContent).toContain("in 3 passes");

    // The statistics follow the remeshed mesh once it rests, and its undo.
    await act(async () => {
      store.commitFrame();
      vi.advanceTimersByTime(STATS_DELAY_MS + 1);
    });
    expect(container.querySelector("[data-isotropic-stats]")?.textContent).toContain(`A: ${after.toLocaleString("en")} triangles`);
    await act(async () => {
      store.undo();
      store.commitFrame();
      vi.advanceTimersByTime(STATS_DELAY_MS + 1);
    });
    expect(container.querySelector("[data-isotropic-stats]")?.textContent).toContain("A: 12 triangles");
  });
});
