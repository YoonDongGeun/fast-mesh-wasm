// The geodesic and path picks' panel behaviour (#252): arming a pick on the
// selected mesh (which disarms the other pointer tools), the method, undo
// and clear, Close loop, and Trim and Split along a closed loop. The picks
// belong to their mesh: moving the selection to another mesh clears them,
// and so does any change of the mesh's shape or placement (an edit, a trim,
// an undo or redo, a move) or its removal. Another pointer tool arming
// stands the pick down and keeps the picks.
import type { GeodesicMethod, MeshHandle } from "fast-mesh-wasm";
import { useScene } from "fast-mesh-wasm/react";
import { useEffect, useRef, useState } from "react";
import type { Item } from "../../../editor-core/document/editor-document";
import { useCommandRunner, useEditor, useToolState } from "../../../editor-core/react";
import { describeKept, EDIT_POLYLINES, keepPath } from "../../polylines/ux/polyline-actions";
import {
  cancelSurfaceLeg,
  closeSurfaceLoop,
  splitAlongPath,
  type TrimKeep,
  trimAlongPath,
} from "./surface-path-actions";
import {
  canClose,
  clearedPicks,
  surfacePathOf,
  surfacePicksChanged,
  type SurfacePickMode,
  undoPathPoint,
  useSurfacePath,
} from "./surface-paths";

const TRIM = "Trim Along Path";
const SPLIT = "Split Along Path";

export function useSurfacePaths(items: readonly Item[], selection: MeshHandle | null) {
  const editor = useEditor();
  const store = useScene();
  const sp = surfacePathOf(editor);
  const tool = useSurfacePath(editor, (s) => s);
  const otherToolArmed = useToolState(
    (s) =>
      s.sculpt !== null ||
      s.maskPaint ||
      s.inspectTool !== null ||
      s.wave6.select.activeTool !== null ||
      s.wave6.deform.activeTool !== null ||
      s.wave6.printPrep.activeTool !== null ||
      s.interactionClaims.placementPick !== undefined ||
      (s.brushPick !== null && s.brushPick.point === null),
  );
  const { busy, activeLabel } = useCommandRunner();
  const [status, setStatus] = useState<string | null>(null);
  /** A cut is running: its changes are its own (a failed one takes them back), so they clear no picks. */
  const cutting = useRef(false);

  const item = items.find((i) => i.mesh === selection) ?? null;
  const target = item?.mesh ?? null;
  /** The picks shown in the panel: only the selected mesh's. */
  const onTarget = tool.mesh !== null && tool.mesh === target;

  // The picks belong to their mesh: a selection elsewhere (or none) clears them.
  useEffect(() => {
    if (tool.mesh !== null && tool.mesh !== target) {
      sp.set(clearedPicks(sp.getSnapshot()));
    }
  }, [sp, tool.mesh, target]);

  // Another pointer tool arming stands the pick down.
  useEffect(() => {
    if (tool.armed !== null && otherToolArmed) {
      sp.set({ armed: null });
    }
  }, [sp, tool.armed, otherToolArmed]);

  // A change of the mesh's shape or placement, or its removal, clears the picks.
  useEffect(() => {
    const mesh = tool.mesh;
    if (mesh === null) {
      return;
    }
    return store.scene.onChanges((changes) => {
      const s = sp.getSnapshot();
      if (cutting.current || s.mesh !== mesh || !surfacePicksChanged(changes, mesh)) {
        return;
      }
      const removed = changes.some((c) => c.mesh === mesh && c.removed);
      if (removed) {
        sp.set(clearedPicks(s));
      } else if (s.sources.length > 0 || s.path !== null || s.error !== null) {
        sp.set({ sources: [], path: null, error: null, isoLines: null });
      }
    });
  }, [sp, store, tool.mesh]);

  /** Arms `mode` on the selected mesh (pressing the armed one disarms it), disarming the other pointer tools. */
  const arm = (mode: SurfacePickMode) => {
    if (target === null) {
      return;
    }
    const s = editor.toolState.getSnapshot();
    const cur = sp.getSnapshot();
    if (cur.armed === mode && cur.mesh === target) {
      sp.set({ armed: null });
      return;
    }
    if (s.sculpt !== null) editor.toolState.setSculpt(null);
    if (s.maskPaint) editor.toolState.setMaskPaint(false);
    if (s.inspectTool !== null) editor.toolState.setInspectTool(null);
    s.interactionClaims.placementPick?.();
    if (s.brushPick !== null && s.brushPick.point === null) editor.toolState.setBrushPick(null);
    editor.toolState.disarmWave6Tools();
    const base = cur.mesh === target ? cur : clearedPicks(cur);
    sp.set({ ...base, mesh: target, armed: mode, error: null });
    setStatus(null);
  };

  const setMethod = (method: GeodesicMethod) => sp.set({ method });

  const undoSource = () => {
    const s = sp.getSnapshot();
    if (s.sources.length > 0) {
      sp.set({ sources: s.sources.slice(0, -1), error: null });
    }
  };

  const clearSources = () => sp.set({ sources: [], error: null });

  /** Removes the latest path step: a closed loop reopens, else the last point goes. */
  const undoPoint = () => {
    const s = sp.getSnapshot();
    if (s.path !== null) {
      cancelSurfaceLeg(editor);
      sp.set({ path: undoPathPoint(s.path), error: null });
    }
  };

  const clearPath = () => {
    cancelSurfaceLeg(editor);
    sp.set({ path: null, error: null });
    setStatus(null);
  };

  /** Traces the leg from the last point back to the first (queued behind any tap still landing). */
  const close = () => {
    void closeSurfaceLoop(editor, store.scene);
  };

  /**
   * Runs a cut on the selected mesh's closed loop as one edit. A cut that
   * lands used the picks up: they clear. One that fails left the mesh as it
   * was: they stay, with the reason.
   */
  const cut = async (label: string, work: () => Promise<string>) => {
    if (cutting.current || item === null) {
      return;
    }
    const mesh = item.mesh;
    cutting.current = true;
    setStatus(null);
    editor.toolState.getSnapshot().interactionClaims.placementPick?.();
    sp.set({ armed: null, error: null });
    const onError = (e: unknown) => sp.set({ error: e instanceof Error ? e.message : String(e) });
    const done = await editor.runner.run({ label, detail: item.name, onError }, work);
    if (done !== undefined) {
      if (sp.getSnapshot().mesh === mesh) {
        sp.set({ sources: [], path: null, error: null, isoLines: null });
      }
      setStatus(done);
    } else {
      // The changes that took a failed cut back go by before the picks react to changes again.
      await store.settleStep();
      if (!editor.runner.disposed) {
        store.commitFrame();
      }
    }
    cutting.current = false;
  };

  /** Deletes one side of the loop. */
  const trim = (keep: TrimKeep) => {
    if (item === null) {
      return Promise.resolve();
    }
    const s = sp.getSnapshot();
    const path = s.mesh === item.mesh ? s.path : null;
    return cut(TRIM, async () => {
      const r = await trimAlongPath(store, item.mesh, path, keep);
      return `Trimmed along the loop: kept the ${r.keep} (${r.triangles} triangles).`;
    });
  };

  /** Splits the mesh along the loop into two meshes. */
  const split = () => {
    if (item === null) {
      return Promise.resolve();
    }
    const s = sp.getSnapshot();
    const path = s.mesh === item.mesh ? s.path : null;
    return cut(SPLIT, async () => {
      const r = await splitAlongPath(store, editor, item, path);
      return `Split along the loop: "${item.name}" keeps the outside (${r.outsideTriangles} triangles) and "${r.inside.name}" holds the inside (${r.insideTriangles}).`;
    });
  };

  /** Keeps the path as a polyline object (#268): one undo step. The path stays. */
  const keep = () => {
    const s = sp.getSnapshot();
    if (item === null || s.mesh !== item.mesh) {
      return;
    }
    const onError = (e: unknown) => sp.set({ error: e instanceof Error ? e.message : String(e) });
    editor.runner.runSync({ label: EDIT_POLYLINES, detail: `${item.name} path`, onError }, () => {
      setStatus(describeKept(keepPath(editor.document, store, s.path, item.name)));
      sp.set({ error: null });
    });
  };

  const path = onTarget ? tool.path : null;
  const sources = onTarget ? tool.sources : [];
  const locked = item?.locked ?? false;
  const closed = path?.closed ?? false;

  return {
    target,
    item,
    armed: onTarget ? tool.armed : null,
    method: tool.method,
    sources,
    path,
    tracing: tool.tracing > 0,
    /** Cancels the leg being traced. */
    cancelTracing: () => cancelSurfaceLeg(editor),
    error: onTarget || tool.mesh === null ? tool.error : null,
    /** A cut runs. */
    cutting: activeLabel === TRIM || activeLabel === SPLIT,
    status,
    locked,
    canClose: canClose(path),
    canCut: closed && !busy && !locked && tool.tracing === 0,
    canKeep: !busy && path !== null && path.legs.length > 0,
    arm,
    setMethod,
    undoSource,
    clearSources,
    undoPoint,
    clearPath,
    close,
    trim,
    split,
    keep,
  };
}
