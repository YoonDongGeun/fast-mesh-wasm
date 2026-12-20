// Composes headless inspect & metrology commands directly over `EditorDocument`
// (zero `AppState`, zero duplicate `ExternalStore`, zero `#reconcileHandles`).
import type { ContourSlice, FittedPrimitiveReport, MeasureResult, MeshHandle, Placement } from "fast-mesh-wasm";
import type { AppliedSurfaceField } from "../../../engine/workbench-ops";
import type { FieldSummary, Item } from "../../document/editor-document";
import type { AsyncEditorCommand, CommandContext, SyncEditorCommand } from "../define-command";
import { createContoursMeasureCommands, type SliceContoursCommandOptions } from "./contours-measure";
import {
  type AlignToFittedPrimitiveCommandOptions,
  createPrimitiveFitCommands,
  type FitPrimitiveCommandOptions,
} from "./primitive-fit";
import {
  type ApplySurfaceFieldCommandOptions,
  createSurfaceFieldCommands,
  type SurfaceFieldAppearancePatch,
} from "./surface-field";

/** Narrow structural host satisfied by `Editor` (zero `AppState`). */
export type InspectCommandHost = Pick<
  CommandContext,
  "store" | "document" | "runner" | "lifetime" | "selectedItem"
>;

export class InspectCommands {
  readonly #surfaceField: ReturnType<typeof createSurfaceFieldCommands>;
  readonly #primitiveFit: ReturnType<typeof createPrimitiveFitCommands>;
  readonly #contoursMeasure: ReturnType<typeof createContoursMeasureCommands>;
  readonly #cleanups: (() => void)[] = [];
  #disposed = false;

  readonly applySurfaceField: AsyncEditorCommand<
    [options?: ApplySurfaceFieldCommandOptions],
    AppliedSurfaceField | undefined
  >;
  readonly clearSurfaceField: SyncEditorCommand<[], void>;
  readonly fitPrimitive: AsyncEditorCommand<[options?: FitPrimitiveCommandOptions], FittedPrimitiveReport | undefined>;
  readonly alignToFittedPrimitive: AsyncEditorCommand<
    [options?: AlignToFittedPrimitiveCommandOptions],
    Placement | undefined
  >;
  readonly sliceContours: AsyncEditorCommand<[options?: SliceContoursCommandOptions], ContourSlice[] | undefined>;
  readonly measureSelected: AsyncEditorCommand<[mesh?: MeshHandle], MeasureResult | undefined>;

  constructor(host: InspectCommandHost) {
    if (!host.lifetime.aborted) {
      const onAbort = () => this.dispose();
      host.lifetime.addEventListener("abort", onAbort, { once: true });
      this.#cleanups.push(() => host.lifetime.removeEventListener("abort", onAbort));
    }

    const resolveLiveItem = (mesh: MeshHandle | null | undefined): Item | null => {
      if (mesh === null || mesh === undefined || !host.store.getSnapshot().meshes.has(mesh)) {
        return null;
      }
      return host.document.getSnapshot().items.find((item) => item.mesh === mesh) ?? null;
    };
    const resolveLiveTarget = (mesh?: MeshHandle): Item | null =>
      mesh !== undefined ? resolveLiveItem(mesh) : resolveLiveItem(host.selectedItem?.mesh);

    const deps = {
      host,
      isDisposed: () => this.#disposed,
      resolveLiveItem,
      resolveLiveTarget,
      resolveMutableTarget: (mesh?: MeshHandle): Item | null => {
        if (host.runner.busy) {
          return null;
        }
        const target = resolveLiveTarget(mesh);
        return target === null || target.locked ? null : target;
      },
    };

    this.#surfaceField = createSurfaceFieldCommands(deps);
    this.#primitiveFit = createPrimitiveFitCommands(deps);
    this.#contoursMeasure = createContoursMeasureCommands(deps);

    this.applySurfaceField = this.#surfaceField.applySurfaceField;
    this.clearSurfaceField = this.#surfaceField.clearSurfaceField;
    this.fitPrimitive = this.#primitiveFit.fitPrimitive;
    this.alignToFittedPrimitive = this.#primitiveFit.alignToFittedPrimitive;
    this.sliceContours = this.#contoursMeasure.sliceContours;
    this.measureSelected = this.#contoursMeasure.measureSelected;
  }

  updateSurfaceFieldAppearance(patch: SurfaceFieldAppearancePatch): void {
    this.#surfaceField.updateSurfaceFieldAppearance(patch);
  }

  clearFittedPrimitive(): void {
    this.#primitiveFit.clearFittedPrimitive();
  }

  clearContours(): void {
    this.#contoursMeasure.clearContours();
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
  COLORMAPS,
  type ContourExport,
  type ContourPlaneAxis,
  contourSliceTotals,
  DATUM_AXIS_OPTIONS,
  type DatumAxisKey,
  exportContourSlicesDxf,
  formatVec3Unitless,
  normalizeNormalVec,
  PRIMITIVE_KINDS,
  sliceCurves,
  summarizePrimitiveGeometry,
  SURFACE_FIELD_MODES,
  type SurfaceFieldSummary,
} from "./format";
export {
  type AlignToFittedPrimitiveCommandOptions,
  type ApplySurfaceFieldCommandOptions,
  type FieldSummary,
  type FitPrimitiveCommandOptions,
  type SliceContoursCommandOptions,
  type SurfaceFieldAppearancePatch,
};
