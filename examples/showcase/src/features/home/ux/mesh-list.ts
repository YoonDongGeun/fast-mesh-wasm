// The scene tree's list behaviour: the large-file thresholds from the URL, each
// load's phase label, a row's live triangle count and its name click, and the
// import scale as typed.
import type { MeshHandle } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import { useEffect, useState } from "react";
import { BIG_FILE_DEFAULTS, parseBigFileParams } from "../../../io/big-file";
import type { EditorDocument } from "../../../editor-core/document/editor-document";
import type { Item } from "../../../editor-core/document/types";
import { useStoreSlice } from "../../../editor-core/react";
import type { EditorView } from "../../../editor-core/state/editor-view";
import type { Job } from "../../../editor-core/state/types";
import { selectMesh } from "../../../shared/domain/selection";
import { type ImportScale, importScaleFromFactor, importScaleOf, isImportUnit, parseImportScale } from "../../../shared/ux/units";

export type MeshRowSelectionPort = Pick<EditorDocument, "getSnapshot" | "setMulti">;
export type ImportScaleViewPort = Pick<EditorView, "getSnapshot" | "subscribe" | "setImportScale">;

/** A load's phase as the list shows it. */
export const LOAD_PHASE: Record<Job["phase"], string> = {
  reading: "reading…",
  parsing: "parsing…",
  decimating: "decimating…",
  adding: "adding…",
  done: "loaded",
  error: "failed",
};

/** Reads the large-file thresholds from the URL (tolerant; see big-file.ts). */
export function bigFileParams(): { warnTriangles: number; decimateTriangles: number; decimateTarget: number } {
  try {
    const p = parseBigFileParams(location.search);
    return { warnTriangles: p.warnTriangles, decimateTriangles: p.decimateTriangles, decimateTarget: p.decimateTarget };
  } catch {
    return {
      warnTriangles: BIG_FILE_DEFAULTS.warnTriangles,
      decimateTriangles: BIG_FILE_DEFAULTS.decimateTriangles,
      decimateTarget: BIG_FILE_DEFAULTS.decimateTarget,
    };
  }
}

/** "12,288" or "1.05 M". */
export function formatCount(n: number): string {
  return n >= 1_000_000 ? `${(n / 1_000_000).toFixed(2)} M` : n.toLocaleString("en");
}

/** The triangles of an index buffer, a removed one (`0, 0, 0`) not counted. */
export function countTriangles(idx: ArrayLike<number>): number {
  let n = 0;
  for (let t = 0; t < idx.length; t += 3) {
    if (idx[t] !== 0 || idx[t + 1] !== 0 || idx[t + 2] !== 0) {
      n++;
    }
  }
  return n;
}

/** The mesh's triangles as the scene has them, or as many as were loaded while it has none (they are on their way). */
function trianglesNow(store: SceneStore, item: Item): number {
  try {
    const indices = store.scene.views(item.mesh).indices();
    return indices.length === 0 ? item.triangles : countTriangles(indices);
  } catch {
    return item.triangles; // Removed meanwhile: its row goes too.
  }
}

/**
 * How many triangles the mesh has: counted as it is first shown (about 2 ms a
 * million), and again whenever they change (repairs, their undo). Another mesh
 * takes another component, or another `key`.
 */
export function useTriangleCount(store: SceneStore, item: Item): number {
  const [count, setCount] = useState(() => trianglesNow(store, item));
  useEffect(
    () =>
      store.scene.onChanges((changes) => {
        for (const c of changes) {
          if (c.mesh !== item.mesh || c.removed || c.added) {
            continue;
          }
          if (c.indices === "all" || c.indices.length > 0) {
            setCount(countTriangles(store.scene.views(item.mesh).indices()));
          }
        }
      }),
    [store, item.mesh],
  );
  return count;
}

/**
 * A click on a row's name selects its mesh. Plain clicks reset (a lone
 * selection toggles off); shift-clicks toggle.
 */
export function clickRow(
  document: MeshRowSelectionPort,
  select: (mesh: MeshHandle | null) => void,
  selection: MeshHandle | null,
  mesh: MeshHandle,
  multi: readonly MeshHandle[],
  shift: boolean,
): void {
  const target = shift || selection !== mesh || multi.length > 1 ? mesh : null;
  selectMesh(document, select, selection, target, shift && target !== null);
}

/**
 * The import scale control: a unit picked, or a factor as typed (`draft`
 * while the field has focus). An unusable factor is `invalid` and not
 * applied.
 */
export function useImportScaleDraft(view: ImportScaleViewPort): {
  scale: ImportScale;
  draft: string | null;
  invalid: boolean;
  chooseUnits: (units: string) => void;
  typeFactor: (text: string) => void;
  endEdit: () => void;
} {
  const scale = useStoreSlice(view, (s) => s.importScale);
  // The factor as typed: an unusable one shows as invalid and is not applied.
  const [draft, setDraft] = useState<string | null>(null);
  return {
    scale,
    draft,
    invalid: draft !== null && parseImportScale(draft) === null,
    chooseUnits: (units) => {
      if (isImportUnit(units)) {
        setDraft(null);
        view.setImportScale(importScaleOf(units));
      }
    },
    typeFactor: (text) => {
      setDraft(text);
      const factor = parseImportScale(text);
      if (factor !== null) {
        view.setImportScale(importScaleFromFactor(factor));
      }
    },
    endEdit: () => setDraft(null),
  };
}
