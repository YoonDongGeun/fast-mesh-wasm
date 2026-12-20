// Rigid ICP registration from the align panel (#195): delegates execution to
// `editor.commands.transform`, reads/writes picks on `editor.document.alignPair`,
// and options on `editor.commands.transform.state` (single source of truth).
import type { MeshHandle, RegisterResult } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import { useState } from "react";
import type { Item } from "../../../app/state/app-state";
import { useCommandRunner, useEditor, useEditorStore } from "../../../editor-core/react";

/** `current` while it is loaded and not `exclude`, else the first mesh other than `exclude`. */
export function pickDistinctMesh(items: readonly Item[], exclude: MeshHandle | null, current: MeshHandle | null): MeshHandle | null {
  if (current !== null && items.some((i) => i.mesh === current) && current !== exclude) {
    return current;
  }
  return items.find((i) => i.mesh !== exclude)?.mesh ?? null;
}

/** The align panel's picks, options, run state and result. */
export function useIcpAlign(_store: SceneStore, items: readonly Item[], selection: MeshHandle | null) {
  const editor = useEditor();
  const runner = useCommandRunner(editor);
  const movingPick = useEditorStore(editor.document, (s) => s.alignPair.moving);
  const fixedPick = useEditorStore(editor.document, (s) => s.alignPair.fixed);
  const maxIterations = useEditorStore(editor.commands.transform.state, (s) => s.maxIterations);
  const overlap = useEditorStore(editor.commands.transform.state, (s) => s.overlap);
  const maxDistance = useEditorStore(editor.commands.transform.state, (s) => s.maxDistance);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RegisterResult | null>(null);

  const resolvedMoving =
    (movingPick !== null && items.some((i) => i.mesh === movingPick) ? movingPick : null) ??
    (selection !== null && items.some((i) => i.mesh === selection) ? selection : null) ??
    items[0]?.mesh ??
    null;
  const resolvedFixed = pickDistinctMesh(items, resolvedMoving, fixedPick);

  const canRun =
    !busy &&
    !runner.busy &&
    resolvedMoving !== null &&
    resolvedFixed !== null &&
    resolvedMoving !== resolvedFixed &&
    editor.commands.transform.icpAlign.canExecute({ moving: resolvedMoving, fixed: resolvedFixed });

  const onRun = async () => {
    if (!canRun || resolvedMoving === null || resolvedFixed === null) {
      return;
    }
    setBusy(true);
    setError(null);
    const prevError = editor.runner.getSnapshot().lastError;
    try {
      const r = await editor.commands.transform.icpAlign.execute({
        moving: resolvedMoving,
        fixed: resolvedFixed,
        maxIterations: Math.max(1, Math.round(maxIterations)),
        overlap: Math.max(0.05, Math.min(1, overlap)),
        maxDistance: maxDistance > 0 ? maxDistance : undefined,
      });
      if (r !== undefined) {
        setResult(r);
      } else {
        const nextError = editor.runner.getSnapshot().lastError;
        if (nextError !== null && nextError !== prevError && nextError.id === "transform:icp-align") {
          setError(nextError.message);
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return {
    resolvedMoving,
    resolvedFixed,
    canRun,
    maxIterations,
    overlap,
    maxDistance,
    busy: busy || runner.busy,
    error,
    result,
    /** Picks the moving mesh by its index in `items`. */
    chooseMoving: (index: number) => {
      editor.document.setAlignPair({ moving: items[index]?.mesh ?? null });
    },
    /** Picks the fixed mesh by its index in `items`. */
    chooseFixed: (index: number) => {
      editor.document.setAlignPair({ fixed: items[index]?.mesh ?? null });
    },
    /** Sets the iteration cap from a typed number (a whole number, at least 1). */
    setMaxIterations: (n: number) => {
      editor.commands.transform.patch({ maxIterations: Math.max(1, Math.round(n || 1)) });
    },
    /** Sets the expected overlap from a typed number (0.05 to 1). */
    setOverlap: (n: number) => {
      editor.commands.transform.patch({ overlap: Math.max(0.05, Math.min(1, n || 1)) });
    },
    /** Sets the correspondence distance cap (mm; 0 means none). */
    setMaxDistance: (mm: number) => {
      editor.commands.transform.patch({ maxDistance: Math.max(0, mm) });
    },
    onRun,
  };
}
