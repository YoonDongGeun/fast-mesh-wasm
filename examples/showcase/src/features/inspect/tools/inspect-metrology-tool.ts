// Metrology: distances along the surface of the selected mesh and paths over it,
// each clicked by a sub-tool; the shape that a mesh has (#234); slices through
// it. What was clicked is about the mesh as it was then: it goes when the mesh
// changes, and with the selection. The shape and the slices are the document's.
import type { GeodesicMethod, MeshHandle, PrimitiveKindInput, Vec3 } from "fast-mesh-wasm";
import type { Editor } from "../../../editor-core/editor";
import { EditorTool, watch } from "../../../editor-core/editor-tool";
import { askInPlace } from "../../../engine/ops/ask-in-place";
import { fitAt } from "../../../shared/domain/primitive-fit";
import { AXIS_NORMAL } from "../../../shared/domain/section-math";
import { worldCenter } from "../../../shared/ux/mesh-center";
import { describeKept, keepCurves } from "../../polylines/ux/polyline-actions";
import { type ContourPlaneAxis, contourSliceTotals, normalizeNormalVec, sliceCurves } from "../ux/contours";
import { DATUM_AXIS_OPTIONS, type DatumAxisKey } from "../ux/primitive-fit";
import { surfaceChanged } from "../ux/surface-paths";
import { DistanceMapTool } from "./distance-map-tool";
import { SurfacePathTool } from "./surface-path-tool";

export interface ContourSettings {
  /** Which way the planes face. */
  readonly axis: ContourPlaneAxis;
  /** The way that "custom" is. */
  readonly normal: Vec3;
  /** How far (mm) the first plane is from the middle of the mesh. */
  readonly offset: number;
  readonly count: number;
  /** How far (mm) it is from one plane to the next. */
  readonly step: number;
}

export interface MetrologySettings {
  /** How the engine finds distances and ways along a surface. */
  readonly method: GeodesicMethod;
  /** The kind of shape that is fitted to a mesh. */
  readonly kind: PrimitiveKindInput;
  /** Where the axis of that shape is to go. */
  readonly datumAxis: DatumAxisKey;
  readonly contours: ContourSettings;
}

export class InspectMetrologyTool extends EditorTool<MetrologySettings> {
  readonly id = "inspectMetrology";
  readonly sources = new DistanceMapTool(this);
  readonly path = new SurfacePathTool(this);
  override readonly subTools = [this.sources, this.path];
  override readonly commands = {
    /** Finds the shape of the mesh. It then goes where the mesh goes. */
    fitPrimitive: this.command({
      label: "Fit Primitive",
      undoable: false,
      run: async ({ mesh }, { kind }, { signal }) => {
        const { document, store } = this.editor;
        const fit = () => this.scene.inspect.fitPrimitive(mesh, { kind });
        const { answer: report, matrix } = await askInPlace(store, mesh, fit);
        if (signal.aborted || document.itemOf(mesh) === undefined) {
          return;
        }
        document.setMetrology({ fittedPrimitive: { mesh, report, matrix }, showPrimitiveOverlay: true });
        return { value: report };
      },
    }),
    /** Moves the mesh so that its shape is at the origin, and lies along the axis. */
    alignToFit: this.command({
      label: "Align to Fitted Primitive",
      on: () => (this.workItem?.mesh === this.#fit?.mesh ? this.workItem : null),
      run: async ({ mesh }, { datumAxis }, { markNoOp, signal }) => {
        const fit = this.#fit;
        if (fit?.mesh !== mesh) {
          markNoOp();
          return;
        }
        const { primitive } = fitAt(fit, this.scene.matrix4(mesh)).report;
        const { label, vec } = DATUM_AXIS_OPTIONS.find(({ id }) => id === datumAxis)!;
        const placement = await this.scene.inspect.alignToFittedPrimitive(mesh, primitive, vec, [0, 0, 0]);
        if (!signal.aborted) {
          this.editor.store.commitFrame();
        }
        const { kind } = primitive;
        const way = kind === "sphere" ? "" : `, ${kind === "plane" ? "facing" : "along"} ${label}`;
        return { value: placement, text: `The ${kind} is at the origin${way}` };
      },
    }),
    /** Finds where planes cut the mesh. */
    sliceContours: this.command({
      label: "Slice Contours",
      undoable: false,
      run: async ({ mesh }, { contours }, { signal }) => {
        const { document } = this.editor;
        const { inspect } = this.scene;
        const { axis, offset, count, step } = contours;
        const normal = axis === "custom" ? normalizeNormalVec(contours.normal) : AXIS_NORMAL[axis];
        const [x, y, z] = worldCenter(this.scene, mesh);
        const origin: Vec3 = [x + normal[0] * offset, y + normal[1] * offset, z + normal[2] * offset];
        const slices =
          count > 1
            ? await inspect.sliceContourStack(mesh, origin, normal, step, count)
            : [await inspect.sliceContours(mesh, origin, normal)];
        if (signal.aborted || document.itemOf(mesh) === undefined) {
          return;
        }
        document.setMetrology({ contourSlices: { mesh, slices }, showContoursOverlay: true });
        return { value: slices };
      },
    }),
    /** Lists the loops of the slices as polylines. */
    keepContours: this.command({
      label: "Keep Contours",
      on: () => {
        const { document } = this.editor;
        const { contourSlices: found } = document.getSnapshot().metrology;
        const item = found === null ? undefined : document.itemOf(found.mesh);
        const hasLoops = contourSliceTotals(found?.slices ?? null).loops > 0;
        return found === null || item === undefined || !hasLoops ? null : { item, slices: found.slices };
      },
      detail: ({ item }) => `${item.name} contour`,
      changes: () => [],
      run: async ({ item, slices }) => {
        const { document, store } = this.editor;
        return { text: describeKept(keepCurves(document, store, sliceCurves(slices), `${item.name} contour`)) };
      },
    }),
  };
  #watching = false;
  /** The mesh changes because it is cut along the path. */
  #cutting = false;

  constructor(editor: Editor) {
    super(editor, {
      method: "dijkstra",
      kind: "auto",
      datumAxis: "posZ",
      contours: { axis: "z", normal: [0, 0, 1], offset: 0, count: 1, step: 1 },
    });
  }

  override initialSubTool(last: string | null): string | null {
    return this.editor.selectedMesh === null ? null : last;
  }

  override onOpen(signal: AbortSignal): void {
    super.onOpen(signal);
    const { editor } = this;
    if (!this.#watching) {
      this.#watching = true;
      editor.onDispose(
        this.scene.onChanges((changes) => {
          for (const clicks of this.subTools) {
            const { mesh } = clicks.getSnapshot();
            if (mesh !== null && !this.#cutting && surfaceChanged(changes, mesh)) {
              clicks.clear();
            }
          }
        }),
      );
    }
    this.#keepFor(editor.selectedMesh);
    watch(signal, [editor.store], () => this.#keepFor(editor.selectedMesh));
  }

  override onClose(): void {
    this.sources.cancel();
    this.path.cancelTracing();
    // What the engine keeps of a mesh to answer the next question faster.
    void (async () => this.scene.inspect?.releaseGeodesics?.())().catch(() => undefined);
  }

  setMethod(method: GeodesicMethod): void {
    if (method !== this.getSnapshot().method) {
      this.patch({ method });
      this.sources.show();
    }
  }

  set(change: Partial<Pick<MetrologySettings, "kind" | "datumAxis">>): void {
    this.patch(change);
  }

  /** What is typed that is no number is left out. */
  setContours(change: Partial<ContourSettings>): void {
    const { contours: before } = this.getSnapshot();
    const { axis, normal, offset, count, step } = { ...before, ...change };
    this.patch({
      contours: {
        axis,
        normal: normal.every(Number.isFinite) ? normal : before.normal,
        offset: Number.isFinite(offset) ? offset : before.offset,
        count: Number.isFinite(count) ? Math.min(100, Math.max(1, Math.round(count))) : before.count,
        step: Number.isFinite(step) ? Math.max(0.001, step) : before.step,
      },
    });
  }

  clearFit(): void {
    this.clearReport();
    this.editor.document.setMetrology({ fittedPrimitive: null });
  }

  clearContours(): void {
    this.clearReport();
    this.editor.document.setMetrology({ contourSlices: null });
  }

  /**
   * To be called as a cut along what was clicked begins, in its transaction. The
   * cut uses up all that was clicked; if it fails, the mesh is as it was, and so
   * is what was clicked.
   */
  beginCut(): void {
    const { store, transactions } = this.editor;
    store.commitFrame(); // What was done to the mesh before is not the cut's.
    this.#cutting = true;
    transactions.current!.onEnd((outcome) => {
      if (outcome === "cancelled") {
        void this.#afterCancel();
        return;
      }
      for (const clicks of this.subTools) {
        clicks.clear();
      }
      this.#cutting = false;
    });
  }

  /** What takes a failed cut back is still the cut's. */
  async #afterCancel(): Promise<void> {
    const { runner, store } = this.editor;
    await store.settleStep();
    if (!runner.disposed) {
      store.commitFrame();
    }
    this.#cutting = false;
  }

  /** The shape that was fitted, where its mesh was then. */
  get #fit() {
    return this.editor.document.getSnapshot().metrology.fittedPrimitive;
  }

  #keepFor(selected: MeshHandle | null): void {
    for (const clicks of this.subTools) {
      const { mesh } = clicks.getSnapshot();
      if (mesh !== null && mesh !== selected) {
        clicks.clear();
      }
    }
  }
}
