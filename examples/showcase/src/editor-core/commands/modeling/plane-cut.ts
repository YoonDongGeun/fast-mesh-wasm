// Destructive plane cut modeling command routed directly through `CommandRunner`.
import type { CutReport } from "fast-mesh-wasm";
import { runPlaneCut } from "../../../engine/workbench-ops";
import { type AsyncEditorCommand, defineAsyncCommand } from "../define-command";
import { resolveMutableTarget } from "./format";
import type { ModelingCommandDeps, PlaneCutCommandOptions } from "./state";

export function createPlaneCutCommand(
  deps: ModelingCommandDeps,
): AsyncEditorCommand<[options?: PlaneCutCommandOptions], CutReport | undefined> {
  const { host, state, runStep } = deps;

  return defineAsyncCommand({
    id: "modeling:plane-cut",
    label: "Plane cut",
    canExecute: (options) => resolveMutableTarget(host, options?.mesh) !== null,
    execute: async (options) => {
      const target = resolveMutableTarget(host, options?.mesh);
      if (target === null) {
        return undefined;
      }
      const snap = state.getSnapshot();
      return runStep("modeling:plane-cut", "Plane cut", target.name, async () => {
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
