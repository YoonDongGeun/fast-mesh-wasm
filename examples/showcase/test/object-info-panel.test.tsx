import type { Editor } from "../src/editor-core";
import type { Item } from "../src/editor-core/document/types";
// @vitest-environment jsdom
// The object info box's wiring (#257) on the real engine: the selected
// mesh's numbers are the SDK's (counts, area, volume) in the unit setting;
// the world/local toggle; a placement move, an edit and their undo refresh
// it once they settle; a collapsed box reads nothing; the overlay controls
// set the app state; the quality report downloads with the shown map's
// readouts, all of the mesh as it is by then; and the angle's readout in the
// Measure panel.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("fast-mesh-wasm", async () => {
  return await import("../../../packages/fast-mesh-wasm/dist/web.js");
});

import { init, Scene } from "fast-mesh-wasm";
import { SceneProvider } from "fast-mesh-wasm/react";
import { createSceneStore, type SceneStore } from "fast-mesh-wasm/store";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { EditorProvider } from "../src/editor-core/react";
import { InspectMapsTool } from "../src/features/inspect/tools/inspect-maps-tool";
import { ColorMapsPanel } from "../src/features/inspect/ui/ColorMapsPanel";
import { MeasurePanel } from "../src/features/inspect/ui/MeasurePanel";
import { createTestEditor } from "./helpers/editor-harness";
import { ObjectInfoBox } from "../src/features/inspect/ui/ObjectInfoBox";
import { objectInfoOf } from "../src/features/inspect/ux/object-info-state";
import {
  LARGE_MEASURE_DELAY_MS,
  LARGE_MESH_TRIANGLES,
  OBJECT_INFO_REFRESH_MS,
  objectInfoProbe,
} from "../src/features/inspect/ux/use-object-info";
import { formatArea, formatLength, formatPoint, formatVolume } from "../src/shared/ux/units";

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

/** An axis-aligned box from `lo` to `hi`, outward-wound: 8 vertices, 12 triangles. */
function box(lo: [number, number, number], hi: [number, number, number]): { positions: Float64Array; indices: Uint32Array } {
  const p: number[] = [];
  for (const z of [lo[2], hi[2]]) {
    for (const y of [lo[1], hi[1]]) {
      for (const x of [lo[0], hi[0]]) {
        p.push(x, y, z);
      }
    }
  }
  const quads = [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ];
  const t: number[] = [];
  for (const [a, b, c, d] of quads) {
    t.push(a, b, c, a, c, d);
  }
  return { positions: Float64Array.from(p), indices: Uint32Array.from(t) };
}

function addPart(editor: Editor, store: SceneStore, name: string): Item {
  const about = { center: [2, 1, 0.5] as [number, number, number], radius: Math.hypot(2, 1, 0.5) };
  return editor.document.addMesh(store, { name, ...box([0, 0, 0], [4, 2, 1]), ...about, volumeId: null, preset: null });
}

function setup() {
  const scene = new Scene();
  const store = createSceneStore(scene);
  const { editor } = createTestEditor({ store });
  const a = addPart(editor, store, "part");
  store.select(a.mesh);
  store.commitFrame();
  cleanups.push(() => {
    store.dispose();
  });
  return { scene, store, editor, a };
}

/** Renders `node`, until `close` or the end of the test. */
function render(editor: Editor, store: SceneStore, node: ReactNode): { host: HTMLElement; close: () => void } {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  act(() => {
    root.render(
      <SceneProvider store={store}>
        <EditorProvider editor={editor}>{node}</EditorProvider>
      </SceneProvider>,
    );
  });
  const close = () => {
    act(() => {
      root.unmount();
    });
    host.remove();
  };
  cleanups.push(close);
  return { host, close };
}

function mount(editor: Editor, store: SceneStore, scene: Scene, withMeasure = false): HTMLElement {
  objectInfoOf(editor).set({ open: true });
  cleanups.push(() => editor.dispose());
  return render(
    editor,
    store,
    <>
      <ObjectInfoBox />
      {withMeasure ? <MeasurePanel scene={scene} /> : null}
    </>,
  ).host;
}

/** Shows a map on the selected mesh, in the Color Maps panel. Returns how to close that. */
async function showMap(editor: Editor, store: SceneStore, kind: "deviation" | "quality"): Promise<() => void> {
  const { host, close } = render(editor, store, <ColorMapsPanel />);
  await click(q(host, `[data-inspect-map-kind="${kind}"]`));
  await click(q(host, '[data-action="inspect-map-show"]'));
  expect(editor.document.getSnapshot().surfaceFieldValues).not.toBeNull();
  return close;
}

/** Catches what the page downloads. */
function catchDownloads(): Blob[] {
  const { createObjectURL, revokeObjectURL } = URL;
  const blobs: Blob[] = [];
  URL.createObjectURL = (blob: Blob) => `blob:${blobs.push(blob)}`;
  URL.revokeObjectURL = () => {};
  const clicked = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  cleanups.push(() => {
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    clicked.mockRestore();
  });
  return blobs;
}

const q = <T extends Element = HTMLElement>(host: HTMLElement, selector: string): T => {
  const el = host.querySelector<T>(selector);
  if (el === null) {
    throw new Error(`missing ${selector}`);
  }
  return el;
};

async function settle(ms = OBJECT_INFO_REFRESH_MS + 100): Promise<void> {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

async function click(el: HTMLElement): Promise<void> {
  await act(async () => {
    el.click();
    await new Promise((r) => setTimeout(r, 0));
  });
}

const value = (host: HTMLElement, key: string) => host.querySelector(`[data-info="${key}"]`)?.textContent ?? null;

describe("object info box (#257)", () => {
  it("shows the selected mesh's numbers, the SDK's measurements among them, in the unit setting", async () => {
    const { scene, store, editor, a } = setup();
    const host = mount(editor, store, scene);
    await settle(20);
    const sdk = scene.inspect.measure(a.mesh);
    expect(value(host, "triangles")).toBe(String(scene.triangleCount(a.mesh)));
    expect(value(host, "vertices")).toBe(String(scene.vertexCount(a.mesh)));
    expect(value(host, "edges")).toBe("18");
    expect(value(host, "components")).toBe(String(scene.inspect.analyze(a.mesh).components.length));
    expect(value(host, "area")).toBe(formatArea(sdk.area, "mm"));
    expect(value(host, "volume")).toBe(formatVolume(sdk.volume!, "mm"));
    expect(value(host, "size")).toBe("4 × 2 × 1 mm");
    expect(value(host, "min")).toBe(formatPoint([0, 0, 0], "mm"));
    expect(value(host, "max")).toBe(formatPoint([4, 2, 1], "mm"));
    expect(objectInfoProbe.mesh).toBe("part");
    expect(objectInfoProbe.info?.area).toBe(sdk.area);

    await act(async () => editor.view.setUnits("in"));
    expect(value(host, "area")).toBe(formatArea(sdk.area, "in"));
    expect(value(host, "volume")).toBe(formatVolume(sdk.volume!, "in"));
    expect(value(host, "mean-edge")).toBe(formatLength(objectInfoProbe.info!.meanEdge, "in"));
    expect(value(host, "max")).toBe(formatPoint([4, 2, 1], "in"));
  });

  it("follows a placement move and its undo, world-aligned or local", async () => {
    const { scene, store, editor, a } = setup();
    const host = mount(editor, store, scene);
    await settle(20);
    // A quarter turn about z and a move.
    await act(async () => {
      store.setPlacement(a.mesh, { rotation: [0, -1, 0, 1, 0, 0, 0, 0, 1], translation: [10, 0, 0] });
      store.commitFrame();
    });
    await settle();
    expect(value(host, "size")).toBe("2 × 4 × 1 mm");
    // x' = -y + 10 and y' = x: the eight corners through the engine's own placement.
    const placed = store.scene.placement(a.mesh);
    const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => {
      const p = [i & 1 ? 4 : 0, i & 2 ? 2 : 0, i & 4 ? 1 : 0];
      return [0, 1, 2].map((r) => [0, 1, 2].reduce((sum, c) => sum + placed.rotation[3 * r + c] * p[c], placed.translation[r]));
    });
    const world = objectInfoProbe.info!.world!;
    for (const k of [0, 1, 2]) {
      expect(world.min[k]).toBeCloseTo(Math.min(...corners.map((c) => c[k])), 6);
      expect(world.max[k]).toBeCloseTo(Math.max(...corners.map((c) => c[k])), 6);
    }
    expect(world.min.map((x) => Math.round(x))).toEqual([8, 0, 0]);
    expect(world.max.map((x) => Math.round(x))).toEqual([10, 4, 1]);
    // The local frame keeps the mesh's own box.
    await click(q(host, '[data-info-space="local"]'));
    expect(objectInfoOf(editor).getSnapshot().space).toBe("local");
    expect(value(host, "size")).toBe("4 × 2 × 1 mm");
    expect(value(host, "min")).toBe(formatPoint([0, 0, 0], "mm"));
    await click(q(host, '[data-info-space="world"]'));

    await act(async () => {
      store.undo();
      store.commitFrame();
    });
    await settle();
    expect(value(host, "size")).toBe("4 × 2 × 1 mm");
    expect(value(host, "min")).toBe(formatPoint([0, 0, 0], "mm"));
  });

  it("refreshes after an edit and its undo once they settle, and reads nothing while collapsed", async () => {
    const { scene, store, editor, a } = setup();
    const host = mount(editor, store, scene);
    await settle(20);
    const refreshes = objectInfoProbe.refreshes;
    await act(async () => {
      scene.edit(a.mesh, [{ op: "setPositions", vertices: [7], positions: Float64Array.from([8, 2, 1]) }]);
      store.commitFrame();
    });
    // Not before the burst settles.
    expect(value(host, "max")).toBe(formatPoint([4, 2, 1], "mm"));
    await settle();
    expect(value(host, "max")).toBe(formatPoint([8, 2, 1], "mm"));
    expect(value(host, "area")).toBe(formatArea(scene.inspect.measure(a.mesh).area, "mm"));
    expect(objectInfoProbe.refreshes).toBe(refreshes + 1);

    await act(async () => {
      scene.undo();
      store.commitFrame();
    });
    await settle();
    expect(value(host, "max")).toBe(formatPoint([4, 2, 1], "mm"));

    // Collapsed: no readouts, and edits cost nothing.
    await click(q(host, '[data-action="object-info-toggle"]'));
    expect(q(host, '[data-action="object-info-toggle"]').getAttribute("aria-expanded")).toBe("false");
    expect(host.querySelector("[data-object-info]")).toBeNull();
    const collapsed = objectInfoProbe.refreshes;
    await act(async () => {
      scene.edit(a.mesh, [{ op: "setPositions", vertices: [7], positions: Float64Array.from([9, 2, 1]) }]);
      store.commitFrame();
    });
    await settle();
    expect(objectInfoProbe.refreshes).toBe(collapsed);
    // Opening reads the mesh as it is now.
    await click(q(host, '[data-action="object-info-toggle"]'));
    await settle(20);
    expect(value(host, "max")).toBe(formatPoint([9, 2, 1], "mm"));

    // Without a selection it asks for one.
    await act(async () => {
      store.select(null);
      store.commitFrame();
    });
    expect(host.textContent).toContain("Select a mesh");
  });

  it("keeps the topology through moved vertices, and waits for a held stroke", async () => {
    const { scene, store, editor, a } = setup();
    const host = mount(editor, store, scene);
    await settle(20);
    const builds = objectInfoProbe.topologyBuilds;
    const edit = async (x: number) => {
      await act(async () => {
        scene.edit(a.mesh, [{ op: "setPositions", vertices: [7], positions: Float64Array.from([x, 2, 1]) }]);
        store.commitFrame();
      });
    };
    await edit(8);
    await settle();
    expect(value(host, "max")).toBe(formatPoint([8, 2, 1], "mm"));
    expect(objectInfoProbe.topologyBuilds).toBe(builds);
    // Removed triangles change the counts: built again.
    await act(async () => {
      scene.edit(a.mesh, [{ op: "removeTriangles", triangles: [0, 1] }]);
      store.commitFrame();
    });
    await settle();
    expect(value(host, "triangles")).toBe("10");
    expect(value(host, "volume")).toBe("none (open mesh)");
    expect(objectInfoProbe.topologyBuilds).toBe(builds + 1);

    const stroke = editor.transactions.begin({ label: "Stroke" });
    await edit(9);
    await settle(3 * OBJECT_INFO_REFRESH_MS);
    expect(value(host, "max")).toBe(formatPoint([8, 2, 1], "mm"));
    void stroke?.commit();
    await settle();
    expect(value(host, "max")).toBe(formatPoint([9, 2, 1], "mm"));
  });

  it("on a large mesh waits for the brush to be put down, and measures after a longer rest", async () => {
    const { scene, store, editor } = setup();
    // A flat grid just past the limit.
    const n = Math.ceil(Math.sqrt(LARGE_MESH_TRIANGLES / 2)) + 1;
    const positions = new Float64Array((n + 1) * (n + 1) * 3);
    const indices = new Uint32Array(n * n * 6);
    for (let j = 0, k = 0; j <= n; j++) {
      for (let i = 0; i <= n; i++, k++) {
        positions.set([i, j, 0], 3 * k);
        if (i < n && j < n) {
          indices.set([k, k + 1, k + n + 2, k, k + n + 2, k + n + 1], 6 * (j * n + i));
        }
      }
    }
    const big = editor.document.addMesh(store, { name: "big", positions, indices, center: [n / 2, n / 2, 0], radius: n, volumeId: null, preset: null });
    store.select(big.mesh);
    store.commitFrame();
    const host = mount(editor, store, scene);
    await settle(20);
    // The buffers' numbers are there at once, the measurement after the rest.
    expect(value(host, "triangles")).toBe((2 * n * n).toLocaleString("en"));
    expect(value(host, "components")).toBe("1");
    expect(value(host, "area")).toBe("measuring…");
    expect(q(host, "[data-object-info]").getAttribute("aria-busy")).toBe("true");
    await settle(LARGE_MEASURE_DELAY_MS + 300);
    expect(value(host, "area")).toBe(formatArea(scene.inspect.measure(big.mesh).area, "mm"));
    expect(q(host, "[data-object-info]").getAttribute("aria-busy")).toBe("false");

    // A brush in hand: the stroke's change waits, and the box says so.
    const measured = value(host, "area");
    const refreshes = objectInfoProbe.refreshes;
    await act(async () => editor.openTool("sculpt", "mask"));
    expect(host.textContent).toContain("once the brush is put down");
    await act(async () => {
      scene.edit(big.mesh, [{ op: "setPositions", vertices: [0], positions: Float64Array.from([-50, 0, 0]) }]);
      store.commitFrame();
    });
    await settle(LARGE_MEASURE_DELAY_MS + 300);
    expect(value(host, "min")).toBe(formatPoint([0, 0, 0], "mm"));
    expect(objectInfoProbe.refreshes).toBe(refreshes);
    await act(async () => editor.toolbox.back());
    await settle();
    expect(value(host, "min")).toBe(formatPoint([-50, 0, 0], "mm"));
    // Until it is measured again the last area shows, dimmed.
    expect(value(host, "area")).toBe(measured);
    expect(q(host, '[data-info="area"]').className).toBe("stale");
    await settle(LARGE_MEASURE_DELAY_MS + 300);
    expect(q(host, '[data-info="area"]').className).toBe("");
    expect(objectInfoProbe.info?.area).toBe(scene.inspect.measure(big.mesh).area);
    expect(host.textContent).not.toContain("once the brush is put down");
  }, 20_000);

  it("drives the bounding box and normals overlays through the app state", async () => {
    const { scene, store, editor } = setup();
    const host = mount(editor, store, scene);
    await settle(20);
    await click(q(host, "[data-object-info-box]"));
    expect(objectInfoOf(editor).getSnapshot().showBox).toBe(true);
    expect(host.querySelector("[data-normals-length]")).toBeNull();
    await click(q(host, '[data-normals-mode="vertex"]'));
    expect(objectInfoOf(editor).getSnapshot().normals).toBe("vertex");
    const slider = q<HTMLInputElement>(host, "[data-normals-length]");
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(slider, "0.1");
      slider.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(objectInfoOf(editor).getSnapshot().normalsScale).toBeCloseTo(0.1, 12);
    // The length reads in the unit setting.
    expect(host.textContent).toContain(formatLength(0.1 * Math.hypot(2, 1, 0.5), "mm"));
    await click(q(host, '[data-normals-mode="off"]'));
    expect(objectInfoOf(editor).getSnapshot().normals).toBe("off");
  });

  it("downloads the quality report with the repair analysis and the shown map's readouts", async () => {
    const { scene, store, editor } = setup();
    const host = mount(editor, store, scene);
    await settle(20);
    await showMap(editor, store, "quality");
    const blobs = catchDownloads();

    await click(q(host, '[data-action="object-info-report-csv"]'));
    await settle(20);
    expect(blobs).toHaveLength(1);
    expect(objectInfoProbe.lastReport).toMatchObject({ format: "csv", fileName: "part-quality.csv" });
    const csv = await blobs[0].text();
    expect(csv).toContain("Object,Triangles,12,");
    expect(csv).toContain(`Object,Surface area,${scene.inspect.measure(editor.document.getSnapshot().items[0].mesh).area},mm^2`);
    expect(csv).toContain("Repair analysis,Clean,yes,");
    expect(csv).toContain("Inspect map,Metric,Aspect ratio,");
    expect(csv).toContain("Inspect map,Triangles measured,12,");

    await click(q(host, '[data-action="object-info-report-html"]'));
    await settle(20);
    expect(objectInfoProbe.lastReport).toMatchObject({ format: "html", fileName: "part-quality.html" });
    const html = await blobs[1].text();
    expect(html).toContain("<h2>Inspect map</h2>");
    expect(blobs[1].type).toBe("text/html");
  });

  it("reports the mesh as it is, not as the repair panel and the map found it before", async () => {
    const { scene, store, editor, a } = setup();
    const host = mount(editor, store, scene);
    (await showMap(editor, store, "quality"))();
    // What the repair panel leaves behind, with self-intersections looked for.
    const analysis = scene.inspect.analyze(a.mesh, { selfIntersection: true });
    editor.document.setRepairAnalysis({ mesh: a.mesh, analysis });
    await act(async () => {
      scene.edit(a.mesh, [{ op: "removeTriangles", triangles: [0, 1] }]);
      store.commitFrame();
    });
    await settle();
    const blobs = catchDownloads();
    await click(q(host, '[data-action="object-info-report-csv"]'));
    await settle(20);
    const csv = await blobs[0].text();
    expect(csv).toContain("Object,Triangles,10,");
    expect(csv).toContain("Repair analysis,Clean,no,");
    expect(csv).toContain("Repair analysis,Holes,1,");
    expect(csv).toContain("Repair analysis,Self-intersections,no,");
    expect(csv).toContain("Inspect map,Triangles measured,10,");
  });

  it("leaves a map out of the report that other colours took the place of", async () => {
    const { scene, store, editor } = setup();
    const host = mount(editor, store, scene);
    (await showMap(editor, store, "quality"))();
    const blobs = catchDownloads();
    await click(q(host, '[data-action="object-info-report-csv"]'));
    await settle(20);
    expect(await blobs[0].text()).toContain("Inspect map,Mapped mesh,part,");
    const { applyField } = editor.toolbox.get(InspectMapsTool)!.commands;
    await act(async () => void (await applyField.execute({ mode: "meanCurvature" })));
    expect(editor.document.getSnapshot().surfaceField.mode).toBe("meanCurvature");
    await click(q(host, '[data-action="object-info-report-csv"]'));
    await settle(20);
    expect(await blobs[1].text()).not.toContain("Inspect map");
  });

  it("reports the rest when the reference of the map goes while the report is made", async () => {
    const { scene, store, editor } = setup();
    const reference = addPart(editor, store, "design");
    const host = mount(editor, store, scene);
    (await showMap(editor, store, "deviation"))();
    const blobs = catchDownloads();
    await click(q(host, '[data-action="object-info-report-csv"]'));
    await settle(20);
    expect(await blobs[0].text()).toContain("Inspect map,Reference mesh,design,");
    await act(async () => {
      q(host, '[data-action="object-info-report-csv"]').click();
      editor.document.removeMesh(store, reference);
    });
    await settle(20);
    const csv = await blobs[1].text();
    expect(csv).toContain("Repair analysis,Clean,yes,");
    expect(csv).not.toContain("Inspect map");
  });

  it("reads the angle out in the Measure panel", async () => {
    const { scene, store, editor } = setup();
    const host = mount(editor, store, scene, true);
    await click(q(host, '[data-action="inspect-angle"]'));
    expect(q(host, '[data-action="inspect-angle"]').getAttribute("aria-pressed")).toBe("true");
    expect(host.textContent).toContain("Click three vertices");
    expect(host.querySelector('[data-readout="angle"]')).toBeNull();
    await act(async () => objectInfoOf(editor).set({ angle: [[4, 0, 0]] }));
    expect(q(host, '[data-readout="angle"]').textContent).toContain("1 of 3 points");
    await act(async () =>
      objectInfoOf(editor).set({
        angle: [
          [4, 0, 0],
          [0, 0, 0],
          [0, 2, 0],
        ],
      }),
    );
    expect(q(host, "[data-angle-degrees]").textContent).toBe("90.0°");
    expect(q(host, '[data-readout="angle"]').textContent).toContain(`${formatLength(4, "mm")}, ${formatLength(2, "mm")}`);
    await click(q(host, '[data-action="angle-clear"]'));
    expect(objectInfoOf(editor).getSnapshot().angle).toEqual([]);
  });
});
