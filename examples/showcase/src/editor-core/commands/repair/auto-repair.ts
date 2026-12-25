// `autoRepair` command (general + preset branches) passing `view.units`.
// An edit in which the engine changed nothing leaves no undo step (see `Edits`).
import type { AutoRepairReport, RepairOp, RepairReport, Scene } from "fast-mesh-wasm";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { formatHealerDelta, healerCountsOf } from "../../../shared/domain/healer-metrics";
import {
  buildPresetAutoRepairRequest,
  formatPresetAutoRepairReport,
  MAX_LISTED,
  summarize,
} from "../../../shared/domain/repair-metrics";
import {
  buildAutoRepairRequest,
  formatRepairOpReport,
  voxelSizeField,
} from "../../../shared/domain/repair-options";
import { mayChange } from "../../lock-guard";
import { type AsyncEditorCommand, defineAsyncCommand } from "../define-command";
import { describeAutoRepairSummary } from "./format";
import type { AutoRepairCommandOptions, RepairCommandDeps } from "./state";

export function createAutoRepairCommand(
  deps: RepairCommandDeps,
): AsyncEditorCommand<[options?: AutoRepairCommandOptions], AutoRepairReport | undefined> {
  const { host, state, units, resolveTarget, run } = deps;

  return defineAsyncCommand({
    id: "repair:auto",
    label: "Auto repair",
    canExecute: (options) => mayChange(resolveTarget(options?.mesh)),
    execute: async (options) => {
      const target = resolveTarget(options?.mesh);
      if (target === null) {
        return undefined;
      }
      const snap = state.getSnapshot();
      const preset = options?.preset ?? snap.preset;
      const siOverride = options?.selfIntersectionMode ?? snap.siOverride;
      const weldTolerance = options?.weldTolerance ?? snap.weldTolerance;
      const minTriangles = options?.minTriangles ?? snap.minTriangles;
      const maxEdges = options?.maxEdges ?? snap.maxEdges;
      const fair = options?.fair ?? snap.fair;
      const voxelSizeStr =
        options?.voxelSize === undefined
          ? snap.siVoxelSize
          : typeof options.voxelSize === "number"
            ? String(options.voxelSize)
            : options.voxelSize;
      const scene = host.store.scene as Scene | WorkerScene;
      const settings = { weldTolerance, minTriangles, maxEdges, fair };

      const step = { id: "repair:auto", label: "Auto repair", target, changes: [target.mesh] };
      return run(step, async () => {
        if (preset === "general" && siOverride === "auto") {
          const inspectSi = options?.checkSelfIntersections === true;
          const analyzeOpts = inspectSi
            ? { weldTolerance, maxListed: MAX_LISTED, selfIntersection: true }
            : { weldTolerance, maxListed: MAX_LISTED };
          const aBefore = await scene.analyze(target.mesh, analyzeOpts);
          const beforeExtra = healerCountsOf(scene, target.mesh, aBefore);
          const beforeSummary = summarize(aBefore);
          const report = await host.store.repair(target.mesh, buildAutoRepairRequest(settings));
          const aAfter = await scene.analyze(target.mesh, analyzeOpts);
          const afterExtra = healerCountsOf(scene, target.mesh, aAfter);
          const afterSummary = summarize(aAfter);
          const unit = units();
          const stageLines = Object.entries(report)
            .filter(([, r]) => r !== undefined)
            .map(([op, r]) => formatRepairOpReport(op as RepairOp["op"], r as RepairReport, unit));
          const line = `Auto repair (one undo step): ${describeAutoRepairSummary(beforeSummary, afterSummary)}. ${stageLines.join("; ")}`;
          return {
            value: report,
            reportMesh: target.mesh,
            line,
            healerDelta: {
              mesh: target.mesh,
              text: formatHealerDelta(beforeSummary, afterSummary, beforeExtra, afterExtra),
            },
          };
        }

        const inspectSi = Boolean(options?.checkSelfIntersections) || preset === "print3d" || siOverride !== "auto";
        const aBefore = await scene.analyze(target.mesh, {
          weldTolerance,
          maxListed: MAX_LISTED,
          selfIntersection: inspectSi,
        });
        const beforeExtra = healerCountsOf(scene, target.mesh, aBefore);
        const request = buildPresetAutoRepairRequest({
          preset,
          selfIntersectionMode: siOverride === "auto" ? undefined : siOverride,
          ...settings,
          ...voxelSizeField(voxelSizeStr),
        });
        const report = await host.store.repair(target.mesh, request);
        const aAfter = await scene.analyze(target.mesh, {
          weldTolerance,
          maxListed: MAX_LISTED,
          selfIntersection: inspectSi,
        });
        const afterExtra = healerCountsOf(scene, target.mesh, aAfter);
        const beforeSummary = summarize(aBefore);
        const afterSummary = summarize(aAfter);
        const formatted = formatPresetAutoRepairReport(
          preset,
          report,
          beforeSummary,
          afterSummary,
          aBefore.selfIntersects,
          aAfter.selfIntersects,
          units(),
        );
        return {
          value: report,
          reportMesh: target.mesh,
          line: formatted.line,
          healerDelta: {
            mesh: target.mesh,
            text: formatHealerDelta(beforeSummary, afterSummary, beforeExtra, afterExtra),
          },
        };
      });
    },
  });
}
