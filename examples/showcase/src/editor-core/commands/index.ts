// Container wiring headless domain command modules onto `Editor` without
// creating runtime or type import cycles back to `../editor`.
import type { AppState } from "../../app/state/app-state";
import type { CommandContext } from "./define-command";
import { InspectCommands } from "./inspect-commands";
import { ModelingCommands } from "./modeling";
import { RepairCommands } from "./repair-commands";
import { SceneCommands } from "./scene";
import { TransformCommands } from "./transform-commands";

/** Narrow editor contract consumed by domain command modules (`state` temporary until Task 5). */
export interface CommandEditorContext extends CommandContext {
  readonly state: AppState;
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
  type AsyncEditorCommand,
  type CommandContext,
  defineAsyncCommand,
  defineSyncCommand,
  type SyncEditorCommand,
} from "./define-command";
export {
  type BatchBooleanCommandOptions,
  type BooleanCommandOptions,
  type ConvexHullCommandOptions,
  createInitialModelingState,
  type ExtrudeBaseCommandOptions,
  extrudeFacesBlocked,
  type ExtrudeFacesCommandOptions,
  type FaceDirection,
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
} from "./modeling";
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
export { SceneCommands, type SceneCommandHost } from "./scene";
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
