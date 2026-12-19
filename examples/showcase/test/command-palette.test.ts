import { Scene } from "fast-mesh-wasm";
import { SceneStore } from "fast-mesh-wasm/store";
import { describe, expect, it, vi } from "vitest";
import { buildCommandPaletteItems } from "../src/shell/ux/command-registry";
import { fuzzyMatchCommand } from "../src/shell/ux/command-search";
import { AppState } from "../src/app/state/app-state";
import { createTestEditor } from "./helpers/editor-harness";

const TET_POS = new Float64Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]);
const TET_IDX = new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]);

function addTet(app: AppState, store: SceneStore, name: string) {
  return app.addMesh(store, {
    name,
    positions: TET_POS,
    indices: TET_IDX,
    center: [0.25, 0.25, 0.25],
    radius: 1,
    volumeId: null,
    preset: null,
    importScale: { units: "mm", factor: 1 },
  });
}

describe("CommandPalette & hierarchical scene tree state (#235)", () => {
  it("ranks fuzzy matches sensibly and rejects unmatched queries", () => {
    const exact = fuzzyMatchCommand("sculpt", "Sculpt & Deform");
    const subseq = fuzzyMatchCommand("sct", "Sculpt & Deform");
    const miss = fuzzyMatchCommand("zzzz", "Sculpt & Deform");
    expect(exact).not.toBeNull();
    expect(subseq).not.toBeNull();
    expect(exact!).toBeGreaterThan(subseq!);
    expect(miss).toBeNull();
  });

  it("indexes tabs, shading modes, camera presets, tools, and scene items cleanly", () => {
    const scene = new Scene();
    const store = new SceneStore(scene);
    const app = new AppState();
    const a = addTet(app, store, "bunny.stl");
    const b = addTet(app, store, "jaw.stl");
    const selectSpy = vi.fn();

    const cmds = buildCommandPaletteItems({
      app,
      items: app.getSnapshot().items,
      selection: a.mesh,
      canUndo: true,
      canRedo: false,
      ortho: false,
      units: "mm",
      onSelectItem: selectSpy,
      onSetMode: vi.fn(),
      onResetView: vi.fn(),
      onUndo: vi.fn(),
      onRedo: vi.fn(),
      onOpenHelp: vi.fn(),
    });

    const repairTab = cmds.find((c) => c.id === "tab:repair");
    expect(repairTab).toBeDefined();
    repairTab!.run();
    expect(app.getSnapshot().activeTab).toBe("repair");

    const backface = cmds.find((c) => c.id === "shading:backfaceWarning");
    expect(backface).toBeDefined();
    backface!.run();
    expect(app.getSnapshot().shadingMode).toBe("backfaceWarning");

    const camTop = cmds.find((c) => c.id === "camera:top");
    expect(camTop).toBeDefined();
    camTop!.run();
    expect(app.getSnapshot().cameraPresetRequest?.preset).toBe("top");

    const lockJaw = cmds.find((c) => c.id === `lock:${b.id}`);
    expect(lockJaw).toBeDefined();
    lockJaw!.run();
    expect(app.getSnapshot().items.find((i) => i.id === b.id)?.locked).toBe(true);

    const selectBunny = cmds.find((c) => c.id === `object:${a.id}`);
    selectBunny!.run();
    expect(selectSpy).toHaveBeenCalledWith(a.mesh);

    store.dispose();
  });

  it("updates lock, per-mesh shading override, and focusDefect in AppState", () => {
    const scene = new Scene();
    const store = new SceneStore(scene);
    const app = new AppState();
    const item = addTet(app, store, "part.stl");

    app.setMeshLocked(item.mesh, true);
    expect(app.getSnapshot().items[0]?.locked).toBe(true);

    app.setMeshShadingOverride(item.mesh, "matcap");
    expect(app.getSnapshot().items[0]?.shadingOverride).toBe("matcap");

    app.focusDefect(item.mesh, [1, 2, 3], 0.4);
    expect(app.getSnapshot().healerFocusRequest).toMatchObject({
      mesh: item.mesh,
      center: [1, 2, 3],
      radius: 0.4,
    });

    store.dispose();
  });

  it("gates and executes migrated domain commands headlessly via editor.commands without mounting panels", () => {
    const scene = new Scene();
    const store = new SceneStore(scene);
    const { app, editor } = createTestEditor({ store });
    const item = addTet(app, store, "offset.stl");
    store.setPlacement(item.mesh, {
      rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1],
      translation: [10, 20, 30],
    });
    store.commitFrame();
    editor.select(item.mesh, false);

    const build = () =>
      buildCommandPaletteItems({
        app,
        editor,
        items: app.getSnapshot().items,
        selection: editor.selectedMesh,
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

    const unlocked = build();
    for (const id of [
      "repair:denoise",
      "align:symmetry-detect",
      "placement:origin-bottom",
      "placement:apply-transform",
    ]) {
      const cmd = unlocked.find((c) => c.id === id);
      expect(cmd, id).toBeDefined();
      expect(cmd!.disabled, `${id} should be enabled when unlocked`).toBeFalsy();
    }

    editor.commands.scene.setLocked.execute(true);
    const locked = build();
    expect(locked.find((c) => c.id === "repair:denoise")?.disabled).toBe(true);
    expect(locked.find((c) => c.id === "placement:origin-bottom")?.disabled).toBe(true);
    expect(locked.find((c) => c.id === "placement:apply-transform")?.disabled).toBe(true);
    expect(locked.find((c) => c.id === "align:symmetry-detect")?.disabled).toBeFalsy();

    editor.commands.scene.setLocked.execute(false);
    const ready = build();
    const originBottom = ready.find((c) => c.id === "placement:origin-bottom")!;
    expect(app.getSnapshot().activeTool).toBeNull();
    originBottom.run();

    // Runs synchronously through editor.commands.transform.moveToOriginBottom without opening the drawer.
    expect(app.getSnapshot().activeTool).toBeNull();
    const t = store.scene.placement(item.mesh).translation;
    expect(t[0]).toBeCloseTo(-0.5, 5);
    expect(t[1]).toBeCloseTo(-0.5, 5);
    expect(t[2]).toBeCloseTo(0, 5);

    editor.dispose();
    store.dispose();
  });
});
