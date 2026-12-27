// @vitest-environment jsdom
// The Face Selection panel (#233) with the real engine, the outline over the
// viewport, and the highlight of the selected faces.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { SceneLike } from "fast-mesh-wasm";
import { createSceneStore, meshState, type SceneStore } from "fast-mesh-wasm/store";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type * as THREE from "three";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { init, Scene } from "../../../packages/fast-mesh-wasm/dist/web.js";
import type { Editor } from "../src/editor-core";
import { SelectPanel } from "../src/features/select/ui/SelectPanel";
import type { Item } from "../src/editor-core/state/types";
import { EditorProvider } from "../src/editor-core/react";
import { createTestEditor } from "./helpers/editor-harness";
import { buildSelectedFacesGeometry, FaceSelectionMarquee } from "../src/features/select/ui/FaceSelectionLayer";
import { FaceSelectTool } from "../src/features/select/tools/face-select-tool";
import { countLiveTriangles } from "../src/engine/ops/live-triangles";
import { combineFaceSelection, invertFaceSelection } from "../src/shared/domain/face-sets";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() =>
  init(
    readFileSync(
      resolve(__dirname, "../../../packages/fast-mesh-wasm/dist/wasm/fast_mesh_wasm_bg.wasm"),
    ),
  ),
);

const cleanups: (() => void)[] = [];

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()?.();
  }
});

function makeBoxGeometry(
  hx: number,
  hy: number,
  hz: number,
  cx = 0,
  cy = 0,
  cz = 0,
): { positions: Float64Array; indices: Uint32Array } {
  const x0 = cx - hx;
  const x1 = cx + hx;
  const y0 = cy - hy;
  const y1 = cy + hy;
  const z0 = cz - hz;
  const z1 = cz + hz;
  const positions = Float64Array.from([
    x0, y0, z0,
    x1, y0, z0,
    x1, y1, z0,
    x0, y1, z0,
    x0, y0, z1,
    x1, y0, z1,
    x1, y1, z1,
    x0, y1, z1,
  ]);
  const indices = Uint32Array.from([
    0, 2, 1, 0, 3, 2, // -Z
    4, 5, 6, 4, 6, 7, // +Z
    0, 1, 5, 0, 5, 4, // -Y
    2, 3, 7, 2, 7, 6, // +Y
    0, 4, 7, 0, 7, 3, // -X
    1, 2, 6, 1, 6, 5, // +X
  ]);
  return { positions, indices };
}

function createHarness(): { scene: Scene; store: SceneStore; editor: Editor } {
  const scene = new Scene();
  const store = createSceneStore(scene);
  const { editor } = createTestEditor({ store });
  cleanups.push(() => {
    store.dispose();
    scene.free();
  });
  return { scene, store, editor };
}

function addBoxItem(
  store: SceneStore,
  editor: Editor,
  name: string,
  opts: { hx?: number; hy?: number; hz?: number; cx?: number; cy?: number; cz?: number } = {},
): Item {
  const hx = opts.hx ?? 1;
  const hy = opts.hy ?? 1;
  const hz = opts.hz ?? 1;
  const { positions, indices } = makeBoxGeometry(hx, hy, hz, opts.cx ?? 0, opts.cy ?? 0, opts.cz ?? 0);
  const item = editor.document.addMesh(store, {
    name,
    positions,
    indices,
    center: [opts.cx ?? 0, opts.cy ?? 0, opts.cz ?? 0],
    radius: Math.hypot(hx, hy, hz),
    volumeId: null,
    preset: null,
  });
  return item;
}

function mountReact(element: React.ReactElement, editor: Editor): { container: HTMLDivElement; root: Root } {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(<EditorProvider editor={editor}>{element}</EditorProvider>);
  });
  cleanups.push(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });
  return { container, root };
}

async function clickAndFlush(button: Element): Promise<void> {
  await act(async () => {
    button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function setRangeValue(input: HTMLInputElement, value: string): Promise<void> {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await Promise.resolve();
  });
}

function liveTriangles(scene: SceneLike, mesh: Item["mesh"]): number {
  return countLiveTriangles(scene.views(mesh).indices());
}

describe("face selection", () => {
  it("combines selections across replace, add, subtract, and intersect modes cleanly", () => {
    const a = Uint32Array.of(5, 1, 3, 1);
    const b = Uint32Array.of(3, 8, 2);

    expect(Array.from(combineFaceSelection(a, b, "replace"))).toEqual([2, 3, 8]);
    expect(Array.from(combineFaceSelection(a, b, "add"))).toEqual([1, 2, 3, 5, 8]);
    expect(Array.from(combineFaceSelection(a, b, "subtract"))).toEqual([1, 5]);
    expect(Array.from(combineFaceSelection(a, b, "intersect"))).toEqual([3]);
    expect(Array.from(combineFaceSelection(a, Uint32Array.of(), "intersect"))).toEqual([]);
  });

  it("inverts selection while skipping dead [0, 0, 0] triangle slots", () => {
    const indices = Uint32Array.of(
      0, 1, 2, // tri 0 (live)
      0, 0, 0, // tri 1 (dead)
      1, 2, 3, // tri 2 (live)
      2, 3, 4, // tri 3 (live)
    );
    expect(countLiveTriangles(indices)).toBe(3);
    expect(Array.from(invertFaceSelection(indices, Uint32Array.of(0)))).toEqual([2, 3]);
    expect(Array.from(invertFaceSelection(indices, Uint32Array.of()))).toEqual([0, 2, 3]);
  });

  it("builds non-indexed highlight BufferGeometry skipping dead and out-of-range triangles", () => {
    const { positions, indices } = makeBoxGeometry(1, 2, 3);
    const geom = buildSelectedFacesGeometry(positions, indices, [2, 2, 99, 3]);
    cleanups.push(() => geom.dispose());

    const posAttr = geom.getAttribute("position") as THREE.BufferAttribute;
    expect(posAttr).toBeDefined();
    expect(posAttr.count).toBe(6); // 2 unique triangles * 3 vertices
    expect(geom.boundingSphere).not.toBeNull();
    // Both triangles 2 and 3 lie on the +Z face (z = +3).
    for (let i = 0; i < posAttr.count; i++) {
      expect(posAttr.getZ(i)).toBeCloseTo(3, 5);
    }

    const emptyGeom = buildSelectedFacesGeometry(positions, indices, []);
    cleanups.push(() => emptyGeom.dispose());
    expect(emptyGeom.getAttribute("position").count).toBe(0);
  });

  it("shows the outline that is dragged, and only then", () => {
    const { editor } = createHarness();
    const { marquee } = editor.toolbox.get(FaceSelectTool)!;
    const { container } = mountReact(<FaceSelectionMarquee />, editor);
    const outline = () => container.querySelector("[data-select-marquee]");
    expect(container.querySelector("[data-select-marquee-overlay]")).toBeNull();

    act(() => marquee.set({ kind: "box", points: [[20, 30], [120, 30], [120, 90], [20, 90]] }));
    expect(outline()?.getAttribute("data-select-marquee")).toBe("box");
    expect(outline()?.getAttribute("points")).toBe("20,30 120,30 120,90 20,90");

    // It follows without React drawing the page again.
    const drawn = outline();
    marquee.set({ kind: "box", points: [[20, 30], [140, 30], [140, 95], [20, 95]] });
    expect(outline()).toBe(drawn);
    expect(outline()?.getAttribute("points")).toBe("20,30 140,30 140,95 20,95");

    act(() => marquee.set({ kind: "lasso", points: [[10, 10], [80, 15], [50, 70]] }));
    expect(outline()?.getAttribute("data-select-marquee")).toBe("lasso");
    expect(outline()?.getAttribute("points")).toBe("10,10 80,15 50,70");
    act(() => marquee.set(null));
    expect(container.querySelector("[data-select-marquee-overlay]")).toBeNull();
  });
});

describe("the panel", () => {
  it("turns the ways of picking on and off, and keeps their settings in the tool", async () => {
    const { store, editor } = createHarness();
    const box = addBoxItem(store, editor, "Cube");
    store.select(box.mesh);
    const tool = editor.toolbox.get(FaceSelectTool)!;
    const { container } = mountReact(<SelectPanel />, editor);
    const press = (selector: string) => clickAndFlush(container.querySelector(selector)!);
    const range = (selector: string, value: string) =>
      setRangeValue(container.querySelector<HTMLInputElement>(selector)!, value);
    const pressed = () =>
      container.querySelector('[data-select-tool][aria-pressed="true"]')?.getAttribute("data-select-tool");

    expect(pressed()).toBe("off");
    await press('[data-select-tool="box"]');
    expect(editor.toolbox.getSnapshot()).toEqual({ tool: "faceSelect", subTool: "box" });
    expect(pressed()).toBe("box");
    await press('[data-select-tool="lasso"]');
    expect(pressed()).toBe("lasso");
    await press('[data-select-tool="off"]');
    expect(editor.toolbox.getSnapshot()).toEqual({ tool: "faceSelect", subTool: null });
    expect(pressed()).toBe("off");

    await press('[data-select-combine="add"]');
    await press('[data-select-adjacency="vertex"]');
    await press("[data-select-visible-only]");
    await press("[data-select-backface-cull]");
    await range("[data-select-island-max-faces]", "36");
    expect(tool.getSnapshot()).toMatchObject({
      combineMode: "add",
      visibleOnly: false,
      backfaceCull: false,
      islandMaxFaces: 36,
      adjacency: "vertex",
      report: null,
    });
    await range("[data-select-brush-radius]", "0.85");
    await range("[data-select-crease-angle]", "42");
    expect(tool.brush.getSnapshot()).toEqual({ radius: 0.85, report: null });
    expect(tool.crease.getSnapshot()).toEqual({ angleDeg: 42, report: null });
  });

  it("changes which faces are selected", async () => {
    const { store, editor } = createHarness();
    const box = addBoxItem(store, editor, "Cube");
    store.select(box.mesh);
    const { container } = mountReact(<SelectPanel />, editor);
    const press = (action: string) => clickAndFlush(container.querySelector(`[data-select-action="${action}"]`)!);
    const select = (...faces: number[]) =>
      act(() => editor.document.setSelectedFaces(box.id, Uint32Array.from(faces)));
    const selected = () => [...editor.document.getSnapshot().selectedFaces[box.id]];
    const readout = () => {
      const { selectCount, selectTotal } = container.querySelector<HTMLElement>("[data-select-readout]")!.dataset;
      return `${selectCount} / ${selectTotal}`;
    };
    const report = () => container.querySelector("[data-tool-report]")?.textContent;
    expect(readout()).toBe("0 / 12");

    select(2);
    await press("grow");
    const grown = selected();
    expect(grown.length).toBeGreaterThan(1);
    expect(readout()).toBe(`${grown.length} / 12`);
    expect(report()).toBe(`Grow: ${grown.length} faces selected`);
    await press("shrink");
    expect(selected().length).toBeLessThan(grown.length);

    select(2, 3);
    await press("invert");
    expect(selected()).toEqual([0, 1, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(report()).toBe("Invert: 10 faces selected");
    await press("fill-selection-holes");
    expect(selected()).toHaveLength(12);
    // Its neighbours decide about the one that is missing.
    select(0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10);
    await press("smooth-boundary");
    expect(report()).toBe("Smooth boundary: 12 faces selected");

    // To the mask of the sculpting tools, and back.
    select(2, 3);
    await press("to-mask");
    const mask = editor.document.getSnapshot().sculptMask;
    expect(mask).toMatchObject({ mesh: box.mesh, vertices: Uint32Array.of(4, 5, 6, 7), slots: 8 });
    expect(report()).toBe("Selection to mask: 4 vertices masked, of 2 faces");
    await press("clear");
    expect(selected()).toEqual([]);
    await press("from-mask");
    expect(selected()).toEqual([2, 3]);

    // The whole cube is one piece of twelve triangles.
    await press("select-islands");
    expect(selected()).toHaveLength(12);
    expect(report()).toBe("Small islands: 12 faces found, 12 selected");
  });

  it("extracts selected faces into a visible adopted mesh, splits, fills holes, deletes, and clears", async () => {
    const { scene, store, editor } = createHarness();
    const box = addBoxItem(store, editor, "SourceBox", { hx: 1, hy: 1, hz: 1 });
    store.select(box.mesh);

    const { container } = mountReact(<SelectPanel />, editor);
    const readout = () => container.querySelector("[data-select-readout]");

    // Select 2 triangles (+Z face) -> Extract creates a new visible adopted item.
    act(() => {
      editor.document.setSelectedFaces(box.id, Uint32Array.of(2, 3));
    });
    await clickAndFlush(container.querySelector('[data-select-action="extract"]')!);

    const itemsAfterExtract = editor.document.getSnapshot().items;
    expect(itemsAfterExtract).toHaveLength(2);
    const extractedItem = itemsAfterExtract[1];
    expect(extractedItem.name).toBe("SourceBox (Extract)");
    expect(meshState(store.getSnapshot(), extractedItem.mesh)?.desired.visible).toBe(true);
    expect(liveTriangles(scene, extractedItem.mesh)).toBe(2);
    expect(liveTriangles(scene, box.mesh)).toBe(12);

    // Split 2 triangles (-Z face: slots 0, 1) -> clears source selection & adopts visible split mesh.
    act(() => {
      editor.document.setSelectedFaces(box.id, Uint32Array.of(0, 1));
    });
    await clickAndFlush(container.querySelector('[data-select-action="split"]')!);

    const itemsAfterSplit = editor.document.getSnapshot().items;
    expect(itemsAfterSplit).toHaveLength(3);
    const splitItem = itemsAfterSplit[2];
    expect(splitItem.name).toBe("SourceBox (Detached)");
    expect(meshState(store.getSnapshot(), splitItem.mesh)?.desired.visible).toBe(true);
    expect(liveTriangles(scene, splitItem.mesh)).toBe(2);
    expect(editor.document.getSnapshot().selectedFaces[box.id].length).toBe(0);
    expect(liveTriangles(scene, box.mesh)).toBe(10);
    expect(readout()?.getAttribute("data-select-total")).toBe("10");

    // Fill Mesh Holes closes the clean open boundary left by split back to 12 triangles.
    await clickAndFlush(container.querySelector('[data-select-action="fill-holes"]')!);
    expect(liveTriangles(scene, box.mesh)).toBe(12);
    expect(readout()?.getAttribute("data-select-total")).toBe("12");

    // Delete 2 triangles -> reduces source mesh to 10 and clears selection cleanly.
    const liveIndices = scene.views(box.mesh).indices();
    const nextTwo: number[] = [];
    for (let t = 0; t * 3 + 2 < liveIndices.length && nextTwo.length < 2; t++) {
      const a = liveIndices[3 * t];
      const b = liveIndices[3 * t + 1];
      const c = liveIndices[3 * t + 2];
      if (a !== 0 || b !== 0 || c !== 0) {
        nextTwo.push(t);
      }
    }
    act(() => {
      editor.document.setSelectedFaces(box.id, Uint32Array.from(nextTwo));
    });
    await clickAndFlush(container.querySelector('[data-select-action="delete"]')!);
    expect(editor.document.getSnapshot().selectedFaces[box.id].length).toBe(0);
    expect(liveTriangles(scene, box.mesh)).toBe(10);
    expect(readout()?.getAttribute("data-select-total")).toBe("10");
    expect(readout()?.getAttribute("data-select-count")).toBe("0");
  });
});
