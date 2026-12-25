// Destructive plane cut modeling command routed directly through `CommandRunner`.
import type { CutReport } from "fast-mesh-wasm";
import { runPlaneCut } from "../../../engine/workbench-ops";
import { mayChange } from "../../lock-guard";
import { type AsyncEditorCommand, defineAsyncCommand } from "../define-command";
import { resolveTarget } from "./format";
import type { ModelingCommandDeps, PlaneCutCommandOptions } from "./state";

export function createPlaneCutCommand(
  deps: ModelingCommandDeps,
): AsyncEditorCommand<[options?: PlaneCutCommandOptions], CutReport | undefined> {
  const { host, state, runStep } = deps;

  return defineAsyncCommand({
    id: "modeling:plane-cut",
    label: "Plane cut",
    canExecute: (options) => mayChange(resolveTarget(host, options?.mesh)),
    execute: async (options) => {
      const target = resolveTarget(host, options?.mesh);
      if (target === null) {
        return undefined;
      }
      const snap = state.getSnapshot();
      const step = { id: "modeling:plane-cut", label: "Plane cut", detail: target.name, changes: [target.mesh] };
      return runStep(step, async () => {
        const r = await runPlaneCut({
          store: host.store,
          mesh: target.mesh,
          axis: options?.axis ?? snap.cutAxis,
          customNormal: options?.customNormal ?? snap.cutCustomNormal,
          offset: options?.offset ?? snap.cutOffset,
          cap: options?.cap ?? snap.cutCap,
          keepSide: options?.keepSide ?? snap.cutKeepSide,
        });
        return {
          value: r,
          text: `Kept ${r.keptTriangles.toLocaleString()} tris (removed ${r.removedTriangles.toLocaleString()}, cap ${r.capTriangles.toLocaleString()})`,
        };
      });
    },
  });
}
