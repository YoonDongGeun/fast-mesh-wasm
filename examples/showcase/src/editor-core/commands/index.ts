// Container wiring headless domain command modules onto `Editor` without
// creating runtime or type import cycles back to `../editor`.
import type { MeshHandle } from "fast-mesh-wasm";
import type { CommandRunner } from "fast-mesh-wasm/editor";
import type { SceneStore } from "fast-mesh-wasm/store";
import type { AppState, Item } from "../../app/state/app-state";
import { InspectCommands } from "./inspect-commands";
import { ModelingCommands } from "./modeling-commands";
import { RepairCommands } from "./repair-commands";
import { SceneCommands } from "./scene-commands";
import { TransformCommands } from "./transform-commands";

/** Narrow editor contract consumed by domain command modules. */
export interface CommandEditorContext {
  readonly store: SceneStore;
  readonly state: AppState;
  readonly runner: CommandRunner;
  readonly lifetime: AbortSignal;
  readonly selectedMesh: MeshHandle | null;
  readonly selectedItem: Item | null;
  readonly selectedItems: readonly Item[];
  select(mesh: MeshHandle | null, additive?: boolean): void;
}

/** Typed collection of domain command modules attached as `editor.commands`. */
export interface ShowcaseCommands {
  readonly scene: SceneCommands;
  readonly modeling: ModelingCommands;
  readonly repair: RepairCommands;
  readonly transform: TransformCommands;
  readonly inspect: InspectCommands;
  dispose(): void;
}

/** Constructs all showcase domain command modules bound to `editor`. */
export function createShowcaseCommands(editor: CommandEditorContext): ShowcaseCommands {
  const scene = new SceneCommands(editor);
  const modeling = new ModelingCommands(editor);
  const repair = new RepairCommands(editor);
  const transform = new TransformCommands(editor);
  const inspect = new InspectCommands(editor);
  return {
    scene,
    modeling,
    repair,
    transform,
    inspect,
    dispose() {
      inspect.dispose();
      transform.dispose();
      repair.dispose();
      modeling.dispose();
      scene.dispose();
    },
  };
}

export {
  type BatchBooleanCommandOptions,
  type BooleanCommandOptions,
  type ConvexHullCommandOptions,
  createInitialModelingState,
  type ExtrudeBaseCommandOptions,
  isVoxelOffset,
  type ModelingCommandHost,
  ModelingCommands,
  type ModelingCommandState,
  type ModelingReport,
  offsetBlocked,
  type OffsetCommandOptions,
  pickOtherMesh,
  type PlaneCutCommandOptions,
  type RemeshCommandOptions,
  type ShellCommandOptions,
  type SignedAxis,
  type SimplifyCommandOptions,
  type SimplifyMode,
  simplifyTargetFor,
  type SubdivideCommandOptions,
} from "./modeling-commands";
export {
  type AutoRepairCommandOptions,
  type BridgePartialArcsCommandOptions,
  createInitialRepairState,
  type DelaunayFlipsCommandOptions,
  type DenoiseCommandOptions,
  type FillAllHolesCommandOptions,
  type FillHoleCommandOptions,
  type HealerDeltaLine,
  type RepairCommandHost,
  RepairCommands,
  type RepairCommandState,
  type RepairReportLine,
  type WrapCommandOptions,
  type WrapSizing,
} from "./repair-commands";
export {
  type AlignToFittedPrimitiveCommandOptions,
  type ApplySurfaceFieldCommandOptions,
  createInitialInspectState,
  type FieldSummary,
  type FitPrimitiveCommandOptions,
  type InspectCommandHost,
  InspectCommands,
  type InspectCommandState,
  type SliceContoursCommandOptions,
} from "./inspect-commands";
export { SceneCommands, type SceneCommandHost } from "./scene-commands";
export {
  createInitialTransformState,
  type IcpAlignCommandOptions,
  type LandmarkAlignCommandOptions,
  type MirrorAcrossSymmetryCommandOptions,
  type MultistageAlignCommandOptions,
  type TransformCommandHost,
  TransformCommands,
  type TransformCommandState,
} from "./transform-commands";
