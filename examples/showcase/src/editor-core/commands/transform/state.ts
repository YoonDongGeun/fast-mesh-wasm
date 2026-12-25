// Parameter state, option contracts, defaults, and shared helpers for `TransformCommands`.
// `symmetry` and `alignPair` live strictly on `EditorDocument`.
import type {
  CoarseAlignMethod,
  IcpObjective,
  LandmarkAlignment,
  LandmarkPair,
  MeshHandle,
  RegisterResult,
} from "fast-mesh-wasm";
import { ExternalStore } from "fast-mesh-wasm/editor";
import type { MultistageAlignResult } from "../../../engine/workbench-ops";
import type { SymmetryPlaneShown } from "../../../shared/domain/align-types";
import type { SignedAxis, UpAxis } from "../../../shared/domain/placement-math";
import type { Item } from "../../document/editor-document";
import type { CommandContext } from "../define-command";

/** Narrow structural host satisfied by `Editor`. */
export type TransformCommandHost = Pick<
  CommandContext,
  "store" | "document" | "runner" | "lifetime" | "selectedItem"
>;

/** Non-document snapshot exposed by `TransformCommands.state` (`ExternalStore`). */
export interface TransformCommandState {
  readonly maxIterations: number;
  readonly overlap: number;
  readonly maxDistance: number;
  readonly allowScaling: boolean;
  readonly coarseMethod: CoarseAlignMethod;
  readonly objective: IcpObjective;
  readonly upAxis: UpAxis;
  readonly alignTargetAxis: SignedAxis;
  readonly icpResult: RegisterResult | null;
  readonly multistageResult: MultistageAlignResult | null;
  readonly landmarkResult: LandmarkAlignment | null;
  readonly error: string | null;
}

export interface IcpAlignCommandOptions {
  readonly moving?: MeshHandle;
  readonly fixed?: MeshHandle;
  readonly maxIterations?: number;
  readonly overlap?: number;
  readonly maxDistance?: number;
}

export interface MultistageAlignCommandOptions {
  readonly moving?: MeshHandle;
  readonly fixed?: MeshHandle;
  readonly coarseMethod?: CoarseAlignMethod;
  readonly objective?: IcpObjective;
  readonly maxIterations?: number;
  readonly overlap?: number;
  readonly maxDistance?: number;
}

export interface LandmarkAlignCommandOptions {
  /** Each point in the coordinates of its own mesh (`source` of the moving one, `target` of the fixed one). */
  readonly pairs: readonly LandmarkPair[];
  readonly moving?: MeshHandle;
  readonly fixed?: MeshHandle;
  readonly allowScaling?: boolean;
}

export interface MirrorAcrossSymmetryCommandOptions {
  readonly mesh?: MeshHandle;
  readonly plane?: SymmetryPlaneShown;
}

/** Initial state snapshot matching showcase transform/align defaults. */
export function createInitialTransformState(): TransformCommandState {
  return {
    maxIterations: 50,
    overlap: 1,
    maxDistance: 0,
    allowScaling: false,
    coarseMethod: "orientedBoundingBox",
    objective: "pointToPlane",
    upAxis: "z",
    alignTargetAxis: "+z",
    icpResult: null,
    multistageResult: null,
    landmarkResult: null,
    error: null,
  };
}

export class TransformStateStore extends ExternalStore<TransformCommandState> {
  update(patch: Partial<TransformCommandState>): void {
    this.patch(patch);
  }
}

/** Internal shared context passed to each transform command submodule. */
export interface TransformCommandDeps {
  readonly host: TransformCommandHost;
  readonly state: TransformStateStore;
  isDisposed(): boolean;
  liveItems(): Item[];
  resolveLiveItem(mesh: MeshHandle | null | undefined): Item | null;
  resolveLiveTarget(mesh?: MeshHandle): Item | null;
  /** The mesh a command is to change: {@link resolveLiveTarget}, but none while another command runs. */
  resolveTarget(mesh?: MeshHandle): Item | null;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
