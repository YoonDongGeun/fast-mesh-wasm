// The build plate panel's behaviour (#266): the plate's size, place and
// options (kept in the app state, so they persist and the viewport draws
// them), which meshes Arrange works on, and Arrange itself, one edit, with
// its report.
import type { SceneStore } from "fast-mesh-wasm/store";
import { useStoreSelector } from "fast-mesh-wasm/react";
import { useState } from "react";
import { useCommandRunner, useDocument, useEditor, useView } from "../../../editor-core/react";
import { arrangeMeshes, arrangeTargets, describeArrange, meshVisible } from "./arrange";
import { type BuildPlate, plateProblem } from "./plate";

const ARRANGE = "Arrange on Plate";

/** What the panel says about the last run: a line, and one per reason a mesh was left where it was. */
export interface PlateReport {
  text: string;
  left: string[];
  error: boolean;
}

export function useBuildPlate(store: SceneStore) {
  const { document, runner, view } = useEditor();
  const { busy, activeLabel } = useCommandRunner();
  const plate = useView((s) => s.buildPlate);
  const units = useView((s) => s.units);
  const items = useDocument((s) => s.items);
  const multi = useDocument((s) => s.multi);
  const selection = useStoreSelector((s) => s.selection);
  // Which meshes show, as a string so that only a change of it renders again.
  useStoreSelector((s) => items.map((i) => (s.meshes.get(i.mesh)?.desired.visible ? "1" : "0")).join(""));
  const [scope, setScope] = useState<"selected" | "all">("selected");
  const [report, setReport] = useState<PlateReport | null>(null);

  const count = (of: "selected" | "all") =>
    arrangeTargets(of, items, multi, selection, (m) => meshVisible(store, m)).length;
  const selected = count("selected");
  const all = count("all");
  const problem = plateProblem(plate);
  const ready = !busy && problem === null && (scope === "selected" ? selected : all) > 0;

  const set = (patch: Partial<BuildPlate>) => view.setBuildPlate(patch);

  /** Arranges the scope's meshes (one edit), and shows the plate. */
  const arrange = async () => {
    if (!ready) return;
    setReport(null);
    view.setBuildPlate({ visible: true });
    const targets = arrangeTargets(scope, items, multi, selection, (m) => meshVisible(store, m));
    const detail = targets.length === 1 ? targets[0].name : `${targets.length} items`;
    // It leaves the locked ones where they are, and its report names them.
    const changes = targets.filter((item) => !item.locked).map((item) => item.mesh);
    const onError = (e: unknown) =>
      setReport({ text: e instanceof Error ? e.message : String(e), left: [], error: true });
    const done = await runner.run({ label: ARRANGE, detail, changes, onError }, () =>
      arrangeMeshes({ store, app: document, items: targets, plate: view.getSnapshot().buildPlate }),
    );
    if (done !== undefined) {
      setReport({ ...describeArrange(done), error: done.placed === 0 });
    }
  };

  const arranging = activeLabel === ARRANGE;
  return { plate, units, set, scope, setScope, selected, all, problem, ready, arranging, report, arrange };
}
