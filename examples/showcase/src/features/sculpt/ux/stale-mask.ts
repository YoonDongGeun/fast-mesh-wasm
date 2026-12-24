// A mask names vertices, so an edit of the triangles can leave it naming others.
import type { EditorDocument } from "../../../editor-core/document/editor-document";
import { inspect } from "../../../editor-core/state/readouts";
import type { SculptMask } from "../../../shared/domain/sculpt-types";

/** Starts the mask again, from `next`, because the mesh changed under it, and says so. */
export function replaceStaleMask(document: EditorDocument, next: SculptMask | null): void {
  inspect.sculpt.maskStale++;
  document.setSculptMask(next, "The mask went stale after a topology edit and was cleared — repaint it.");
}
