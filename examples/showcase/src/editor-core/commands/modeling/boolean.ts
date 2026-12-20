// Pairwise and N-way boolean CSG modeling commands reading `document.boolPair`.
import type { BooleanMethod, BooleanOp } from "fast-mesh-wasm";
import { batchBlocked, batchInputs, describeBatchBoolean } from "../../../engine/ops/batch-boolean-plan";
import {
  type BatchBooleanRunResult,
  type BooleanOperation,
  type BooleanRunResult,
  runBatchBoolean,
  runBooleanCsg,
} from "../../../engine/workbench-ops";
import type { Item } from "../../document/editor-document";
import { type AsyncEditorCommand, defineAsyncCommand } from "../define-command";
import { liveItems, resolveLiveItem, resolveLiveItems } from "./format";
import {
  type BatchBooleanCommandOptions,
  type BooleanCommandOptions,
  type ModelingCommandDeps,
  pickOtherMesh,
} from "./state";

export interface ModelingBooleanCommands {
  readonly boolean: AsyncEditorCommand<[options?: BooleanCommandOptions], BooleanRunResult | undefined>;
  readonly batchBoolean: AsyncEditorCommand<[options?: BatchBooleanCommandOptions], BatchBooleanRunResult | undefined>;
}

export function createBooleanCommands(deps: ModelingCommandDeps): ModelingBooleanCommands {
  const { host, state, runStep } = deps;

  const resolveBooleanArgs = (
    options?: BooleanCommandOptions,
  ): { target: Item; source: Item; op: BooleanOperation; keepOriginals: boolean } | null => {
    if (host.runner.busy) {
      return null;
    }
    const snap = state.getSnapshot();
    const { boolPair } = host.document.getSnapshot();
    const items = liveItems(host);
    const targetHandle = options?.target ?? boolPair.target ?? host.selectedItem?.mesh ?? null;
    const target = resolveLiveItem(host, targetHandle);
    if (target === null) {
      return null;
    }
    const sourceHandle =
      options?.source !== undefined ? options.source : pickOtherMesh(items, target.mesh, boolPair.source);
    const source = resolveLiveItem(host, sourceHandle);
    const keepOriginals = options?.keepOriginals ?? snap.keepOriginals;
    if (source === null || source.mesh === target.mesh || (!keepOriginals && (target.locked || source.locked))) {
      return null;
    }
    return { target, source, op: options?.op ?? snap.boolOp, keepOriginals };
  };

  const resolveBatchBooleanArgs = (
    options?: BatchBooleanCommandOptions,
  ): { inputs: Item[]; op: BooleanOp; keepInputs: boolean; method: BooleanMethod } | null => {
    if (host.runner.busy) {
      return null;
    }
    const snap = state.getSnapshot();
    const items = liveItems(host);
    const inputs =
      options?.inputs !== undefined
        ? resolveLiveItems(host, options.inputs)
        : batchInputs(host.document.getSnapshot().multi, host.selectedMesh, items);
    const keepInputs = options?.keepInputs ?? snap.batchKeepInputs;
    if (batchBlocked(inputs.length) !== null || (!keepInputs && inputs.some((i) => i.locked))) {
      return null;
    }
    return {
      inputs,
      op: options?.op ?? snap.batchOp,
      keepInputs,
      method: options?.method ?? snap.batchMethod,
    };
  };

  return {
    boolean: defineAsyncCommand({
      id: "modeling:boolean",
      label: "Boolean",
      canExecute: (options) => resolveBooleanArgs(options) !== null,
      execute: async (options) => {
        const resolved = resolveBooleanArgs(options);
        if (resolved === null) {
          return undefined;
        }
        return runStep(
          "modeling:boolean",
          "Boolean",
          `${resolved.target.name} ${resolved.op} ${resolved.source.name}`,
          async () => {
            const res = await runBooleanCsg({
              store: host.store,
              app: host.document,
              target: resolved.target,
              source: resolved.source,
              op: resolved.op,
              keepOriginals: resolved.keepOriginals,
            });
            return { value: res, text: `${res.name}: ${res.triangles.toLocaleString()} triangles` };
          },
        );
      },
    }),

    batchBoolean: defineAsyncCommand({
      id: "modeling:batch-boolean",
      label: "Multi-mesh boolean",
      canExecute: (options) => resolveBatchBooleanArgs(options) !== null,
      execute: async (options) => {
        const resolved = resolveBatchBooleanArgs(options);
        if (resolved === null) {
          return undefined;
        }
        return runStep("modeling:batch-boolean", "Multi-mesh boolean", `${resolved.inputs.length} meshes`, async () => {
          const res = await runBatchBoolean({
            store: host.store,
            app: host.document,
            inputs: resolved.inputs,
            op: resolved.op,
            keepInputs: resolved.keepInputs,
            method: resolved.method,
          });
          return {
            value: res,
            text: describeBatchBoolean({
              op: resolved.op,
              inputs: resolved.inputs.length,
              name: res.name,
              triangles: res.triangles,
              keptInputs: resolved.keepInputs,
            }),
          };
        });
      },
    }),
  };
}
