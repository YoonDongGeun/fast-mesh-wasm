// Polylines (#268): simplifies, resamples and offsets the selected ones, or the
// only one there is, makes tubes and solids of them, and saves them as a drawing.
// The lengths go by the size of what is selected, until they are typed.
import type { Editor } from "../../../editor-core/editor";
import { EditorTool, type ToolCommandResult } from "../../../editor-core/editor-tool";
import { niceSize } from "../../../engine/ops/create-mesh";
import { downloadReportText, reportFileName } from "../../../io/report";
import { plural } from "../../../shared/domain/repair-metrics";
import { formatLength } from "../../../shared/ux/units";
import type { ExtrudeSide } from "../ux/extrude-curves";
import type { OffsetCorners } from "../ux/offset";
import { curveLength, curvesExtent, type Polyline } from "../ux/polyline";
import {
  describeEdit,
  extrudePolylines,
  offsetPolylines,
  resamplePolylines,
  simplifyPolylines,
  tubePolylines,
} from "../ux/polyline-actions";
import { type ExportPlane, polylinesFile } from "../ux/polyline-export";
import { activePolylines } from "../ux/polyline-list";

/** What the tool takes in millimetres. */
export interface PolylineLengths {
  /** How far a simplified curve may be from a point that it drops. */
  readonly tolerance: number;
  /** Between two points of a resampled curve. */
  readonly spacing: number;
  /** Resampling smooths away what is shorter; 0 keeps every point on the curve. */
  readonly smoothing: number;
  readonly offset: number;
  /** Of a tube. */
  readonly radius: number;
  /** Of an extrusion. */
  readonly depth: number;
}

export interface PolylineSettings {
  /** The lengths that were typed; the others go by the size of what is selected. */
  readonly typed: Partial<PolylineLengths>;
  readonly corners: OffsetCorners;
  /** Of a tube, around it. */
  readonly sides: number;
  readonly side: ExtrudeSide;
  /** The plane of a drawing. */
  readonly plane: ExportPlane;
}

export type DrawingFormat = "svg" | "dxf";

const DRAWING_TYPES: Record<DrawingFormat, string> = { svg: "image/svg+xml", dxf: "application/dxf" };

/** What is worked on, and by which lengths. */
interface Work {
  readonly curves: readonly Polyline[];
  readonly lengths: PolylineLengths;
}

/** The lengths for curves in a box with the diagonal `extent`, each about `length` long, in round numbers. */
export function defaultLengths(extent: number, length: number): PolylineLengths {
  return {
    tolerance: niceSize(extent / 1000),
    spacing: niceSize(length / 100),
    smoothing: 0,
    offset: niceSize(extent / 50),
    radius: niceSize(extent / 100),
    depth: niceSize(extent / 10),
  };
}

export class PolylinesTool extends EditorTool<PolylineSettings> {
  readonly id = "polylines";
  override readonly commands = {
    simplify: this.#command("Simplify Polylines", async ({ curves, lengths }) => {
      const { document, store } = this.editor;
      return { text: describeEdit(simplifyPolylines(document, store, curves, lengths.tolerance)) };
    }),
    /** Smooths them as well, when asked to. */
    resample: this.#command("Resample Polylines", async ({ curves, lengths }) => {
      const { document, store } = this.editor;
      return { text: describeEdit(resamplePolylines(document, store, curves, lengths)) };
    }),
    offset: this.#command("Offset Polylines", async ({ curves, lengths }, { corners }) => {
      const { document, store, view } = this.editor;
      const { units } = view.getSnapshot();
      const made = offsetPolylines(document, store, curves, lengths.offset, corners, units);
      return { value: made, text: `${plural(made.length, "polyline")} at ${formatLength(lengths.offset, units)}` };
    }),
    /** Adds a closed mesh around each. */
    tube: this.#command("Tube", async ({ curves, lengths }, { sides }) => {
      const { document, store } = this.editor;
      const { items, triangles, folds } = await tubePolylines(document, store, curves, lengths.radius, sides);
      const overlaps =
        folds === 0 ? "" : `, overlapping where a curve bends tighter than the radius (${plural(folds, "place")})`;
      return { value: items, text: `${plural(items.length, "tube")}, ${plural(triangles, "triangle")}${overlaps}` };
    }),
    /** Adds a solid for each plane that the closed ones lie in. */
    extrude: this.#command("Extrude", async ({ curves, lengths }, { side }) => {
      const { document, store, view } = this.editor;
      const { units } = view.getSnapshot();
      const { items, triangles } = await extrudePolylines(document, store, curves, lengths.depth, side, units);
      return { value: items, text: `${plural(items.length, "solid")}, ${plural(triangles, "triangle")}` };
    }),
    /** Saves the active ones, or with none active all that show. */
    exportAs: this.command({
      label: "Export Polylines",
      on: (_settings, format: DrawingFormat) => {
        const { polylines } = this.editor.document.getSnapshot();
        const curves = this.active.length > 0 ? this.active : polylines.filter((p) => p.visible);
        return curves.length === 0 ? null : { curves, format };
      },
      undoable: false,
      run: async ({ curves, format }, { plane }) => {
        const { text, flattened } = polylinesFile(curves, format, plane);
        const name = reportFileName(curves.length === 1 ? curves[0].name : "polylines", format);
        downloadReportText(text, name, DRAWING_TYPES[format]);
        const { units } = this.editor.view.getSnapshot();
        const flat =
          flattened === 0 ? "" : `, flattened: they span ${formatLength(flattened, units)} across the plane`;
        return { text: `${plural(curves.length, "polyline")} to ${name} (mm)${flat}` };
      },
    }),
  };

  /** What is active, for the polylines and the selection it was looked up in: the panel asks often. */
  #known: {
    readonly polylines: readonly Polyline[];
    readonly polylineSelection: readonly number[];
    readonly active: readonly Polyline[];
    readonly lengths: PolylineLengths;
  } | null = null;

  constructor(editor: Editor) {
    super(editor, { typed: {}, corners: "round", sides: 16, side: "one", plane: "fit" });
  }

  /** What the tool works on: the selected polylines, else the only one. */
  get active(): readonly Polyline[] {
    return this.#look().active;
  }

  /** The lengths it works by. */
  get lengths(): PolylineLengths {
    return { ...this.#look().lengths, ...this.getSnapshot().typed };
  }

  set(change: Partial<Omit<PolylineSettings, "typed">>): void {
    this.patch(change);
  }

  setLength(length: keyof PolylineLengths, mm: number): void {
    this.patch({ typed: { ...this.getSnapshot().typed, [length]: mm } });
  }

  /** A command on what is active: a step in the undo history, though no mesh is changed by it. */
  #command<TResult>(
    label: string,
    run: (work: Work, settings: PolylineSettings) => Promise<ToolCommandResult<PolylineSettings, TResult>>,
  ) {
    return this.command({
      label,
      on: (): Work | null => (this.active.length === 0 ? null : { curves: this.active, lengths: this.lengths }),
      detail: ({ curves }) => (curves.length === 1 ? curves[0].name : plural(curves.length, "polyline")),
      changes: () => [],
      run: async ({ curves, lengths }, settings, ctx) => {
        // As they are now: what was asked for before this may have changed them, or taken them away.
        const wanted = new Set(curves.map((p) => p.id));
        const now = this.editor.document.getSnapshot().polylines.filter((p) => wanted.has(p.id));
        if (now.length === 0) {
          ctx.markNoOp();
          return;
        }
        return run({ curves: now, lengths }, settings);
      },
    });
  }

  #look() {
    const { polylines, polylineSelection } = this.editor.document.getSnapshot();
    if (this.#known?.polylines !== polylines || this.#known.polylineSelection !== polylineSelection) {
      const active = activePolylines({ polylines, polylineSelection });
      const length = active.reduce((sum, p) => sum + curveLength(p), 0) / Math.max(1, active.length);
      this.#known = { polylines, polylineSelection, active, lengths: defaultLengths(curvesExtent(active), length) };
    }
    return this.#known;
  }
}
