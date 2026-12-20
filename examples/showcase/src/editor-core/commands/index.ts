// Container wiring headless domain command modules onto `Editor` without
// creating runtime or type import cycles back to `../editor`. Zero `AppState`.
import type { CommandContext } from "./define-command";
import { InspectCommands } from "./inspect";
import { ModelingCommands } from "./modeling";
import { RepairCommands } from "./repair";
import { SceneCommands } from "./scene";
import { TransformCommands } from "./transform";

/** Narrow editor contract consumed by domain command modules (alias of `CommandContext`). */
export type CommandEditorContext = CommandContext;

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
  type AlignToFittedPrimitiveCommandOptions,
  type ApplySurfaceFieldCommandOptions,
  type FieldSummary,
  type FitPrimitiveCommandOptions,
  type InspectCommandHost,
  InspectCommands,
  type SliceContoursCommandOptions,
  type SurfaceFieldAppearancePatch,
} from "./inspect";
export {
  type BatchBooleanCommandOptions,
  BOOLEAN_OPERATIONS,
  type BooleanCommandOptions,
  type ConvexHullCommandOptions,
  createInitialModelingState,
  cutRangeAlong,
  describeExtrudeBase,
  describeExtrudeFaces,
  describeHull,
  type ExtrudeBaseCommandOptions,
  extrudeFacesBlocked,
  type ExtrudeFacesCommandOptions,
  type FaceDirection,
  hullMeshName,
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
  simplifyPercentInput,
  simplifyTargetFor,
  type SubdivideCommandOptions,
  triangleCountInput,
} from "./modeling";
export {
  type AutoRepairCommandOptions,
  type BridgePartialArcsCommandOptions,
  continuityGrade,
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
} from "./repair";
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
} from "./transform";
