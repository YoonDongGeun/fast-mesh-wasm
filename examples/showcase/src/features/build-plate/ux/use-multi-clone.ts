// The Multi-Clone section's behaviour (#266): the array's layout (pattern,
// copies, columns or axis, spacing), whether it can run on the selected
// mesh, and the run, one edit, with its report.
import type { SceneStore } from "fast-mesh-wasm/store";
import { useState } from "react";
import type { Item } from "../../../editor-core/document/types";
import { useCommandRunner, useEditor, useView } from "../../../editor-core/react";
import { type CloneLayout, cloneMesh, cloneProblem, DEFAULT_CLONE_LAYOUT } from "./multi-clone";

const CLONE = "Clone Mesh";

export function useMultiClone(store: SceneStore, selectedItem: Item | null) {
  const { document, runner } = useEditor();
  const { busy, activeLabel } = useCommandRunner();
  const units = useView((s) => s.units);
  const up = useView((s) => s.buildPlate.up);
  const [layout, setLayout] = useState<CloneLayout>(DEFAULT_CLONE_LAYOUT);
  const [report, setReport] = useState<{ text: string; error: boolean } | null>(null);

  const problem = selectedItem === null ? null : cloneProblem(layout, selectedItem.triangles);
  const ready = !busy && selectedItem !== null && problem === null;

  /** Makes the copies of the selected mesh (one edit) and selects them with it. */
  const run = async () => {
    if (!ready || selectedItem === null) return;
    setReport(null);
    const onError = (e: unknown) => setReport({ text: e instanceof Error ? e.message : String(e), error: true });
    const copies = await runner.run({ label: CLONE, detail: selectedItem.name, changes: [], onError }, () =>
      cloneMesh({ store, app: document, item: selectedItem, layout, up }),
    );
    if (copies !== undefined) {
      const made = `${copies.length} ${copies.length === 1 ? "copy" : "copies"}`;
      setReport({ text: `Added ${made} of ${selectedItem.name}, selected with it`, error: false });
    }
  };

  return {
    units,
    up,
    layout,
    set: (patch: Partial<CloneLayout>) => setLayout((l) => ({ ...l, ...patch })),
    problem,
    ready,
    cloning: activeLabel === CLONE,
    report,
    run,
  };
}
