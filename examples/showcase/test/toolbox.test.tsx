import { Scene } from "fast-mesh-wasm";
import { SceneProvider } from "fast-mesh-wasm/react";
import { SceneStore } from "fast-mesh-wasm/store";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { describeReport } from "../src/features/mesh-repair/ux/repair-summary";
import { EditorProvider } from "../src/editor-core/react";
import { createTestEditor } from "./helpers/editor-harness";
import { selectMesh } from "../src/features/select/ux/selection";
import {
  applyAltPinClick,
  scaleBrushRadiusForTarget,
  shouldAllowStrokeHit,
} from "../src/features/sculpt/ux/brush-target";
import { SculptToolbox } from "../src/features/sculpt/ui/Toolbox";
import { canArmSculpt, eligibleSculptItems, resolveSculptTargetItem } from "../src/features/sculpt/ux/sculpt-target";
import { sculptBrush, type SculptTool } from "../src/features/sculpt/ux/sculpt";

function makeSelectedApp() {
  const scene = new Scene();
  const store = new SceneStore(scene);
  const { editor } = createTestEditor();
  const item = editor.document.addMesh(store, {
    name: "cube",
    positions: new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3, 0, 3, 1, 1, 3, 2]),
    center: [0.25, 0.25, 0.25],
    radius: 1,
    volumeId: null,
    preset: null,
  });
  selectMesh(editor.document, (m) => store.select(m), null, item.mesh, false);
  return { scene, store, editor, dispose: () => editor.dispose(), mesh: item.mesh };
}

describe("SculptToolbox UI controls (#177, #192)", () => {
  const ALL_TOOLS: readonly SculptTool[] = [
    "inflate",
    "deflate",
    "smooth",
    "grab",
    "flatten",
    "scrape",
    "fill",
    "crease",
    "pinch",
    "clay",
    "clayStrips",
    "twist",
  ];

  it("renders_all_12_tool_buttons_filter_picker_and_symmetry_toggles", () => {
    const { store, editor, dispose, mesh } = makeSelectedApp();
    editor.toolState.setSculptSymmetry({ x: true, y: false, z: true });
    const html = renderToStaticMarkup(
      <SceneProvider store={store}>
        <EditorProvider editor={editor}>
          <SculptToolbox selection={mesh} />
        </EditorProvider>
      </SceneProvider>,
    );
    for (const tool of ALL_TOOLS) {
      expect(html).toContain(`data-action="sculpt-tool-${tool}"`);
    }
    expect(html).toContain(`data-action="sculpt-method"`);
    expect(html).toContain(`data-action="sculpt-radius-preset"`);
    expect(html).toContain(`data-action="sculpt-codirected"`);
    expect(html).toContain(`data-action="sculpt-reset-defaults"`);
    expect(html).toContain(`data-action="sculpt-filter"`);
    expect(html).toContain(`data-action="sculpt-sym-x"`);
    expect(html).toContain(`data-action="sculpt-sym-y"`);
    expect(html).toContain(`data-action="sculpt-sym-z"`);
    expect(html).toMatch(/data-action="sculpt-sym-x"[^>]*aria-pressed="true"/);
    expect(html).toMatch(/data-action="sculpt-sym-y"[^>]*aria-pressed="false"/);
    expect(html).toMatch(/data-action="sculpt-sym-z"[^>]*aria-pressed="true"/);
    dispose();
    store.dispose();
  });

  it("renders_per_brush_method_descriptions_poisson_slider_and_active_filter_controls", () => {
    const { store, editor, dispose, mesh } = makeSelectedApp();

    // Smooth -> method picker with 4 algorithms + one-line description
    editor.toolState.setSculptMethods({ smooth: "cotangent" });
    editor.toolState.setSculpt(sculptBrush("smooth", mesh, 0.25, 0.5, "smooth", { methods: editor.toolState.getSnapshot().sculptMethods }));
    const smoothHtml = renderToStaticMarkup(
      <SceneProvider store={store}>
        <EditorProvider editor={editor}>
          <SculptToolbox selection={mesh} />
        </EditorProvider>
      </SceneProvider>,
    );
    expect(smoothHtml).toContain(`data-action="sculpt-method"`);
    expect(smoothHtml).toContain(`value="taubin"`);
    expect(smoothHtml).toContain(`value="laplacian"`);
    expect(smoothHtml).toContain(`value="hcLaplacian"`);
    expect(smoothHtml).toContain(`value="cotangent"`);
    expect(smoothHtml).toContain(`data-role="sculpt-method-description"`);

    // Grab with kelvinlet -> Poisson slider visible
    editor.toolState.setSculptMethods({ grab: "kelvinlet" });
    editor.toolState.setSculptGrabPoisson(0.35);
    editor.toolState.setSculpt(
      sculptBrush("grab", mesh, 0.25, 1, "smooth", {
        methods: editor.toolState.getSnapshot().sculptMethods,
        grabPoisson: 0.35,
      }),
    );
    const grabHtml = renderToStaticMarkup(
      <SceneProvider store={store}>
        <EditorProvider editor={editor}>
          <SculptToolbox selection={mesh} />
        </EditorProvider>
      </SceneProvider>,
    );
    expect(grabHtml).toContain(`data-action="sculpt-grab-poisson"`);

    // Twist -> vortex / kelvinlet options
    editor.toolState.setSculpt(sculptBrush("twist", mesh, 0.25, 0.5, "smooth"));
    const twistHtml = renderToStaticMarkup(
      <SceneProvider store={store}>
        <EditorProvider editor={editor}>
          <SculptToolbox selection={mesh} />
        </EditorProvider>
      </SceneProvider>,
    );
    expect(twistHtml).toContain(`value="vortex"`);
    expect(twistHtml).toContain(`value="kelvinlet"`);

    // Flatten -> no method picker, active peaksOnly filter shows threshold/contrast sliders
    editor.toolState.setSculptFilter({ kind: "peaksOnly", threshold: 0.1, contrast: 0.6, maxAngleDeg: 45 });
    editor.toolState.setSculpt(sculptBrush("flatten", mesh, 0.25, 0.5, "smooth", { filter: editor.toolState.getSnapshot().sculptFilter }));
    const flattenHtml = renderToStaticMarkup(
      <SceneProvider store={store}>
        <EditorProvider editor={editor}>
          <SculptToolbox selection={mesh} />
        </EditorProvider>
      </SceneProvider>,
    );
    expect(flattenHtml).not.toContain(`data-action="sculpt-method"`);
    expect(flattenHtml).toContain(`data-action="sculpt-filter-threshold"`);
    expect(flattenHtml).toContain(`data-action="sculpt-filter-contrast"`);

    // normalAngle filter shows max angle slider
    editor.toolState.setSculptFilter({ kind: "normalAngle", maxAngleDeg: 30 });
    const angleHtml = renderToStaticMarkup(
      <SceneProvider store={store}>
        <EditorProvider editor={editor}>
          <SculptToolbox selection={mesh} />
        </EditorProvider>
      </SceneProvider>,
    );
    expect(angleHtml).toContain(`data-action="sculpt-filter-angle"`);

    dispose();
    store.dispose();
  });
});

describe("Hover-to-sculpt & stroke-start lock (#229)", () => {
  const TET_POS = new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]);
  const TET_IDX = new Uint32Array([0, 1, 2, 0, 2, 3, 0, 3, 1, 1, 3, 2]);

  function makeTwoMeshApp() {
    const scene = new Scene();
    const store = new SceneStore(scene);
    const { editor } = createTestEditor();
    const a = editor.document.addMesh(store, {
      name: "alpha",
      positions: TET_POS,
      indices: TET_IDX,
      center: [0, 0, 0],
      radius: 1,
      volumeId: null,
      preset: null,
    });
    const b = editor.document.addMesh(store, {
      name: "beta",
      positions: TET_POS,
      indices: TET_IDX,
      center: [3, 0, 0],
      radius: 3,
      volumeId: null,
      preset: null,
    });
    return { scene, store, editor, a, b };
  }

  it("renders_sculpt_and_mask_controls_enabled_when_selection_is_null", () => {
    const { store, editor } = makeTwoMeshApp();
    expect(canArmSculpt(editor.document.getSnapshot().items, store.getSnapshot(), null, false)).toBe(true);
    const html = renderToStaticMarkup(
      <SceneProvider store={store}>
        <EditorProvider editor={editor}>
          <SculptToolbox selection={null} />
        </EditorProvider>
      </SceneProvider>,
    );
    expect(html).toContain(`data-action="sculpt-tool-inflate"`);
    expect(html).not.toMatch(/data-action="sculpt-tool-inflate"[^>]*disabled/);
    expect(html).toContain(`data-action="sculpt-mask-paint"`);
    expect(html).not.toMatch(/data-action="sculpt-mask-paint"[^>]*disabled/);
    expect(html).toContain(`data-action="sculpt-pin-mesh"`);
    expect(store.getSnapshot().selection).toBeNull();
    editor.dispose();
    store.dispose();
  });

  it("excludes_hidden_and_locked_meshes_and_honors_stroke_lock_without_mutating_selection", () => {
    const { store, editor, a, b } = makeTwoMeshApp();
    expect(eligibleSculptItems(editor.document.getSnapshot().items, store.getSnapshot()).map((i) => i.mesh)).toEqual([
      a.mesh,
      b.mesh,
    ]);

    // Lock beta: excluded from eligible list & stroke hits while visible alpha stays eligible.
    editor.document.setMeshLocked(b.mesh, true);
    expect(eligibleSculptItems(editor.document.getSnapshot().items, store.getSnapshot()).map((i) => i.mesh)).toEqual([a.mesh]);
    expect(
      shouldAllowStrokeHit({
        hitMesh: b.mesh,
        strokeTargetMesh: null,
        pinToActive: false,
        selection: null,
        fallbackMesh: a.mesh,
        items: editor.document.getSnapshot().items,
        storeSnapshot: store.getSnapshot(),
      }),
    ).toBe(false);

    // Unlock beta, hide alpha via display visibility: beta becomes fallback target.
    editor.document.setMeshLocked(b.mesh, false);
    store.setDisplay(a.mesh, { visible: false });
    expect(resolveSculptTargetItem(editor.document.getSnapshot().items, store.getSnapshot(), null, a.mesh, false)?.mesh).toBe(
      b.mesh,
    );

    // Restore both visible: unpinned hover allows hitting beta even when selection is alpha (or null).
    store.setDisplay(a.mesh, { visible: true });
    expect(
      shouldAllowStrokeHit({
        hitMesh: b.mesh,
        strokeTargetMesh: null,
        pinToActive: false,
        selection: a.mesh,
        fallbackMesh: a.mesh,
        items: editor.document.getSnapshot().items,
        storeSnapshot: store.getSnapshot(),
      }),
    ).toBe(true);

    // Stroke-start lock onto alpha rejects beta mid-stroke when dragging off silhouette.
    expect(
      shouldAllowStrokeHit({
        hitMesh: b.mesh,
        strokeTargetMesh: a.mesh,
        pinToActive: false,
        selection: null,
        fallbackMesh: a.mesh,
        items: editor.document.getSnapshot().items,
        storeSnapshot: store.getSnapshot(),
      }),
    ).toBe(false);

    // Pin to active mesh restricts hover hits to selection only.
    expect(
      shouldAllowStrokeHit({
        hitMesh: b.mesh,
        strokeTargetMesh: null,
        pinToActive: true,
        selection: a.mesh,
        fallbackMesh: a.mesh,
        items: editor.document.getSnapshot().items,
        storeSnapshot: store.getSnapshot(),
      }),
    ).toBe(false);

    // Brush cursor radius scales proportionally across differently-sized meshes.
    expect(scaleBrushRadiusForTarget(0.25, a, b)).toBeCloseTo(0.75, 6);

    // Alt+Click pins hit mesh as active selection and toggles off cleanly on repeat Alt+Click.
    let sel: typeof a.mesh | null = null;
    const pinned = applyAltPinClick({
      document: editor.document,
      toolState: editor.toolState,
      select: (m) => {
        sel = m;
        store.select(m);
      },
      selection: sel,
      hitMesh: b.mesh,
      pinToActive: false,
    });
    expect(pinned).toBe(true);
    expect(sel).toBe(b.mesh);
    expect(editor.toolState.getSnapshot().sculptPinToActive).toBe(true);
    const unpinned = applyAltPinClick({
      document: editor.document,
      toolState: editor.toolState,
      select: (m) => {
        sel = m;
        store.select(m);
      },
      selection: b.mesh,
      hitMesh: b.mesh,
      pinToActive: true,
    });
    expect(unpinned).toBe(false);
    expect(editor.toolState.getSnapshot().sculptPinToActive).toBe(false);

    store.dispose();
  });
});

describe("describeReport for new sculpt ops", () => {
  it("formats_flatten_crease_clay_twist_and_captureStrokeState", () => {
    expect(describeReport("flatten", { moved: 12, maxDisplacement: 0.25 }, "mm")).toBe(
      "Flatten: moved 12 vertices (max 0.25 mm)",
    );
    expect(describeReport("crease", { moved: 1, maxDisplacement: 0.1 })).toBe("Crease: moved 1 vertex (max 0.1)");
    expect(describeReport("clay", { moved: 8, maxDisplacement: 0.5 })).toBe("Clay: moved 8 vertices (max 0.5)");
    expect(describeReport("twist", { moved: 5, maxDisplacement: 0.3 })).toBe("Twist: moved 5 vertices (max 0.3)");
    expect(describeReport("captureStrokeState", {})).toBe("Captured stroke state");
  });
});
