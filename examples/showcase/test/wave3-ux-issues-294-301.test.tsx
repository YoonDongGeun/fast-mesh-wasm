import type { Editor } from "../src/editor-core";
// @vitest-environment jsdom
// Comprehensive unit + integration + UI tests for Showcase Issues #294–#301:
// - #294: 2-Point Screen-Line Cut & Multi-Point Curvature-Aware / Geodesic Seed Segmentation
// - #295: Repair Panel visual health badges & 1-click overlay toggles + Auto Heal Mesh
// - #296: SelectPanel icon cards & floating ViewportSelectionBar
// - #297: Floating ViewportQuickBar & Transform/Align visual cards
// - #298: Modeling & Deform visual cards, Simplify/Hollow/Remesh/FFD presets & Advanced accordions
// - #299: Persistent ViewportColorbar, inline Analyze Group metrics & simplified CollisionPanel
// - #300: Voxel Editor crosshair HU readouts, anatomical HU preset cards & live isosurface coverage
// - #301: Quick Tool Search (Ctrl+K), categorized Shortcut HUD & contextual viewport hints
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { SceneProvider } from "fast-mesh-wasm/react";
import { createSceneStore } from "fast-mesh-wasm/store";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { init, Scene } from "../../../packages/fast-mesh-wasm/dist/web.js";
import { viewportHint } from "../src/app/ux/viewport-hint";
import { ViewportColorbar } from "../src/editors/mesh/ViewportColorbar";
import { ViewportQuickBar } from "../src/editors/mesh/ViewportQuickBar";
import { ViewportSelectionBar } from "../src/editors/mesh/ViewportSelectionBar";
import { VoxelEditorWorkspace } from "../src/editors/voxel/VoxelEditor";
import { CollisionPanel } from "../src/features/collision/ui/CollisionPanel";
import { EditorProvider } from "../src/editor-core/react";
import { createTestEditor } from "./helpers/editor-harness";
import { ModelingPanel } from "../src/features/mesh-edit/ui/ModelingPanel";
import { SegmentCutPanel } from "../src/features/mesh-edit/ui/SegmentCutPanel";
import {
  computeScreenLineCutPlane,
  executeLineCut,
  executeSeedSplit,
  segmentColorFor,
  segmentMeshByCurvature,
  segmentMeshByGeodesic,
} from "../src/features/mesh-edit/ux/segment-cut";
import { RepairPanel } from "../src/features/mesh-repair/ui/RepairPanel";
import { DeformPanel } from "../src/features/sculpt/ui/DeformPanel";
import { SelectPanel } from "../src/features/select/ui/SelectPanel";
import { writeMeshFaceSelection } from "../src/features/select/ux/face-selection-ops";
import { AlignPanel } from "../src/features/transform/ui/AlignPanel";
import { TransformPanel } from "../src/features/transform/ui/TransformPanel";
import type { Engine } from "../src/app/App";
import type { Loader } from "../src/io/loader";
import type { VolumePayload } from "../src/io/protocol";
import { HelpOverlay } from "../src/shell/ui/Help";
import { buildCommandPaletteItems } from "../src/shell/ux/command-registry";
import { filterCommands } from "../src/shell/ux/command-search";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const cleanups: (() => Promise<void> | void)[] = [];

beforeAll(() =>
  init(
    readFileSync(
      resolve(__dirname, "../../../packages/fast-mesh-wasm/dist/wasm/fast_mesh_wasm_bg.wasm"),
    ),
  ),
);

afterEach(async () => {
  vi.restoreAllMocks();
  for (const fn of cleanups.splice(0).reverse()) {
    await fn();
  }
});

async function mount(node: React.ReactElement): Promise<HTMLDivElement> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  let root!: Root;
  await act(async () => {
    root = createRoot(container);
    root.render(node);
  });
  cleanups.push(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  return container;
}

function addBoxItem(scene: Scene, store: ReturnType<typeof createSceneStore>, editor: Editor, name: string) {
  const s = 2;
  const positions = Float64Array.from([
    -s, -s, -s,  s, -s, -s,  s,  s, -s, -s,  s, -s,
    -s, -s,  s,  s, -s,  s,  s,  s,  s, -s,  s,  s,
  ]);
  const indices = Uint32Array.from([
    0, 2, 1, 0, 3, 2,
    4, 5, 6, 4, 6, 7,
    0, 1, 5, 0, 5, 4,
    2, 3, 7, 2, 7, 6,
    0, 4, 7, 0, 7, 3,
    1, 2, 6, 1, 6, 5,
  ]);
  const item = editor.document.addMesh(store, {
    name,
    positions,
    indices,
    center: [0, 0, 0],
    radius: 3.5,
    volumeId: null,
    preset: null,
  });
  store.commitFrame();
  scene.repair(item.mesh, { op: "subdivide", levels: 2 });
  store.commitFrame();
  return item;
}

describe("#294 — 2-Point Segment & Cut (Line Split & Multi-Point Curvature / Geodesic Segmentation)", () => {
  it("computes camera-aligned slicing plane (B - A) x viewDir and handles degenerate inputs", () => {
    const plane = computeScreenLineCutPlane([0, -2, 0], [0, 2, 0], [0, 0, -1]);
    expect(plane).not.toBeNull();
    expect(plane!.origin).toEqual([0, 0, 0]);
    expect(Math.abs(plane!.normal[0])).toBeCloseTo(1, 5);
    expect(Math.abs(plane!.normal[1])).toBeCloseTo(0, 5);
    expect(Math.abs(plane!.normal[2])).toBeCloseTo(0, 5);
    expect(computeScreenLineCutPlane([1, 1, 1], [1, 1, 1], [0, 0, -1])).toBeNull();
  });

  it("executes 2-Point Line Cut split into 2 meshes in 1 atomic Undo step on real WASM Scene", async () => {
    const scene = new Scene();
    const store = createSceneStore(scene);
    const { editor } = createTestEditor();
    cleanups.push(() => {
      store.dispose();
      scene.free();
    });

    const item = addBoxItem(scene, store, editor, "Block.stl");
    const countLive = (idx: Uint32Array) => {
      let n = 0;
      for (let i = 0; i + 2 < idx.length; i += 3) {
        if (!(idx[i] === 0 && idx[i + 1] === 0 && idx[i + 2] === 0)) n++;
      }
      return n;
    };
    const origTris = countLive(scene.views(item.mesh).indices());
    const plane = computeScreenLineCutPlane([0, -3, 0], [0, 3, 0], [0, 0, -1])!;

    const { report, addedItem } = await executeLineCut({
      store,
      app: segPort(editor),
      item,
      plane,
      mode: "split",
      cap: true,
    });
    expect(report.keptTriangles).toBeGreaterThan(0);
    expect(report.removedTriangles).toBeGreaterThan(0);
    expect(addedItem).not.toBeNull();
    expect(editor.document.getSnapshot().items.length).toBe(2);

    // 1 atomic Undo restores original mesh and removes Part B
    store.undo();
    store.commitFrame();
    expect(countLive(scene.views(item.mesh).indices())).toBe(origTris);
    expect(scene.has(addedItem!.mesh)).toBe(false);
  });

  it("partitions a mesh cleanly with 2+ seed points (3 seeds) using curvature-aware watershed AND WASM geodesic", async () => {
    const scene = new Scene();
    const store = createSceneStore(scene);
    const { editor } = createTestEditor();
    cleanups.push(() => {
      store.dispose();
      scene.free();
    });

    const item = addBoxItem(scene, store, editor, "MultiPart.stl");
    const views = scene.views(item.mesh);
    const pos = views.positions();
    const idx = views.indices();
    const triCount = idx.length / 3;

    // Pick 3 distinct triangles on different faces of the subdivided box
    const t0 = 0;
    const t1 = Math.floor(triCount / 3);
    const t2 = Math.floor((triCount * 2) / 3);
    const seeds = [t0, t1, t2].map((triIndex, k) => {
      const v0 = idx[triIndex * 3];
      const col = segmentColorFor(k);
      return {
        id: k + 1,
        triIndex,
        vertexIndex: v0,
        point: [pos[v0 * 3], pos[v0 * 3 + 1], pos[v0 * 3 + 2]] as [number, number, number],
        colorHex: col.hex,
        colorCss: col.css,
        label: `Segment ${k + 1}`,
      };
    });

    // Curvature-aware multi-seed segmentation (3 seeds)
    const curvRes = segmentMeshByCurvature(pos, idx, seeds, {
      curvatureSensitivity: 8,
      smoothBoundary: true,
    });
    expect(curvRes.counts.length).toBe(3);
    expect(curvRes.counts.every((c) => c > 0)).toBe(true);
    expect(curvRes.counts.reduce((a, b) => a + b, 0)).toBe(curvRes.totalLive);

    // WASM Geodesic Voronoi segmentation (3 seeds)
    const geoRes = await segmentMeshByGeodesic(scene, item.mesh, pos, idx, seeds, {
      smoothBoundary: true,
    });
    expect(geoRes.counts.length).toBe(3);
    expect(geoRes.counts.every((c) => c > 0)).toBe(true);

    // Split into 3 individual meshes in 1 atomic Undo step
    const created = await executeSeedSplit({
      store,
      app: segPort(editor),
      item,
      seeds,
      labels: curvRes.labels,
      keepOriginal: false,
    });
    expect(created.length).toBe(3);
    expect(editor.document.getSnapshot().items.length).toBe(3);

    // 1 single undo restores the original unsplit mesh
    store.undo();
    store.commitFrame();
    expect(scene.has(item.mesh)).toBe(true);
  });

  it("snaps segment boundary to a concave valley/groove even on an unwelded STL-style mesh", () => {
    // Construct a 1D strip of 8 quads (16 tris) along X with a sharp concave V-groove at x=2
    // (asymmetric: seed 0 at x=0.5, seed 1 at x=7.5 -> Euclidean midpoint is x=4,
    //  but a strong concave valley at x=2 should pull the curvature boundary toward x=2!).
    const xs = [0, 1, 1.8, 2.0, 2.2, 4, 6, 8];
    const ys = [0, 0, 0, -1.6, 0, 0, 0, 0]; // sharp V-valley dipping down at x=2
    const positions: number[] = [];
    const indices: number[] = [];
    // Deliberately unwelded (separate vertices per triangle, like raw STL)
    let vIdx = 0;
    for (let i = 0; i < xs.length - 1; i++) {
      const p00 = [xs[i], ys[i], 0];
      const p10 = [xs[i + 1], ys[i + 1], 0];
      const p11 = [xs[i + 1], ys[i + 1], 1];
      const p01 = [xs[i], ys[i], 1];
      // tri 1: p00, p10, p11 (upward normal +Y)
      positions.push(...p00, ...p11, ...p10);
      indices.push(vIdx, vIdx + 1, vIdx + 2);
      vIdx += 3;
      // tri 2: p00, p11, p01
      positions.push(...p00, ...p01, ...p11);
      indices.push(vIdx, vIdx + 1, vIdx + 2);
      vIdx += 3;
    }

    const res = segmentMeshByCurvature(
      positions,
      indices,
      [
        { triIndex: 0, point: [0.5, 0, 0.5] },
        { triIndex: 13, point: [7.5, 0, 0.5] },
      ],
      { curvatureSensitivity: 12, smoothBoundary: false },
    );

    // Every triangle left of the valley (indices 0..5) must belong to seed 0,
    // and triangles far right of the valley (indices 8..13) must belong to seed 1.
    expect(res.labels[0]).toBe(0);
    expect(res.labels[2]).toBe(0);
    expect(res.labels[8]).toBe(1);
    expect(res.labels[13]).toBe(1);
    // Because of the concave valley penalty at x=2, seed 1 reaches further left than Euclidean midpoint x=4:
    // quad [2.2..4] (tris 8, 9) belongs to seed 1 rather than crossing the valley from seed 0!
    expect(res.labels[8]).toBe(1);
    expect(res.labels[9]).toBe(1);
  });

  it("renders SegmentCutPanel UI and switches between Line Cut and Multi-Point Smart Segment", async () => {
    const scene = new Scene();
    const store = createSceneStore(scene);
    const { editor } = createTestEditor({ store, followStore: false, trackHistory: false  });
    cleanups.push(() => {
      editor.dispose();
      store.dispose();
      scene.free();
    });
    addBoxItem(scene, store, editor, "Jaw.stl");

    const host = await mount(
      createElement(
        SceneProvider,
        { store },
        createElement(EditorProvider, { editor }, createElement(SegmentCutPanel, { scene })),
      ),
    );
    expect(host.querySelector("[data-segment-line-section]")).not.toBeNull();
    const seedTab = host.querySelector('[data-segment-mode="seeds"]') as HTMLButtonElement;
    await act(async () => seedTab.click());
    expect(host.querySelector("[data-segment-seeds-section]")).not.toBeNull();
    expect(host.querySelector('[data-segment-algorithm="curvature"]')?.getAttribute("aria-pressed")).toBe("true");
    const geoBtn = host.querySelector('[data-segment-algorithm="geodesic"]') as HTMLButtonElement;
    await act(async () => geoBtn.click());
    expect(editor.toolState.getSnapshot().segmentCut.algorithm).toBe("geodesic");
  });
});

describe("#295, #296, #297, #298, #299 — Mesh Editor UX Overhaul Panels & Viewport Bars", () => {
  it("#295: renders interactive visual health badges with 1-click overlay toggles and Auto Heal Mesh CTA", async () => {
    const scene = new Scene();
    const store = createSceneStore(scene);
    const { editor } = createTestEditor({ store, followStore: false, trackHistory: false  });
    cleanups.push(() => {
      editor.dispose();
      store.dispose();
      scene.free();
    });
    const item = addBoxItem(scene, store, editor, "TestMesh.stl");
    store.select(item.mesh);

    const host = await mount(
      createElement(
        SceneProvider,
        { store },
        createElement(EditorProvider, { editor }, createElement(RepairPanel, { scene, inDrawer: true })),
      ),
    );
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    expect(host.querySelector('[data-repair-op="autoRepair"]')?.textContent).toContain("Auto Heal Mesh");
    expect(host.querySelector('[data-repair-quick="fillHoles"]')).not.toBeNull();
    expect(host.querySelector('[data-repair-quick="orient"]')).not.toBeNull();
    expect(host.querySelector('[data-repair-quick="makeManifold"]')).not.toBeNull();
    expect(host.querySelector('[data-repair-quick="removeSmallParts"]')).not.toBeNull();

    const holesBadge = host.querySelector('[data-repair-health-badge="holes"]') as HTMLButtonElement | null;
    expect(holesBadge).not.toBeNull();
    const before = editor.toolState.getSnapshot().repairOverlays.holes;
    await act(async () => holesBadge!.click());
    expect(editor.toolState.getSnapshot().repairOverlays.holes).toBe(!before);
  });

  it("#296: renders SelectPanel visual icon cards and shows ViewportSelectionBar when faces are selected", async () => {
    const scene = new Scene();
    const store = createSceneStore(scene);
    const { editor, dispose } = createTestEditor({ store, followStore: false, trackHistory: false  });
    cleanups.push(() => {
      dispose();
      store.dispose();
      scene.free();
    });
    const item = addBoxItem(scene, store, editor, "Part.stl");
    store.select(item.mesh);

    const host = await mount(
      createElement(
        SceneProvider,
        { store },
        createElement(
          EditorProvider,
          { editor },
          createElement(
            "div",
            null,
            createElement(SelectPanel, { store, inDrawer: true }),
            createElement(ViewportSelectionBar, {}),
          ),
        ),
      ),
    );

    expect(host.querySelectorAll(".select-tool-card").length).toBe(5);
    expect(host.querySelector("[data-viewport-selection-bar]")).toBeNull();

    await act(async () => {
      writeMeshFaceSelection(editor.toolState, item.id, Uint32Array.from([0, 1, 2, 3]));
    });
    const bar = host.querySelector("[data-viewport-selection-bar]");
    expect(bar).not.toBeNull();
    expect(bar!.querySelector("[data-vsb-count]")?.getAttribute("data-vsb-count")).toBe("4");
    expect(bar!.querySelector('[data-vsb-action="delete"]')).not.toBeNull();
    expect(bar!.querySelector('[data-vsb-action="detach"]')).not.toBeNull();
    expect(bar!.querySelector('[data-vsb-action="extrude"]')).not.toBeNull();
    expect(bar!.querySelector('[data-vsb-action="smooth"]')).not.toBeNull();

    const clearBtn = bar!.querySelector('[data-vsb-action="clear"]') as HTMLButtonElement;
    await act(async () => clearBtn.click());
    expect(host.querySelector("[data-viewport-selection-bar]")).toBeNull();
  });

  it("#297: ViewportQuickBar switches modes/tools and TransformPanel/AlignPanel expose visual cards", async () => {
    const scene = new Scene();
    const store = createSceneStore(scene);
    const { editor } = createTestEditor({ store, followStore: false, trackHistory: false  });
    cleanups.push(() => {
      editor.dispose();
      store.dispose();
      scene.free();
    });
    const a = addBoxItem(scene, store, editor, "A.stl");
    addBoxItem(scene, store, editor, "B.stl");
    store.select(a.mesh);

    const onSetMode = vi.fn();
    const onResetView = vi.fn();
    const host = await mount(
      createElement(
        SceneProvider,
        { store },
        createElement(
          EditorProvider,
          { editor },
          createElement(
            "div",
            null,
            createElement(ViewportQuickBar, {mode: "translate", wireframe: false, onSetMode, onResetView }),
            createElement(TransformPanel, { mode: "translate", onMode: onSetMode }),
            createElement(AlignPanel),
          ),
        ),
      ),
    );

    await act(async () => {
      (host.querySelector('[data-vqb-action="rotate"]') as HTMLButtonElement).click();
    });
    expect(onSetMode).toHaveBeenCalledWith("rotate");

    await act(async () => {
      (host.querySelector('[data-vqb-action="segment"]') as HTMLButtonElement).click();
    });
    expect(editor.workspace.getSnapshot().activeTool).toBe("segmentCut");

    expect(host.querySelector('[data-transform-card="center"]')).not.toBeNull();
    expect(host.querySelector('[data-transform-card="lay-flat"]')).not.toBeNull();
    expect(host.querySelector('[data-transform-card="drop-floor"]')).not.toBeNull();
    expect(host.querySelector('[data-transform-card="mirror-x"]')).not.toBeNull();
    expect(host.querySelector("[data-align-run]")?.textContent).toContain("Auto ICP Align");
  });

  it("#298: ModelingPanel & DeformPanel render visual cards, presets, and Advanced disclosures", async () => {
    const scene = new Scene();
    const store = createSceneStore(scene);
    const { editor } = createTestEditor({ store, followStore: false, trackHistory: false  });
    cleanups.push(() => {
      editor.dispose();
      store.dispose();
      scene.free();
    });
    const a = addBoxItem(scene, store, editor, "A.stl");
    addBoxItem(scene, store, editor, "B.stl");
    store.select(a.mesh);

    const host = await mount(
      createElement(
        SceneProvider,
        { store },
        createElement(
          EditorProvider,
          { editor },
          createElement(
            "div",
            null,
            createElement(ModelingPanel),
            createElement(DeformPanel, { store }),
          ),
        ),
      ),
    );

    expect(host.querySelectorAll(".bool-op-card").length).toBe(3);
    expect(host.querySelector('[data-simplify-preset="25"]')).not.toBeNull();
    expect(host.querySelector('[data-simplify-preset="50"]')).not.toBeNull();
    expect(host.querySelector('[data-simplify-preset="75"]')).not.toBeNull();
    expect(host.querySelector('[data-hollow-preset="2"]')).not.toBeNull();
    expect(host.querySelector('[data-remesh-preset="fine"]')).not.toBeNull();
    expect(host.querySelector('[data-deform-ffd-preset="3x3x3"]')).not.toBeNull();
  });

  it("#299: ViewportColorbar displays calibrated ticks for Analyze Groups & Inspect Maps, and CollisionPanel collapses Advanced", async () => {
    const scene = new Scene();
    const store = createSceneStore(scene);
    const { editor } = createTestEditor({ store });
    cleanups.push(() => {
      store.dispose();
      scene.free();
    });
    const a = addBoxItem(scene, store, editor, "Upper.stl");
    const b = addBoxItem(scene, store, editor, "Lower.stl");

    const cbHost = await mount(
      createElement(SceneProvider, { store }, createElement(EditorProvider, { editor }, createElement(ViewportColorbar, {}))),
    );
    expect(cbHost.querySelector("[data-viewport-colorbar]")).toBeNull();

    await act(async () => {
      editor.document.createAnalyzeGroup([a.mesh, b.mesh], "Upper ↔ Lower");
    });
    const bar = cbHost.querySelector('[data-viewport-colorbar="distance"]');
    expect(bar).not.toBeNull();
    expect(bar!.textContent).toContain("Upper ↔ Lower");
    expect(bar!.querySelectorAll(".vcb-tick").length).toBe(5);

    // Inspect Color Map colorbar takes priority when active
    await act(async () => {
      editor.toolState.setActiveColorbar({
        title: "Deviation",
        unit: "mm",
        gradient: "linear-gradient(to top, blue, red)",
        ticks: ["+1.00 mm", "-1.00 mm"],
      });
    });
    expect(cbHost.querySelector('[data-viewport-colorbar="inspect"]')?.textContent).toContain("Deviation");

    // CollisionPanel preserves low-level selectors inside Advanced <details>
    const { editor: colEditor, dispose: disposeCol } = createTestEditor({ store,
      followStore: false,
      trackHistory: false,
     });
    cleanups.push(disposeCol);
    const colHost = await mount(
      createElement(
        SceneProvider,
        { store },
        createElement(EditorProvider, { editor: colEditor }, createElement(CollisionPanel, { scene })),
      ),
    );
    expect(colHost.querySelector("[data-collision-soft-solver]")).not.toBeNull();
    expect(colHost.querySelector("details.inspect-accordion summary")?.textContent).toBe("Advanced");
  });
});

describe("#300 & #301 — Voxel HU Presets / Crosshair Readouts & Quick Tool Search / Shortcut HUD", () => {
  it("#300: VoxelEditor renders crosshair HU badges, 5 anatomical HU preset cards, and live isosurface stats", async () => {
    const scene = new Scene();
    const store = createSceneStore(scene);
    const { editor } = createTestEditor({ store });
    editor.workspace.setActiveEditor("voxel");
    cleanups.push(() => {
      store.dispose();
      scene.free();
    });

    editor.document.addMesh(store, {
      name: "Dental CBCT",
      positions: Float64Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      indices: Uint32Array.from([0, 1, 2]),
      center: [0, 0, 0],
      radius: 1,
      volumeId: "cbct-1",
      preset: "Bone",
    });

    const values = new Float32Array(8 * 8 * 8).fill(-800);
    for (let i = 0; i < 64; i++) values[i] = 1400;
    const payload: VolumePayload = {
      volumeId: "cbct-1",
      columns: 8,
      rows: 8,
      slices: 8,
      spacing: [1, 1, 1],
      origin: [0, 0, 0],
      values,
      pseudoHu: false,
    };
    const loader = {
      fetchVolume: vi.fn().mockResolvedValue(payload),
      extractVolumeMesh: vi.fn(),
    } as unknown as Loader;

    const ctx = { editor,
      engine: { mode: "local", scene, threads: () => 1, isolated: false } as unknown as Engine,
      loader,
      files: {
        loadFiles: vi.fn(),
        cancelLoad: vi.fn(),
        loadPhantom: vi.fn(),
        loadSample: vi.fn(),
        loadDemo: vi.fn(),
      },
      onOpenHelp: vi.fn(),
    };

    const host = await mount(
      createElement(SceneProvider, { store }, createElement(EditorProvider, { editor }, createElement(VoxelEditorWorkspace, ctx))),
    );
    await act(async () => {
      await Promise.resolve();
    });

    expect(host.querySelectorAll("[data-voxel-crosshair-hu]").length).toBe(3);
    expect(host.querySelector('[data-hu-preset="bone"]')).not.toBeNull();
    expect(host.querySelector('[data-hu-preset="teeth"]')).not.toBeNull();
    expect(host.querySelector('[data-hu-preset="soft"]')).not.toBeNull();
    expect(host.querySelector('[data-hu-preset="skin"]')).not.toBeNull();
    expect(host.querySelector('[data-hu-preset="airway"]')).not.toBeNull();
    expect(host.querySelector("[data-voxel-iso-stats]")?.textContent).toContain("Live Isosurface Coverage");

    await act(async () => {
      (host.querySelector('[data-hu-preset="teeth"]') as HTMLButtonElement).click();
    });
    const mpr = editor.toolState.getSnapshot().volumeMpr!;
    expect(mpr.isoThreshold).toBe(1200);
    expect(mpr.showIsoPreview).toBe(true);
  });

  it("#301: Ctrl+K Quick Tool Search jumps directly to tools/editors, HelpOverlay shows categorized HUD, and viewportHint is contextual", async () => {
    const { editor } = createTestEditor();
    const cmds = buildCommandPaletteItems({
      editor,
      items: [],
      selection: null,
      canUndo: false,
      canRedo: false,
      ortho: false,
      units: "mm",
      onSelectItem: vi.fn(),
      onSetMode: vi.fn(),
      onResetView: vi.fn(),
      onUndo: vi.fn(),
      onRedo: vi.fn(),
      onOpenHelp: vi.fn(),
    });

    const segMatches = filterCommands(cmds, "segment");
    expect(segMatches[0]?.id).toBe("tool:segment-cut");
    segMatches[0].run();
    expect(editor.workspace.getSnapshot().activeTool).toBe("segmentCut");

    const voxelMatches = filterCommands(cmds, "voxel");
    expect(voxelMatches.some((c) => c.id === "editor:voxel")).toBe(true);
    voxelMatches.find((c) => c.id === "editor:voxel")!.run();
    expect(editor.workspace.getSnapshot().activeEditor).toBe("voxel");

    const hollowMatches = filterCommands(cmds, "hollow");
    expect(hollowMatches.some((c) => c.id === "tool:hollow-mesh")).toBe(true);

    // Contextual viewport hints
    expect(
      viewportHint({
        sculpting: false,
        maskPaint: false,
        selectTool: null,
        deformTool: null,
        printTool: null,
        picking: false,
        segmentCut: { armed: true, mode: "seeds", pointCount: 3 },
        activeTool: "segmentCut",
        selected: true,
        coarse: false,
      }),
    ).toContain("Smart Segment (3 seeds)");

    const helpHost = await mount(createElement(HelpOverlay, { onClose: vi.fn(), onStartTour: vi.fn() }));
    expect(helpHost.querySelectorAll(".help-group").length).toBe(3);
  });
});

function segPort(editor: Editor) {
  const doc = editor.document;
  const ws = editor.workspace;
  return {
    adoptSceneMesh: (...a: Parameters<typeof doc.adoptSceneMesh>) => doc.adoptSceneMesh(...a),
    setItemColor: (...a: Parameters<typeof doc.setItemColor>) => doc.setItemColor(...a),
    removeMesh: (...a: Parameters<typeof doc.removeMesh>) => doc.removeMesh(...a),
    getSnapshot: () => doc.getSnapshot(),
    pushHistoryStep: (...a: Parameters<typeof ws.pushHistoryStep>) => ws.pushHistoryStep(...a),
  };
}
