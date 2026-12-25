// Surface cleanup (`denoise`, `delaunayFlips`) and envelope `wrap` commands.
// An edit in which the engine changed nothing leaves no undo step (see `Edits`).
import type { DelaunayFlipReport, DenoiseReport, WrapOptions, WrapPlan } from "fast-mesh-wasm";
import {
  planWrap,
  runDelaunayFlips,
  runDenoise,
  runWrap,
  type WrapRunResult,
} from "../../../engine/workbench-ops";
import { worldExtent } from "../../../shared/domain/repair-metrics";
import { facesToChange } from "../../document/selected-faces";
import { mayChange } from "../../lock-guard";
import { type AsyncEditorCommand, defineAsyncCommand } from "../define-command";
import {
  defaultWrapGap,
  describeDelaunayFlipsReport,
  describeDenoiseReport,
  describeWrapReport,
  formatVoxelCount,
  largestScale,
  wrapMeshName,
} from "./format";
import type {
  DelaunayFlipsCommandOptions,
  DenoiseCommandOptions,
  RepairCommandDeps,
  WrapCommandOptions,
} from "./state";

export interface RepairCleanupAndWrapCommands {
  readonly denoise: AsyncEditorCommand<[options?: DenoiseCommandOptions], DenoiseReport | undefined>;
  readonly delaunayFlips: AsyncEditorCommand<[options?: DelaunayFlipsCommandOptions], DelaunayFlipReport | undefined>;
  readonly wrap: AsyncEditorCommand<[options?: WrapCommandOptions], WrapRunResult | undefined>;
}

export function createRepairCleanupAndWrapCommands(deps: RepairCommandDeps): RepairCleanupAndWrapCommands {
  const { host, state, units, resolveTarget, resolveWrapSources, run } = deps;

  return {
    denoise: defineAsyncCommand({
      id: "repair:denoise",
      label: "Denoise",
      canExecute: (options) => mayChange(resolveTarget(options?.mesh)),
      execute: async (options) => {
        const target = resolveTarget(options?.mesh);
        if (target === null) {
          return undefined;
        }
        const snap = state.getSnapshot();
        const iterations = options?.iterations ?? snap.denoiseIterations;
        const strength = options?.strength ?? snap.denoiseStrength;
        const featureAngle = options?.featureAngle ?? snap.denoiseFeatureAngle;
        return run({ id: "repair:denoise", label: "Denoise", target, changes: [target.mesh] }, async () => {
          const report = await runDenoise({
            store: host.store,
            mesh: target.mesh,
            options: {
              iterations,
              strength,
              featureAngle,
              ...(options?.selectedOnly ? { region: facesToChange(host, target) } : {}),
            },
          });
          const scale = largestScale(host.store.scene.placement(target.mesh).scale);
          return {
            value: report,
            reportMesh: target.mesh,
            line: describeDenoiseReport(report, units(), scale),
          };
        });
      },
    }),

    delaunayFlips: defineAsyncCommand({
      id: "repair:delaunay-flips",
      label: "Delaunay flips",
      canExecute: (options) => mayChange(resolveTarget(options?.mesh)),
      execute: async (options) => {
        const target = resolveTarget(options?.mesh);
        if (target === null) {
          return undefined;
        }
        const snap = state.getSnapshot();
        const dihedralLimit = options?.dihedralLimit ?? snap.delaunayDihedralLimit;
        const step = { id: "repair:delaunay-flips", label: "Delaunay flips", target, changes: [target.mesh] };
        return run(step, async () => {
          const report = await runDelaunayFlips({
            store: host.store,
            mesh: target.mesh,
            options: {
              dihedralLimit,
              ...(options?.selectedOnly ? { region: facesToChange(host, target) } : {}),
            },
          });
          return {
            value: report,
            reportMesh: target.mesh,
            line: describeDelaunayFlipsReport(report),
          };
        });
      },
    }),

    wrap: defineAsyncCommand({
      id: "repair:wrap",
      label: "Wrap",
      // Non-destructive: creates a new mesh from world shapes without mutating sources.
      canExecute: (options) => resolveWrapSources(options?.sources) !== null,
      execute: async (options) => {
        const sources = resolveWrapSources(options?.sources);
        if (sources === null) {
          return undefined;
        }
        const snap = state.getSnapshot();
        const name = options?.name ?? wrapMeshName(sources);
        const sizing = options?.sizing ?? snap.wrapSizing;
        const voxelSize = options?.voxelSize !== undefined ? options.voxelSize : snap.wrapVoxelSize;
        const detail = options?.detail ?? snap.wrapDetail;
        const project = options?.project ?? snap.wrapProject;
        const gapInput = options?.gap !== undefined ? options.gap : snap.wrapGap;

        return run({ id: "repair:wrap", label: "Wrap", target: sources[0], changes: [] }, async () => {
          const gap = Math.max(0, gapInput ?? defaultWrapGap(worldExtent(host.store.scene, sources)));
          const wrapOptions: WrapOptions = { gap, project };
          if (sizing === "voxel" && voxelSize !== null && voxelSize > 0) {
            wrapOptions.voxelSize = voxelSize;
          } else {
            wrapOptions.detail = detail;
          }
          if (options?.maxVoxels !== undefined) {
            wrapOptions.maxVoxels = options.maxVoxels;
          }
          const plan: WrapPlan = await planWrap({ store: host.store, sources, options: wrapOptions });
          if (!plan.fits) {
            throw new Error(
              `Wrap grid ${plan.dims.join(" × ")} (${formatVoxelCount(plan.voxels)} voxels) exceeds limit of ${formatVoxelCount(plan.maxVoxels)} voxels.`,
            );
          }
          const result = await runWrap({
            store: host.store,
            app: host.document,
            name,
            sources,
            options: wrapOptions,
          });
          return {
            value: result,
            reportMesh: result.item.mesh,
            line: describeWrapReport(result.item.name, result),
          };
        });
      },
    }),
  };
}
