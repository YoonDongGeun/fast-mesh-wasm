// Offset and shell modeling commands (0-change steps suppressed by Rust `end_step()` + `skipEmpty`).
import type { OffsetReport, ShellReport } from "fast-mesh-wasm";
import { type OffsetModeAlgorithm, runOffset, runShell } from "../../../engine/workbench-ops";
import { describeReport } from "../../../shared/domain/repair-metrics";
import type { Item } from "../../document/editor-document";
import { type AsyncEditorCommand, defineAsyncCommand } from "../define-command";
import { resolveMutableTarget } from "./format";
import {
  type ModelingCommandDeps,
  offsetBlocked,
  type OffsetCommandOptions,
  type ShellCommandOptions,
} from "./state";

export interface ModelingOffsetShellCommands {
  readonly offset: AsyncEditorCommand<[options?: OffsetCommandOptions], OffsetReport | undefined>;
  readonly shell: AsyncEditorCommand<[options?: ShellCommandOptions], ShellReport | undefined>;
}

export function createOffsetShellCommands(deps: ModelingCommandDeps): ModelingOffsetShellCommands {
  const { host, state, runStep } = deps;

  const resolveOffsetArgs = (
    options?: OffsetCommandOptions,
  ): { target: Item; distance: number; algorithm: OffsetModeAlgorithm; voxelSize: number | undefined } | null => {
    const target = resolveMutableTarget(host, options?.mesh);
    if (target === null) {
      return null;
    }
    const snap = state.getSnapshot();
    const algorithm = options?.algorithm ?? snap.offsetAlgorithm;
    const distance = options?.distance ?? snap.offsetDistance;
    const voxelSizeStr =
      options?.voxelSize === undefined
        ? snap.offsetVoxelSize
        : typeof options.voxelSize === "number"
          ? String(options.voxelSize)
          : options.voxelSize;
    if (offsetBlocked(algorithm, distance, voxelSizeStr)) {
      return null;
    }
    return {
      target,
      distance,
      algorithm,
      voxelSize: voxelSizeStr === "" ? undefined : Number(voxelSizeStr),
    };
  };

  return {
    offset: defineAsyncCommand({
      id: "modeling:offset",
      label: "Offset",
      canExecute: (options) => resolveOffsetArgs(options) !== null,
      execute: async (options) => {
        const resolved = resolveOffsetArgs(options);
        if (resolved === null) {
          return undefined;
        }
        return runStep("modeling:offset", "Offset", resolved.target.name, async () => {
          const r = await runOffset({
            store: host.store,
            mesh: resolved.target.mesh,
            distance: resolved.distance,
            algorithm: resolved.algorithm,
            voxelSize: resolved.voxelSize,
          });
          return { value: r, text: describeReport("offset", r, host.view.getSnapshot().units) };
        });
      },
    }),

    shell: defineAsyncCommand({
      id: "modeling:shell",
      label: "Shell",
      canExecute: (options) => {
        const thickness = options?.thickness ?? state.getSnapshot().shellThickness;
        return resolveMutableTarget(host, options?.mesh) !== null && Number.isFinite(thickness) && thickness > 0;
      },
      execute: async (options) => {
        const target = resolveMutableTarget(host, options?.mesh);
        const thickness = options?.thickness ?? state.getSnapshot().shellThickness;
        if (target === null || !Number.isFinite(thickness) || !(thickness > 0)) {
          return undefined;
        }
        return runStep("modeling:shell", "Shell", target.name, async () => {
          const r = await runShell({ store: host.store, mesh: target.mesh, thickness });
          return { value: r, text: describeReport("shell", r, host.view.getSnapshot().units) };
        });
      },
    }),
  };
}
