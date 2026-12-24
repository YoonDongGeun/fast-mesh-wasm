// @vitest-environment jsdom
// The buttons that change a mesh at once, in the select panel, the selection
// bar, the deform panel, the sculpt toolbox and the repair strip, with the
// engine in a real Worker: each is one undo step and one History row.
import { afterEach, beforeEach, describe, it } from "vitest";
import { act, type ReactNode } from "react";
import type { Item } from "../../src/editor-core/document/types";
import type { Wave6DeformState } from "../../src/editor-core/state/types";
import { MeshToolStrip } from "../../src/editors/mesh/MeshToolStrip";
import { ViewportSelectionBar } from "../../src/editors/mesh/ViewportSelectionBar";
import { DeformPanel } from "../../src/features/sculpt/ui/DeformPanel";
import { SculptToolbox } from "../../src/features/sculpt/ui/Toolbox";
import { applyDisplacementToLattice } from "../../src/features/sculpt/ux/ffd-lattice";
import { patchDeform } from "../../src/features/sculpt/ux/use-deform-state";
import { SelectPanel } from "../../src/features/select/ui/SelectPanel";
import { writeMeshFaceSelection } from "../../src/features/select/ux/face-selection-ops";
import { expectOneEdit, mountPanel, type OneEdit, type Panel } from "../helpers/one-edit";
import { ball } from "../helpers/stroke-script";
import { createWorkerEditor, cube, type WorkerEditor } from "../helpers/worker-editor";

let w: WorkerEditor;
let panel: Panel | null = null;

beforeEach(async () => {
  w = await createWorkerEditor();
});

afterEach(async () => {
  await panel?.close();
  panel = null;
  w.dispose();
});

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

/** Shows `node`, clicks `button` once per run, and checks the edit. */
async function press(node: ReactNode, button: string, edit: Omit<OneEdit, "run">, before?: () => void) {
  await act(async () => w.settle());
  panel = await mountPanel(w, node);
  await expectOneEdit(w, {
    ...edit,
    run: async () => {
      await act(async () => before?.());
      await panel!.click(button);
    },
  });
}

describe("faces that are selected", () => {
  const FACES = Uint32Array.of(0, 1);

  for (const [button, label, name] of [
    ['[data-select-action="extract"]', "Extract Selected Faces", "extractSelectedFaces"],
    ['[data-select-action="split"]', "Detach Selected Faces", "splitSelectedFaces"],
    ['[data-select-action="delete"]', "Delete Selected Faces", "deleteSelectedFaces"],
  ] as const) {
    it(`select panel: ${label}`, async () => {
      const box = add("Box", cube());
      const select = () => writeMeshFaceSelection(w.editor.toolState, box.id, FACES);
      const edit = { label, detail: "Box", failAt: [[w.scene.repair, name] as const] };
      await press(<SelectPanel store={w.store} />, button, edit, select);
    });
  }

  it("select panel: Fill Holes", async () => {
    const { positions, indices } = cube();
    add("Open box", { positions, indices: indices.slice(6) });
    await press(<SelectPanel store={w.store} />, '[data-select-action="fill-holes"]', {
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
      const select = () => writeMeshFaceSelection(w.editor.toolState, box.id, FACES);
      const failAt = [[on === "repair" ? w.scene.repair : w.scene, name] as const];
      const edit = { label, detail: "Box", failAt };
      await press(<ViewportSelectionBar />, `[data-vsb-action="${action}"]`, edit, select);
    });
  }
});

describe("the deform panel's buttons", () => {
  const deform = (patch: Partial<Wave6DeformState>) => patchDeform(w.editor.toolState, patch);
  /** A vertex of the ball held in place, and another pulled out. */
  const HELD = 3;
  const pulled = () => {
    const { positions } = ball();
    const v = positions.length / 3 - 10;
    return { vertex: v, target: [0, 1, 2].map((a) => positions[v * 3 + a] * 1.4) as [number, number, number] };
  };

  it("Apply FFD", async () => {
    const { mesh } = add("Ball", ball());
    await w.settle();
    const cage = await w.scene.deform!.buildFfdLattice(mesh, [3, 3, 3], "bernstein", 0);
    deform({ algorithm: "ffd", ffdLattice: applyDisplacementToLattice(cage, 0, [0.4, 0, 0]) });
    await press(<DeformPanel store={w.store} />, "Apply FFD", {
      label: "Apply FFD",
      detail: "Ball",
      failAt: [[w.scene.deform, "applyFfd"]],
    });
  });

  it("Apply ARAP", async () => {
    add("Ball", ball());
    deform({ algorithm: "arap", arapAnchors: [HELD], arapHandles: [pulled()] });
    await press(<DeformPanel store={w.store} />, "Apply ARAP", {
      label: "Apply ARAP",
      detail: "Ball",
      failAt: [[w.scene.deform, "applyArap"]],
    });
  });

  it("Apply Kelvinlet", async () => {
    add("Ball", ball());
    deform({ algorithm: "kelvinlet" });
    await press(<DeformPanel store={w.store} />, "Apply Kelvinlet", {
      label: "Apply Kelvinlet",
      detail: "Ball",
      failAt: [[w.scene.deform, "applyKelvinlet"]],
    });
  });

  it("Apply XPBD", async () => {
    add("Ball", ball());
    deform({ algorithm: "xpbd", arapAnchors: [HELD] });
    await press(<DeformPanel store={w.store} />, "Apply XPBD", {
      label: "Apply XPBD",
      detail: "Ball",
      failAt: [[w.scene.deform, "applyXpbd"]],
    });
  });
});

it("the sculpt toolbox: Remesh ROI", async () => {
  const { mesh } = add("Ball", ball());
  w.editor.toolState.setBrushPick({ mesh, point: [0, 0, 1] });
  w.editor.toolState.setSculptDyntopo(true);
  w.editor.toolState.setSculptDyntopoDetail(0.08);
  await press(<SculptToolbox />, '[data-action="sculpt-dyntopo-apply"]', {
    label: "Remesh ROI",
    detail: "Ball",
    failAt: [[w.scene, "applyDyntopo"]],
  });
});

describe("the repair strip", () => {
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
      await press(<MeshToolStrip />, `[data-action="quick-repair-${action}"]`, {
        label,
        detail: "Box",
        failAt: [[w.scene, "repair"]],
      });
    });
  }
});
