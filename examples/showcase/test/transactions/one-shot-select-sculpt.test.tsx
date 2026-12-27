// @vitest-environment jsdom
// The buttons that change a mesh at once, in the select panel, the selection
// bar, the deform panel, the sculpt panel and the repair strip, with the
// engine in a real Worker: each is one undo step and one History row.
import { afterEach, beforeAll, beforeEach, describe, it } from "vitest";
import { featureChunks } from "../../src/app/ux/feature-chunks";
import type { Item } from "../../src/editor-core/document/types";
import { MeshToolStrip } from "../../src/editors/mesh/MeshToolStrip";
import { DeformTool } from "../../src/features/sculpt/tools/deform-tool";
import { SculptTool } from "../../src/features/sculpt/tools/sculpt-tool";
import { DeformPanel } from "../../src/features/sculpt/ui/DeformPanel";
import { SculptPanel } from "../../src/features/sculpt/ui/SculptPanel";
import { SelectPanel } from "../../src/features/select/ui/SelectPanel";
import { ViewportSelectionBar } from "../../src/features/select/ui/ViewportSelectionBar";
import { expectOneTransactionPerClick } from "../helpers/one-transaction";
import { ball } from "../helpers/stroke-script";
import { createWorkerEditor, cube, type WorkerEditor } from "../helpers/worker-editor";

let w: WorkerEditor;

beforeEach(async () => {
  w = await createWorkerEditor();
});

afterEach(() => w.dispose());

const add = (name: string, data: { positions: Float64Array; indices: Uint32Array }): Item => {
  const item = w.editor.document.addMesh(w.store, {
    name,
    ...data,
    center: [0, 0, 0],
    radius: 1,
    volumeId: null,
    preset: null,
  });
  w.store.select(item.mesh);
  return item;
};

describe("faces that are selected", () => {
  const FACES = Uint32Array.of(0, 1);

  for (const [button, label, name] of [
    ['[data-select-action="extract"]', "Extract Selected Faces", "extractSelectedFaces"],
    ['[data-select-action="split"]', "Detach Selected Faces", "splitSelectedFaces"],
    ['[data-select-action="delete"]', "Delete Selected Faces", "deleteSelectedFaces"],
  ] as const) {
    it(`select panel: ${label}`, async () => {
      const box = add("Box", cube());
      const select = () => w.editor.document.setSelectedFaces(box.id, FACES);
      const transaction = { label, detail: "Box", failAt: [[w.scene.repair, name] as const] };
      await expectOneTransactionPerClick(w, <SelectPanel />, button, transaction, select);
    });
  }

  it("select panel: Fill Holes", async () => {
    const { positions, indices } = cube();
    add("Open box", { positions, indices: indices.slice(6) });
    await expectOneTransactionPerClick(w, <SelectPanel />, '[data-select-action="fill-holes"]', {
      label: "Fill Holes",
      detail: "Open box",
      failAt: [[w.scene.repair, "fillHoles"]],
    });
  });

  for (const [action, label, on, name] of [
    ["delete", "Delete Selected Faces", "repair", "deleteSelectedFaces"],
    ["detach", "Detach Selected Faces", "repair", "splitSelectedFaces"],
    ["extrude", "Extrude Selected Faces", "scene", "extrudeFaces"],
  ] as const) {
    it(`selection bar: ${label}`, async () => {
      const box = add("Box", cube());
      const select = () => w.editor.document.setSelectedFaces(box.id, FACES);
      const failAt = [[on === "repair" ? w.scene.repair : w.scene, name] as const];
      const transaction = { label, detail: "Box", failAt, staysOn: true };
      await expectOneTransactionPerClick(w, <ViewportSelectionBar />, `[data-vsb-action="${action}"]`, transaction, select);
    });
  }
});

describe("the deform panel's buttons", () => {
  /** A vertex of the ball that is held in place, and another to pull. */
  const HELD = 3;
  const PULLED = ball().positions.length / 3 - 10;
  const deform = () => w.editor.toolbox.get(DeformTool)!;
  const expectOneTransaction = (label: string, solver: "applyFfd" | "applyArap" | "applyKelvinlet" | "applyXpbd") =>
    expectOneTransactionPerClick(w, <DeformPanel />, label, { label, detail: "Ball", failAt: [[w.scene.deform, solver]] });

  it("Apply FFD", async () => {
    add("Ball", ball());
    await w.settle();
    await deform().commands.buildLattice.execute();
    deform().set("ffd", { point: [0, 0, 0], step: [0.4, 0, 0] });
    deform().moveControlPoint();
    await expectOneTransaction("Apply FFD", "applyFfd");
  });

  it("Apply ARAP", async () => {
    const { mesh } = add("Ball", ball());
    deform().setMethod("arap");
    deform().toggleAnchor(mesh, HELD);
    deform().set("arap", { handle: PULLED, step: [0.4, 0, 0] });
    deform().addHandle();
    await expectOneTransaction("Apply ARAP", "applyArap");
  });

  it("Apply Kelvinlet", async () => {
    add("Ball", ball());
    deform().setMethod("kelvinlet");
    await expectOneTransaction("Apply Kelvinlet", "applyKelvinlet");
  });

  it("Apply XPBD", async () => {
    const { mesh } = add("Ball", ball());
    deform().setMethod("xpbd");
    deform().toggleAnchor(mesh, HELD);
    await expectOneTransaction("Apply XPBD", "applyXpbd");
  });
});

it("the sculpt toolbox: Remesh ROI", async () => {
  // Flat: it has triangles at its middle, where the region is.
  add("Plate", {
    positions: Float64Array.of(-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0),
    indices: Uint32Array.of(0, 1, 2, 0, 2, 3),
  });
  w.editor.toolbox.get(SculptTool)!.set({ dyntopo: true, dyntopoDetail: 0.08 });
  w.editor.openTool("sculpt", null);
  await expectOneTransactionPerClick(w, <SculptPanel />, '[data-action="sculpt-dyntopo-apply"]', {
    label: "Remesh ROI",
    detail: "Plate",
    failAt: [[w.scene, "applyDyntopo"]],
  });
});

describe("the repair strip", () => {
  // Its buttons come with the code of the repair tool.
  beforeAll(() => featureChunks.meshRepair.load());

  const [a, b, ...others] = cube().indices;
  const flipped = [b, a, ...others];
  for (const [action, label, indices] of [
    ["auto", "Auto Heal", flipped.slice(0, -6)],
    ["holes", "Fill Holes", cube().indices.slice(6)],
    ["orient", "Fix Normals", flipped],
    ["manifold", "Make Manifold", [a, b, ...others, 4, 5, 8]], // A third face on one edge.
  ] as const) {
    it(label, async () => {
      add("Box", {
        positions: Float64Array.of(...cube().positions, 0, -3, 0),
        indices: Uint32Array.from(indices),
      });
      w.editor.view.setActiveTab("repair");
      await expectOneTransactionPerClick(w, <MeshToolStrip />, `[data-action="quick-repair-${action}"]`, {
        label,
        detail: "Box",
        failAt: [[w.scene, "repair"]],
        staysOn: true,
      });
    });
  }
});
