import type { Editor } from "../src/editor-core";
// @vitest-environment jsdom
// The inspect maps' wiring (#251) in the Color Maps panel, on the real
// engine: each map colours the selected mesh through the surface field
// overlay with a legend and the SDK's readouts; the tolerance restyles
// without a new query; units follow the setting; an edit and its undo
// refresh the map; the surface field and the maps take the overlay from each
// other; Clear and removing the reference clear it.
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
import { createRoot, type Root } from "react-dom/client";
import { EditorProvider } from "../src/editor-core/react";
import { ColorMapsPanel } from "../src/features/inspect/ui/ColorMapsPanel";
import { createTestEditor } from "./helpers/editor-harness";
import { INSPECT_MAP_REFRESH_MS, inspectMapProbe } from "../src/features/inspect/ux/use-inspect-maps";
import { formatArea, formatLength } from "../src/shared/ux/units";
import { formatDistance } from "../src/features/collision/ux/collision-math";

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

/** An axis-aligned cube of half-width `h`, outward-wound: 8 vertices, 12 triangles. */
function cube(h: number): { positions: Float64Array; indices: Uint32Array } {
  const p: number[] = [];
  for (const z of [-h, h]) {
    for (const y of [-h, h]) {
      for (const x of [-h, h]) {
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

function setup() {
  const scene = new Scene();
  const store = createSceneStore(scene);
  const { editor } = createTestEditor({ store });
  const add = (name: string, h: number) => {
    const data = cube(h);
    return editor.document.addMesh(store, {
      name,
      positions: data.positions,
      indices: data.indices,
      center: [0, 0, 0],
      radius: h * Math.sqrt(3),
      volumeId: null,
      preset: null,
    });
  };
  const a = add("inner", 1);
  const b = add("outer", 1.25);
  store.select(a.mesh);
  store.commitFrame();
  cleanups.push(() => {
    store.dispose();
  });
  return { scene, store, editor, a, b };
}

function mount(editor: Editor, store: SceneStore): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  act(() => {
    root.render(
      <SceneProvider store={store}>
        <EditorProvider editor={editor}>
          <ColorMapsPanel />
        </EditorProvider>
      </SceneProvider>,
    );
  });
  cleanups.push(() => {
    act(() => {
      root.unmount();
    });
    host.remove();
    editor.dispose();
  });
  return host;
}

const q = <T extends Element = HTMLElement>(host: HTMLElement, selector: string): T => {
  const el = host.querySelector<T>(selector);
  if (el === null) {
    throw new Error(`missing ${selector}`);
  }
  return el;
};

async function click(el: HTMLElement): Promise<void> {
  await act(async () => {
    el.click();
    await new Promise((r) => setTimeout(r, 0));
  });
}

async function settle(ms = INSPECT_MAP_REFRESH_MS + 100): Promise<void> {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

const readout = (host: HTMLElement) => host.querySelector("[data-inspect-map-readout]")?.textContent ?? null;

describe("inspect maps section (#251)", () => {
  it("shows a deviation map with the SDK's readouts, a legend and a tolerance band", async () => {
    const { scene, store, editor, a, b } = setup();
    const host = mount(editor, store);
    expect(q(host, '[data-inspect-map-kind="deviation"]').getAttribute("aria-pressed")).toBe("true");

    const runs = inspectMapProbe.runs;
    await click(q(host, '[data-action="inspect-map-show"]'));
    const sdk = scene.inspect.meshDeviation(a.mesh, b.mesh, { signed: false });
    const overlay = editor.document.getSnapshot().surfaceFieldValues;
    expect(overlay?.mesh).toBe(a.mesh);
    expect(Array.from(overlay?.values ?? [])).toEqual(Array.from(sdk.vertexDeviations));
    expect(overlay?.band ?? null).toBeNull();
    expect(readout(host)).toContain(`max ${formatLength(sdk.max, "mm")}`);
    expect(readout(host)).toContain(`mean ${formatLength(sdk.mean, "mm")}`);
    expect(readout(host)).toContain(`RMS ${formatLength(sdk.rms, "mm")}`);
    expect(readout(host)).toContain("to outer");
    expect(host.querySelector("[data-inspect-maps] .legend-bar")).not.toBeNull();
    expect(inspectMapProbe.runs).toBe(runs + 1);
    expect(inspectMapProbe.shown).toMatchObject({ kind: "deviation", mesh: "inner", reference: "outer" });

    // The tolerance band restyles without a new query.
    await click(q(host, "[data-inspect-map-tolerance-on]"));
    expect(editor.document.getSnapshot().surfaceFieldValues?.band).toMatchObject({ lo: -0.1, hi: 0.1 });
    expect(editor.document.getSnapshot().surfaceFieldValues?.values).toBe(overlay?.values);
    expect(q(host, "[data-legend-band]").textContent).toContain("within 0.1 mm");
    expect(inspectMapProbe.runs).toBe(runs + 1);

    // Units follow the setting.
    await act(async () => editor.view.setUnits("in"));
    expect(readout(host)).toContain(`max ${formatLength(sdk.max, "in")}`);
    expect(q(host, "[data-legend-band]").textContent).toContain("in");

    // Signed runs the query again.
    await click(q(host, "[data-inspect-map-signed]"));
    const signed = scene.inspect.meshDeviation(a.mesh, b.mesh, { signed: true });
    expect(readout(host)).toContain(`max ${formatLength(signed.max, "in")}`);
    expect(readout(host)).toContain("signed, to outer");
    expect(inspectMapProbe.runs).toBe(runs + 2);

    // Clear removes it.
    await click(q(host, '[data-action="inspect-map-clear"]'));
    expect(editor.document.getSnapshot().surfaceFieldValues).toBeNull();
    expect(readout(host)).toBeNull();
    expect(inspectMapProbe.shown).toBeNull();
  });

  it("shows the map that is on its way though the one before is restyled meanwhile", async () => {
    const { scene, store, editor } = setup();
    const host = mount(editor, store);
    await click(q(host, '[data-action="inspect-map-show"]'));
    const find = scene.inspect.meshDeviation.bind(scene.inspect);
    let found = () => {};
    vi.spyOn(scene.inspect, "meshDeviation").mockImplementation(
      (...asked) => new Promise((resolve) => (found = () => resolve(find(...asked)))) as never,
    );
    await click(q(host, "[data-inspect-map-signed]"));
    await click(q(host, "[data-inspect-map-tolerance-on]"));
    expect(readout(host)).toContain("unsigned, to outer");
    expect(editor.document.getSnapshot().surfaceFieldValues?.band).toMatchObject({ lo: -0.1, hi: 0.1 });
    await act(async () => found());
    expect(readout(host)).not.toContain("unsigned");
    expect(readout(host)).toContain("signed, to outer");
    expect(editor.document.getSnapshot().surfaceFieldValues?.band).toMatchObject({ lo: -0.1, hi: 0.1 });
  });

  it("refreshes on an edit and its undo, and clears when the reference goes", async () => {
    const { scene, store, editor, a, b } = setup();
    const host = mount(editor, store);
    await click(q(host, '[data-action="inspect-map-show"]'));
    const before = scene.inspect.meshDeviation(a.mesh, b.mesh).max;
    expect(readout(host)).toContain(`max ${formatLength(before, "mm")}`);

    // Pull one corner far out of the reference: the map follows once the edit settles.
    const runs = inspectMapProbe.runs;
    await act(async () => {
      scene.edit(a.mesh, [{ op: "setPositions", vertices: [7], positions: Float64Array.from([3, 3, 3]) }]);
      store.commitFrame();
    });
    await settle();
    const after = scene.inspect.meshDeviation(a.mesh, b.mesh).max;
    expect(after).toBeGreaterThan(before);
    expect(inspectMapProbe.runs).toBe(runs + 1);
    expect(readout(host)).toContain(`max ${formatLength(after, "mm")}`);
    expect(Array.from(editor.document.getSnapshot().surfaceFieldValues?.values ?? [])).toEqual(
      Array.from(scene.inspect.meshDeviation(a.mesh, b.mesh).vertexDeviations),
    );

    await act(async () => {
      scene.undo();
      store.commitFrame();
    });
    await settle();
    expect(inspectMapProbe.runs).toBe(runs + 2);
    expect(readout(host)).toContain(`max ${formatLength(before, "mm")}`);

    // A frame without a geometry change leaves it alone.
    await act(async () => {
      store.commitFrame();
    });
    await settle();
    expect(inspectMapProbe.runs).toBe(runs + 2);

    // Removing the reference clears the map.
    await act(async () => {
      editor.document.removeMesh(store, b);
      store.commitFrame();
    });
    await settle(20);
    expect(editor.document.getSnapshot().surfaceFieldValues).toBeNull();
    expect(readout(host)).toBeNull();
  });

  it("waits for a held stroke to be released before refreshing", async () => {
    const { scene, store, editor, a } = setup();
    const host = mount(editor, store);
    await click(q(host, '[data-inspect-map-kind="quality"]'));
    await click(q(host, '[data-action="inspect-map-show"]'));
    const runs = inspectMapProbe.runs;
    const stroke = editor.edits.begin({ label: "Stroke" });
    await act(async () => {
      scene.edit(a.mesh, [{ op: "setPositions", vertices: [7], positions: Float64Array.from([1, 1, 3]) }]);
      store.commitFrame();
    });
    await settle(INSPECT_MAP_REFRESH_MS * 3);
    expect(inspectMapProbe.runs).toBe(runs);
    // Released, but it still lands.
    let land = () => {};
    void stroke?.commit(new Promise<void>((resolve) => (land = resolve)));
    await settle(INSPECT_MAP_REFRESH_MS * 3);
    expect(inspectMapProbe.runs).toBe(runs);
    land();
    await settle(INSPECT_MAP_REFRESH_MS * 2);
    expect(inspectMapProbe.runs).toBe(runs + 1);
    const quality = scene.inspect.triangleQuality(a.mesh, { metric: "aspectRatio", sliverThreshold: 10 });
    expect(readout(host)).toContain(`min ${formatDistance(quality.min)}`);
  });

  it("overhang and quality maps, one at a time with the surface field", async () => {
    const { scene, store, editor, a } = setup();
    const host = mount(editor, store);

    await click(q(host, '[data-inspect-map-kind="overhang"]'));
    await click(q(host, '[data-action="inspect-map-show"]'));
    const over = scene.inspect.overhangs(a.mesh, { buildDirection: [0, 0, 1], criticalAngleDeg: 45 });
    expect(readout(host)).toContain(`overhang area ${formatArea(over.totalSupportArea, "mm")} · ${over.overhangFaceCount} faces`);
    expect(over.overhangFaceCount).toBe(2);
    expect(editor.document.getSnapshot().surfaceFieldValues).toMatchObject({ mesh: a.mesh, min: 45, max: 90 });
    expect(q(host, "[data-legend-band]").textContent).toContain("no support");

    // While shown, a parameter change runs it again on the same mesh.
    const critical = q<HTMLInputElement>(host, "[data-inspect-map-critical]");
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(critical, "95");
      critical.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(readout(host)).toContain("critical 90°");
    expect(readout(host)).toContain("0 faces");

    // Switching the kind maps the same mesh.
    await click(q(host, '[data-inspect-map-kind="quality"]'));
    const quality = scene.inspect.triangleQuality(a.mesh, { metric: "aspectRatio", sliverThreshold: 10 });
    expect(readout(host)).toContain(`${quality.sliverTriangleCount} of ${quality.liveTriangleCount} triangles above 10`);
    expect(inspectMapProbe.shown?.kind).toBe("quality");

    // A surface field mode takes the overlay: the map goes.
    await click(q(host, '[data-inspect-field-mode="meanCurvature"]'));
    expect(editor.document.getSnapshot().surfaceField.mode).toBe("meanCurvature");
    expect(readout(host)).toBeNull();
    expect(inspectMapProbe.shown).toBeNull();

    // Showing a map turns the surface field off.
    await click(q(host, '[data-action="inspect-map-show"]'));
    expect(editor.document.getSnapshot().surfaceField.mode).toBe("none");
    expect(editor.document.getSnapshot().surfaceFieldValues?.mesh).toBe(a.mesh);
    expect(readout(host)).toContain("triangles above 10");
    expect(scene.inspect.coloring(a.mesh)).toBeNull();
  });

  it("asks for a selection and a second mesh", async () => {
    const { store, editor, b } = setup();
    const host = mount(editor, store);
    await act(async () => {
      store.select(null);
      store.commitFrame();
    });
    expect(q<HTMLButtonElement>(host, '[data-action="inspect-map-show"]').disabled).toBe(true);
    expect(host.textContent).toContain("Select a mesh to map.");

    await act(async () => {
      editor.document.removeMesh(store, b);
      store.commitFrame();
      store.select(editor.document.getSnapshot().items[0].mesh);
      store.commitFrame();
    });
    expect(q<HTMLButtonElement>(host, '[data-action="inspect-map-show"]').disabled).toBe(true);
    expect(host.textContent).toContain("Load a second mesh");
    await click(q(host, '[data-inspect-map-kind="quality"]'));
    expect(q<HTMLButtonElement>(host, '[data-action="inspect-map-show"]').disabled).toBe(false);
  });

  it("keeps surfaceField.mode truthful when runner.busy prevents clearSurfaceField", async () => {
    const { store, editor, a } = setup();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root: Root = createRoot(host);
    cleanups.push(() => {
      act(() => root.unmount());
      host.remove();
      editor.dispose();
    });

    await act(async () => {
      root.render(
        <SceneProvider store={store}>
          <EditorProvider editor={editor}>
            <ColorMapsPanel />
          </EditorProvider>
        </SceneProvider>,
      );
    });

    // Enable a surface field first so mode, activeField, and summary are populated.
    await act(async () => {
      await editor.commands.inspect.applySurfaceField.execute({ mesh: a.mesh, mode: "thickness" });
    });
    const beforeDoc = editor.document.getSnapshot();
    expect(beforeDoc.surfaceField.mode).toBe("thickness");
    expect(beforeDoc.lastFieldSummary).not.toBeNull();

    // Hold runner.busy while triggering InspectMapControls "Show map".
    let releaseBusy!: () => void;
    const busyPromise = editor.runner.run(
      { id: "test:hold-busy", label: "Hold Busy", recordHistory: false },
      () => new Promise<void>((resolve) => {
        releaseBusy = resolve;
      }),
    );
    expect(editor.runner.busy).toBe(true);

    await click(q(host, '[data-inspect-map-kind="quality"]'));
    await click(q(host, '[data-action="inspect-map-show"]'));

    const duringDoc = editor.document.getSnapshot();
    expect(duringDoc.surfaceField.mode).toBe("thickness");
    expect(duringDoc.activeField).toEqual(beforeDoc.activeField);
    expect(duringDoc.lastFieldSummary).toEqual(beforeDoc.lastFieldSummary);
    expect(duringDoc.surfaceFieldValues).toBeNull();

    await act(async () => {
      releaseBusy();
      await busyPromise;
    });
    expect(editor.runner.busy).toBe(false);
    // The map that was asked for takes the field's place now.
    expect(inspectMapProbe.shown?.kind).toBe("quality");
    expect(editor.document.getSnapshot()).toMatchObject({ surfaceField: { mode: "none" }, lastFieldSummary: null });
  });
});
