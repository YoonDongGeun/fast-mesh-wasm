// Single-op repair, continuity hole filling, and partial arc bridging commands.
// An edit in which the engine changed nothing leaves no undo step (see `Edits`).
import type { BridgeStats, FillContinuityStats, MeshHandle, RepairOp, RepairReport } from "fast-mesh-wasm";
import { plural } from "../../../shared/domain/repair-metrics";
import { formatRepairOpReport } from "../../../shared/domain/repair-options";
import { mayChange } from "../../lock-guard";
import { type AsyncEditorCommand, defineAsyncCommand } from "../define-command";
import { continuityGrade, describeFillContinuity, REPAIR_OP_LABELS } from "./format";
import type {
  BridgePartialArcsCommandOptions,
  FillAllHolesCommandOptions,
  FillHoleCommandOptions,
  RepairCommandDeps,
} from "./state";

export interface RepairOpsAndHolesCommands {
  readonly runOp: AsyncEditorCommand<[op: RepairOp, mesh?: MeshHandle], RepairReport | undefined>;
  readonly fillAllHoles: AsyncEditorCommand<[options?: FillAllHolesCommandOptions], FillContinuityStats | undefined>;
  readonly fillHole: AsyncEditorCommand<[options: FillHoleCommandOptions], FillContinuityStats | undefined>;
  readonly bridgePartialArcs: AsyncEditorCommand<[options: BridgePartialArcsCommandOptions], BridgeStats | undefined>;
}

export function createRepairOpsAndHolesCommands(deps: RepairCommandDeps): RepairOpsAndHolesCommands {
  const { host, state, units, resolveTarget, run } = deps;

  return {
    runOp: defineAsyncCommand({
      id: "repair:run-op",
      label: "Repair",
      canExecute: (_op, mesh) => mayChange(resolveTarget(mesh)),
      execute: async (op, mesh) => {
        const target = resolveTarget(mesh);
        if (target === null) {
          return undefined;
        }
        const label = REPAIR_OP_LABELS[op.op] ?? "Repair";
        return run({ id: "repair:run-op", label, target, changes: [target.mesh] }, async () => {
          const report = (await host.store.repair(target.mesh, op)) as RepairReport;
          return {
            value: report,
            reportMesh: target.mesh,
            line: formatRepairOpReport(op.op, report, units()),
          };
        });
      },
    }),

    fillAllHoles: defineAsyncCommand({
      id: "repair:fill-all-holes",
      label: "Fill all holes",
      canExecute: (options) => mayChange(resolveTarget(options?.mesh)),
      execute: async (options) => {
        const target = resolveTarget(options?.mesh);
        if (target === null) {
          return undefined;
        }
        const snap = state.getSnapshot();
        const continuity = options?.continuity ?? snap.continuity;
        const refinePatch = options?.refinePatch ?? snap.refinePatch;
        const detectIslands = options?.detectIslands ?? snap.detectIslands;
        const maxEdges = options?.maxHoleVertices ?? snap.maxEdges;
        const modeLabel = continuityGrade(continuity);
        const label = `Fill continuity (${modeLabel})`;

        return run({ id: "repair:fill-all-holes", label, target, changes: [target.mesh] }, async () => {
          const fillAll = host.store.scene.fillAllHolesContinuity;
          if (!fillAll) {
            throw new Error("Continuity hole filling is unavailable on the current scene.");
          }
          const stats = await fillAll.call(host.store.scene, target.mesh, {
            continuity,
            refinePatch,
            detectIslands,
            ...(maxEdges > 0 ? { maxHoleVertices: maxEdges } : {}),
          });
          host.store.commitFrame();
          return {
            value: stats,
            reportMesh: target.mesh,
            line: describeFillContinuity(modeLabel, stats),
          };
        });
      },
    }),

    fillHole: defineAsyncCommand({
      id: "repair:fill-hole",
      label: "Fill hole",
      canExecute: (options) =>
        mayChange(resolveTarget(options?.mesh)) && Number.isInteger(options.loopIndex) && options.loopIndex >= 0,
      execute: async (options) => {
        const target = resolveTarget(options?.mesh);
        if (target === null || !Number.isInteger(options.loopIndex) || options.loopIndex < 0) {
          return undefined;
        }
        const snap = state.getSnapshot();
        const continuity = options.continuity ?? snap.continuity;
        const refinePatch = options.refinePatch ?? snap.refinePatch;
        const detectIslands = options.detectIslands ?? snap.detectIslands;
        const modeLabel = continuityGrade(continuity);
        const label = `Fill continuity (${modeLabel})`;

        return run({ id: "repair:fill-hole", label, target, changes: [target.mesh] }, async () => {
          const fillOne = host.store.scene.fillHoleContinuity;
          if (!fillOne) {
            throw new Error("Continuity hole filling is unavailable on the current scene.");
          }
          const stats = await fillOne.call(host.store.scene, target.mesh, options.loopIndex, {
            continuity,
            refinePatch,
            detectIslands,
          });
          host.store.commitFrame();
          return {
            value: stats,
            reportMesh: target.mesh,
            line: describeFillContinuity(modeLabel, stats),
          };
        });
      },
    }),

    bridgePartialArcs: defineAsyncCommand({
      id: "repair:bridge-partial-arcs",
      label: "Bridge partial arcs",
      canExecute: (options) =>
        mayChange(resolveTarget(options?.mesh)) &&
        options.loopAVertices.length > 0 &&
        options.loopBVertices.length > 0,
      execute: async (options) => {
        const target = resolveTarget(options?.mesh);
        if (target === null || options.loopAVertices.length === 0 || options.loopBVertices.length === 0) {
          return undefined;
        }
        const snap = state.getSnapshot();
        const step = {
          id: "repair:bridge-partial-arcs",
          label: "Bridge partial arcs",
          target,
          changes: [target.mesh],
        };
        return run(step, async () => {
          const bridge = host.store.scene.bridgePartialArcs;
          if (!bridge) {
            throw new Error("Partial arc bridging is unavailable on the current scene.");
          }
          const stats = await bridge.call(
            host.store.scene,
            target.mesh,
            options.loopAVertices,
            options.loopBVertices,
            {
              ...(options.loopAIndex !== undefined ? { loopAIndex: options.loopAIndex } : {}),
              arcARange: options.arcARange ?? [snap.arcAStart, snap.arcAEnd],
              ...(options.loopBIndex !== undefined ? { loopBIndex: options.loopBIndex } : {}),
              arcBRange: options.arcBRange ?? [snap.arcBStart, snap.arcBEnd],
              twistOffset: options.twistOffset ?? snap.partialTwist,
              subdivisions: options.subdivisions ?? snap.partialSubdiv,
            },
          );
          host.store.commitFrame();
          return {
            value: stats,
            reportMesh: target.mesh,
            line: `Arc bridge: +${plural(stats.trianglesAdded, "triangle")}, +${plural(stats.verticesAdded, "vertex", "vertices")} (arcs ${stats.arcAVertices}x${stats.arcBVertices}, ${plural(stats.resultingLoops, "loop")} left)`,
          };
        });
      },
    }),
  };
}
