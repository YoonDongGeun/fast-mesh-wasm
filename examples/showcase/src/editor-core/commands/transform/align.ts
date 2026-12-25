// Rigid ICP, multistage coarse+ICP, and landmark alignment commands reading
// `document.alignPair` directly, each through `CommandRunner`.
import type { LandmarkAlignment, MeshHandle, RegisterResult } from "fast-mesh-wasm";
import {
  type MultistageAlignResult,
  runIcpAlign,
  runLandmarkAlign,
  runMultistageAlign,
} from "../../../engine/workbench-ops";
import { worldPoint } from "../../../shared/domain/placement-math";
import type { Item } from "../../document/editor-document";
import { mayChange } from "../../lock-guard";
import { type AsyncEditorCommand, defineAsyncCommand } from "../define-command";
import {
  errorMessage,
  type IcpAlignCommandOptions,
  type LandmarkAlignCommandOptions,
  type MultistageAlignCommandOptions,
  type TransformCommandDeps,
} from "./state";

export interface TransformAlignCommands {
  readonly icpAlign: AsyncEditorCommand<[options?: IcpAlignCommandOptions], RegisterResult | undefined>;
  readonly multistageAlign: AsyncEditorCommand<
    [options?: MultistageAlignCommandOptions],
    MultistageAlignResult | undefined
  >;
  readonly landmarkAlign: AsyncEditorCommand<[options: LandmarkAlignCommandOptions], LandmarkAlignment | undefined>;
}

function pickDistinctLive(items: readonly Item[], exclude: MeshHandle, preferred: MeshHandle | null): Item | null {
  if (preferred !== null && preferred !== exclude) {
    const match = items.find((item) => item.mesh === preferred);
    if (match !== undefined) {
      return match;
    }
  }
  return items.find((item) => item.mesh !== exclude) ?? null;
}

export function createTransformAlignCommands(deps: TransformCommandDeps): TransformAlignCommands {
  const { host, state, isDisposed, liveItems, resolveLiveItem } = deps;

  const resolveAlignPair = (movingArg?: MeshHandle, fixedArg?: MeshHandle): { moving: Item; fixed: Item } | null => {
    if (host.runner.busy) {
      return null;
    }
    const { alignPair } = host.document.getSnapshot();
    const items = liveItems();
    const moving =
      movingArg !== undefined
        ? resolveLiveItem(movingArg)
        : resolveLiveItem(alignPair.moving) ?? resolveLiveItem(host.selectedItem?.mesh) ?? items[0] ?? null;
    if (moving === null) {
      return null;
    }
    const fixed =
      fixedArg !== undefined ? resolveLiveItem(fixedArg) : pickDistinctLive(items, moving.mesh, alignPair.fixed);
    if (fixed === null || fixed.mesh === moving.mesh) {
      return null;
    }
    return { moving, fixed };
  };

  const onError = (err: unknown) => {
    if (!isDisposed()) {
      state.update({ error: errorMessage(err) });
    }
  };

  return {
    icpAlign: defineAsyncCommand({
      id: "transform:icp-align",
      label: "ICP Align",
      canExecute: (options) => mayChange(resolveAlignPair(options?.moving, options?.fixed)?.moving),
      execute: async (options) => {
        const pair = resolveAlignPair(options?.moving, options?.fixed);
        if (pair === null) {
          return undefined;
        }
        const snap = state.getSnapshot();
        const maxIterations = Math.max(1, Math.round(options?.maxIterations ?? snap.maxIterations));
        const overlap = Math.max(0.05, Math.min(1, options?.overlap ?? snap.overlap));
        const rawMaxDistance = options?.maxDistance ?? snap.maxDistance;
        const maxDistance = rawMaxDistance > 0 ? rawMaxDistance : undefined;

        return host.runner.run(
          {
            id: "transform:icp-align",
            label: "ICP Align",
            detail: pair.moving.name,
            changes: [pair.moving.mesh],
            onError,
          },
          async (ctx) => {
            state.update({ error: null });
            const result = await runIcpAlign({
              store: host.store,
              moving: pair.moving.mesh,
              fixed: pair.fixed.mesh,
              maxIterations,
              overlap,
              maxDistance,
            });
            if (ctx.signal.aborted || isDisposed()) {
              return undefined;
            }
            if (!result.applied) {
              ctx.markNoOp();
            }
            state.update({ icpResult: result, error: null });
            return result;
          },
        );
      },
    }),

    multistageAlign: defineAsyncCommand({
      id: "transform:multistage-align",
      label: "Coarse + ICP Align",
      canExecute: (options) => mayChange(resolveAlignPair(options?.moving, options?.fixed)?.moving),
      execute: async (options) => {
        const pair = resolveAlignPair(options?.moving, options?.fixed);
        if (pair === null) {
          return undefined;
        }
        const snap = state.getSnapshot();
        const coarseMethod = options?.coarseMethod ?? snap.coarseMethod;
        const objective = options?.objective ?? snap.objective;
        const maxIterations = Math.max(1, Math.round(options?.maxIterations ?? snap.maxIterations));
        const overlap = Math.max(0.05, Math.min(1, options?.overlap ?? snap.overlap));
        const rawMaxDistance = options?.maxDistance ?? snap.maxDistance;
        const maxDistance = rawMaxDistance > 0 ? rawMaxDistance : undefined;

        return host.runner.run(
          {
            id: "transform:multistage-align",
            label: "Coarse + ICP Align",
            detail: pair.moving.name,
            changes: [pair.moving.mesh],
            onError,
          },
          async (ctx) => {
            state.update({ error: null });
            const result = await runMultistageAlign({
              store: host.store,
              moving: pair.moving.mesh,
              fixed: pair.fixed.mesh,
              coarseMethod,
              objective,
              maxIterations,
              overlap,
              maxDistance,
            });
            if (ctx.signal.aborted || isDisposed()) {
              return undefined;
            }
            state.update({ multistageResult: result, error: null });
            return result;
          },
        );
      },
    }),

    landmarkAlign: defineAsyncCommand({
      id: "transform:landmark-align",
      label: "Landmark Align",
      canExecute: (options) =>
        options.pairs.length >= 3 && mayChange(resolveAlignPair(options.moving, options.fixed)?.moving),
      execute: async (options) => {
        if (options.pairs.length < 3) {
          return undefined;
        }
        const pair = resolveAlignPair(options.moving, options.fixed);
        if (pair === null) {
          return undefined;
        }
        const allowScaling = options.allowScaling ?? state.getSnapshot().allowScaling;

        return host.runner.run(
          {
            id: "transform:landmark-align",
            label: "Landmark Align",
            detail: pair.moving.name,
            changes: [pair.moving.mesh],
            onError,
          },
          async (ctx) => {
            state.update({ error: null });
            const [moving, fixed] = [pair.moving.mesh, pair.fixed.mesh];
            const [movingMatrix, fixedMatrix] = [host.store.scene.matrix4(moving), host.store.scene.matrix4(fixed)];
            const pairs = options.pairs.map(({ source, target }) => ({
              source: worldPoint(movingMatrix, ...source),
              target: worldPoint(fixedMatrix, ...target),
            }));
            const result = await runLandmarkAlign({ store: host.store, moving, fixed, pairs, allowScaling });
            if (ctx.signal.aborted || isDisposed()) {
              return undefined;
            }
            state.update({ landmarkResult: result, error: null });
            return result;
          },
        );
      },
    }),
  };
}
