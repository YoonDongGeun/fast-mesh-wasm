// The polyline rows' behaviour (#268): what a click on a name selects, and
// which polylines the tool works on (the command palette asks too).
import type { EditorDocument } from "../../../editor-core/document/editor-document";
import type { EditorDocumentSnapshot } from "../../../editor-core/document/types";
import type { Polyline } from "./polyline";

export type PolylineSelectHost = Pick<EditorDocument, "selectPolylines"> & {
  getSnapshot(): { readonly polylineSelection: readonly number[] };
};

/** The selection after a click on `id`: it alone (or none, when it was alone); with shift, it added or taken out. */
export function clickedSelection(selection: readonly number[], id: number, shift: boolean): readonly number[] {
  if (shift) {
    return selection.includes(id) ? selection.filter((s) => s !== id) : [...selection, id];
  }
  return selection.length === 1 && selection[0] === id ? [] : [id];
}

/** A click on a polyline's name. */
export function clickPolyline(app: PolylineSelectHost, id: number, shift: boolean): void {
  app.selectPolylines(clickedSelection(app.getSnapshot().polylineSelection, id, shift));
}

/** A colour as CSS, and as a colour input's value. */
export function cssColor(color: number): string {
  return `#${color.toString(16).padStart(6, "0")}`;
}

/** A colour input's value as a colour, or `null` for anything else. */
export function parseColor(value: string): number | null {
  return /^#[0-9a-f]{6}$/i.test(value) ? Number.parseInt(value.slice(1), 16) : null;
}

/** The polylines the tool works on: the selected ones, else the only one. */
export function activePolylines(s: Pick<EditorDocumentSnapshot, "polylines" | "polylineSelection">): readonly Polyline[] {
  if (s.polylineSelection.length > 0) {
    return s.polylines.filter((p) => s.polylineSelection.includes(p.id));
  }
  return s.polylines.length === 1 ? s.polylines : [];
}
