// @vitest-environment jsdom
// A working session: one kind of edit after the other, with the engine in a
// real Worker. At every point the engine's undo steps and the History rows are
// the same ones, and the History bar goes to any of them and back.
import { act, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MeshToolStrip } from "../../src/editors/mesh/MeshToolStrip";
import { SceneTreePanel } from "../../src/editors/mesh/SceneTreePanel";
import { ModelingPanel } from "../../src/features/mesh-edit/ui/ModelingPanel";
import { PointsPanel } from "../../src/features/points/ui/PointsPanel";
import { createSyntheticSphereCloud } from "../../src/features/points/ux/point-cloud";
import { DeformPanel } from "../../src/features/sculpt/ui/DeformPanel";
import { DEFAULT_STRENGTHS, sculptBrush } from "../../src/features/sculpt/ux/sculpt";
import { patchDeform } from "../../src/features/sculpt/ux/use-deform-state";
import { SelectPanel } from "../../src/features/select/ui/SelectPanel";
import { writeMeshFaceSelection } from "../../src/features/select/ux/face-selection-ops";
import { TransformPanel } from "../../src/features/transform/ui/TransformPanel";
import { HistoryBar } from "../../src/shell/ui/HistoryBar";
import { mountPanel, type Panel, stateOf } from "../helpers/one-edit";
import { ball, Brushes } from "../helpers/stroke-script";
import { openViewport } from "../helpers/viewport-rig";
import { allDone, createWorkerEditor, type WorkerEditor } from "../helpers/worker-editor";

vi.mock("../../src/features/home/ui/mesh-preview", () => ({ useMeshPreview: () => ({ url: null, empty: false }) }));

let w: WorkerEditor;

beforeEach(async () => {
  w = await createWorkerEditor();
});

afterEach(() => w.dispose());

const settle = () => act(async () => w.settle());
/** Until the press has its edit: the engine is first asked what is under the pointer. */
const grabbed = () => act(() => vi.waitFor(() => expect(w.editor.edits.current).not.toBeNull(), { interval: 2 }));

/** Shows `node` while `work` is done in it. */
async function inPanel(node: ReactNode, work: (panel: Panel) => Promise<unknown>): Promise<void> {
  const panel = await mountPanel(w, node);
  await work(panel);
  await panel.close();
}

it("keeps History and the engine together through every kind of edit, and goes to any point of it", async () => {
  const { document: doc, toolState } = w.editor;
  const sphere = doc.addMesh(w.store, {
    name: "Ball",
    ...ball(),
    center: [0, 0, 0],
    radius: 1,
    volumeId: null,
    preset: null,
  });
  const box = w.addCube("Box", 5, [20, 0, 0]);
  await settle();

  const labels: string[] = [];
  const states = [stateOf(w)];
  /** Does `run`, which makes the steps `made`. */
  const step = async (made: string | string[], run: () => Promise<unknown>) => {
    await run();
    await settle();
    const all = [made].flat();
    labels.push(...all);
    expect(w.counts()).toEqual(allDone(...labels));
    // No state is seen between two steps made in one go.
    states.push(...all.slice(1).map(() => null as never), stateOf(w));
    expect(states.at(-1)).not.toEqual(states[0]);
  };
  /** Does `run`, which leaves everything as it is. */
  const nothing = async (run: () => Promise<unknown>) => {
    await run();
    await settle();
    expect(w.counts()).toMatchObject({ undo: labels.length, cursor: labels.length });
    expect(stateOf(w)).toEqual(states.at(-1));
  };
  const button = (node: ReactNode, selector: string) => () => inPanel(node, (panel) => panel.click(selector));

  w.store.select(sphere.mesh);
  await step("Rotate", () =>
    inPanel(<TransformPanel mode="rotate" onMode={() => {}} />, async ({ host }) => {
      const bar = host.querySelector('[data-transform-rot="z"]')!.closest(".scrub-bar")!;
      const pointer = (type: string, clientX: number) =>
        act(async () => void bar.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, clientX, pointerId: 1 })));
      await pointer("pointerdown", 100);
      for (let k = 1; k <= 30; k++) {
        await pointer("pointermove", 100 + 4 * k);
      }
      await pointer("pointerup", 220);
    }),
  );

  const brush = sculptBrush("clay", sphere.mesh, 0.3, DEFAULT_STRENGTHS.clay, "smooth", {
    methods: toolState.getSnapshot().sculptMethods,
    grabPoisson: toolState.getSnapshot().sculptGrabPoisson,
    filter: toolState.getSnapshot().sculptFilter,
    symmetry: toolState.getSnapshot().sculptSymmetry,
  });
  await step(["Sculpt · Clay (Vertex)", "Sculpt · Clay (Vertex)"], async () => {
    const view = await openViewport(w, [sphere], <Brushes scene={w.scene} store={w.store} />);
    act(() => toolState.setSculpt(brush));
    for (const y of [0.3, -0.3]) {
      await view.move(view.at(-0.5, y, 0.8));
      await view.press(view.at(-0.5, y, 0.8));
      await grabbed();
      // Neither a command nor an undo gets into it.
      w.editor.commands.scene.remove.execute([box.mesh]);
      w.editor.undo();
      await view.move(view.at(0, y, 0.9));
      await view.move(view.at(0.5, y, 0.8));
      await view.release(view.at(0.5, y, 0.8));
    }
    await settle();
    act(() => toolState.setSculpt(null));
    await view.close();
  });

  patchDeform(toolState, { algorithm: "kelvinlet" });
  await step("Apply Kelvinlet", button(<DeformPanel store={w.store} />, "Apply Kelvinlet"));

  await nothing(async () => {
    w.editor.commands.scene.rename.execute("Ball 2", sphere.mesh);
    w.editor.undo();
  });

  writeMeshFaceSelection(toolState, sphere.id, Uint32Array.of(0, 1));
  await step("Delete Selected Faces", button(<SelectPanel store={w.store} />, '[data-select-action="delete"]'));

  await nothing(async () => {
    const repair = vi.spyOn(w.scene, "repair").mockRejectedValue(new Error("no room"));
    act(() => w.editor.view.setActiveTab("repair"));
    await button(<MeshToolStrip />, '[data-action="quick-repair-holes"]')();
    await settle();
    expect(repair).toHaveBeenCalled();
    repair.mockRestore();
  });

  act(() => w.store.select(box.mesh));
  await step("Hollow Mesh", button(<ModelingPanel tool="hollow" />, "[data-modeling-hollow-run]"));
  await step("Drain Hole", button(<ModelingPanel tool="drain" />, "[data-modeling-drain-center]"));

  doc.setMetrology({ pointCloud: createSyntheticSphereCloud(256, 1) });
  await step("Point Cloud Hull", button(<PointsPanel store={w.store} />, '[data-action="points-convex-hull"]'));

  const none = () => {};
  const tree = (
    <SceneTreePanel
      {...{ onLoad: none, onCancelLoad: none, onLoadPhantom: none, onLoadSample: none, onLoadDemo: none, onFocus: none }}
    />
  );
  act(() => [sphere, box].forEach(({ mesh }, k) => w.editor.select(mesh, k > 0)));
  await step("Create Group", button(tree, '[data-action="multi-create-analyze-group"]'));
  await step("Remove Mesh", async () => w.editor.commands.scene.remove.execute([box.mesh]));

  act(() => w.editor.view.setHistoryOpen(true));
  await inPanel(<HistoryBar />, async (bar) => {
    for (const to of [5, 0, labels.length, 1, 9, 0]) {
      await bar.click(`[data-history-step="${to}"]`);
      await settle();
      expect(w.counts()).toEqual({ undo: to, redo: labels.length - to, rows: labels, cursor: to });
      expect(stateOf(w), `at step ${to}`).toEqual(states[to]);
    }
  });
});
