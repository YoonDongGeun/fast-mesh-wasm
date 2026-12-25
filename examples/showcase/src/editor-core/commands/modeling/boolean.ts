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
import { mayChange } from "../../lock-guard";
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
    if (source === null || source.mesh === target.mesh) {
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
    if (batchBlocked(inputs.length) !== null) {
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
      canExecute: (options) => {
        const resolved = resolveBooleanArgs(options);
        return resolved !== null && (resolved.keepOriginals || mayChange(resolved.target, resolved.source));
      },
      execute: async (options) => {
        const resolved = resolveBooleanArgs(options);
        if (resolved === null) {
          return undefined;
        }
        const { target, source, op, keepOriginals } = resolved;
        const step = {
          id: "modeling:boolean",
          label: "Boolean",
          detail: `${target.name} ${op} ${source.name}`,
          changes: keepOriginals ? [] : [target.mesh, source.mesh],
        };
        return runStep(step, async () => {
          const res = await runBooleanCsg({ store: host.store, app: host.document, target, source, op, keepOriginals });
          return { value: res, text: `${res.name}: ${res.triangles.toLocaleString()} triangles` };
        });
      },
    }),

    batchBoolean: defineAsyncCommand({
      id: "modeling:batch-boolean",
      label: "Multi-mesh boolean",
      canExecute: (options) => {
        const resolved = resolveBatchBooleanArgs(options);
        return resolved !== null && (resolved.keepInputs || mayChange(...resolved.inputs));
      },
      execute: async (options) => {
        const resolved = resolveBatchBooleanArgs(options);
        if (resolved === null) {
          return undefined;
        }
        const { inputs, op, keepInputs, method } = resolved;
        const step = {
          id: "modeling:batch-boolean",
          label: "Multi-mesh boolean",
          detail: `${inputs.length} meshes`,
          changes: keepInputs ? [] : inputs.map((i) => i.mesh),
        };
        return runStep(step, async () => {
          const res = await runBatchBoolean({ store: host.store, app: host.document, inputs, op, keepInputs, method });
          return {
            value: res,
            text: describeBatchBoolean({
              op,
              inputs: inputs.length,
              name: res.name,
              triangles: res.triangles,
              keptInputs: keepInputs,
            }),
          };
        });
      },
    }),
  };
}
