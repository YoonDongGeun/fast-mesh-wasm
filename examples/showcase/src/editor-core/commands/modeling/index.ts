// Composes headless modeling commands backed by `EditorDocument`, `ModelingStateStore`,
// and `CommandRunner` (zero `AppState`, zero `#reconcileHandles`, zero `runInOneStep`).
import type {
  CutReport,
  ExtrudeBaseResult,
  ExtrudeFacesResult,
  OffsetReport,
  ShellReport,
  SimplifyReport,
  SubdivideReport,
  SurfaceRemeshReport,
} from "fast-mesh-wasm";
import type { BatchBooleanRunResult, BooleanRunResult, ConvexHullRunResult } from "../../../engine/workbench-ops";
import type { ExternalStore } from "../../state/external-store";
import type { AsyncEditorCommand } from "../define-command";
import { createBooleanCommands } from "./boolean";
import { errorMessage } from "./format";
import { createHullExtrudeCommands } from "./hull-extrude";
import { createOffsetShellCommands } from "./offset-shell";
import { createPlaneCutCommand } from "./plane-cut";
import { createSimplifyRemeshCommands } from "./simplify-remesh";
import {
  type BatchBooleanCommandOptions,
  type BooleanCommandOptions,
  type ConvexHullCommandOptions,
  createInitialModelingState,
  type ExtrudeBaseCommandOptions,
  type ExtrudeFacesCommandOptions,
  isVoxelOffset,
  type ModelingCommandDeps,
  type ModelingCommandHost,
  type ModelingCommandState,
  type ModelingReport,
  ModelingStateStore,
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
  type FaceDirection,
  extrudeFacesBlocked,
} from "./state";

export class ModelingCommands {
  readonly #state: ModelingStateStore;
  readonly #cleanups: (() => void)[] = [];
  #disposed = false;

  readonly state: ExternalStore<ModelingCommandState>;

  readonly boolean: AsyncEditorCommand<[options?: BooleanCommandOptions], BooleanRunResult | undefined>;
  readonly batchBoolean: AsyncEditorCommand<[options?: BatchBooleanCommandOptions], BatchBooleanRunResult | undefined>;
  readonly planeCut: AsyncEditorCommand<[options?: PlaneCutCommandOptions], CutReport | undefined>;
  readonly offset: AsyncEditorCommand<[options?: OffsetCommandOptions], OffsetReport | undefined>;
  readonly shell: AsyncEditorCommand<[options?: ShellCommandOptions], ShellReport | undefined>;
  readonly simplify: AsyncEditorCommand<[options?: SimplifyCommandOptions], SimplifyReport | undefined>;
  readonly subdivide: AsyncEditorCommand<[options?: SubdivideCommandOptions], SubdivideReport | undefined>;
  readonly remesh: AsyncEditorCommand<[options?: RemeshCommandOptions], SurfaceRemeshReport | undefined>;
  readonly convexHull: AsyncEditorCommand<[options?: ConvexHullCommandOptions], ConvexHullRunResult | undefined>;
  readonly extrudeBase: AsyncEditorCommand<[options?: ExtrudeBaseCommandOptions], ExtrudeBaseResult | undefined>;
  readonly extrudeFaces: AsyncEditorCommand<[options?: ExtrudeFacesCommandOptions], ExtrudeFacesResult | undefined>;

  constructor(host: ModelingCommandHost) {
    this.#state = new ModelingStateStore(createInitialModelingState());
    this.state = this.#state;

    if (!host.lifetime.aborted) {
      const onAbort = () => this.dispose();
      host.lifetime.addEventListener("abort", onAbort, { once: true });
      this.#cleanups.push(() => host.lifetime.removeEventListener("abort", onAbort));
    }

    const deps: ModelingCommandDeps = {
      host,
      state: this.#state,
      isDisposed: () => this.#disposed,
      runStep: (id, label, detail, fn) =>
        host.runner.run(
          {
            id,
            label,
            detail,
            onError: (err) => {
              if (!this.#disposed) {
                this.#state.update({ report: { label, text: errorMessage(err), error: true } });
              }
            },
          },
          async (ctx) => {
            this.#state.update({ report: null });
            const result = await fn();
            if (!ctx.signal.aborted && !this.#disposed) {
              this.#state.update({ report: { label, text: result.text } });
            }
            return result.value;
          },
        ),
    };

    const booleans = createBooleanCommands(deps);
    const offsetShell = createOffsetShellCommands(deps);
    const simplifyRemesh = createSimplifyRemeshCommands(deps);
    const hullExtrude = createHullExtrudeCommands(deps);

    this.boolean = booleans.boolean;
    this.batchBoolean = booleans.batchBoolean;
    this.planeCut = createPlaneCutCommand(deps);
    this.offset = offsetShell.offset;
    this.shell = offsetShell.shell;
    this.simplify = simplifyRemesh.simplify;
    this.subdivide = simplifyRemesh.subdivide;
    this.remesh = simplifyRemesh.remesh;
    this.convexHull = hullExtrude.convexHull;
    this.extrudeBase = hullExtrude.extrudeBase;
    this.extrudeFaces = hullExtrude.extrudeFaces;
  }

  patch(update: Partial<ModelingCommandState>): void {
    if (this.#disposed) {
      return;
    }
    this.#state.update(update);
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    for (const cleanup of this.#cleanups.splice(0, this.#cleanups.length).reverse()) {
      cleanup();
    }
  }
}

export {
  BOOLEAN_OPERATIONS,
  cutRangeAlong,
  describeExtrudeBase,
  describeExtrudeFaces,
  describeHull,
  hullMeshName,
  simplifyPercentInput,
  triangleCountInput,
} from "./format";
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
};
