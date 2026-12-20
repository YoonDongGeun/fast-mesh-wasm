// The isotropic remesh section's behaviour (#254): thin React view over
// `editor.commands.modeling.remesh` and its shared parameter state, plus live
// debounced edge statistics derived from the active mesh geometry.
import type { SceneStore } from "fast-mesh-wasm/store";
import { useEffect, useRef, useState } from "react";
import type { Item } from "../../../editor-core/state/types";
import { useCommandRunner, useEditor, useEditorStore } from "../../../editor-core/react";
import {
  creaseAngleInput,
  DEFAULT_CREASE_ANGLE_DEG,
  defaultTargetEdge,
  type EdgeStats,
  edgeStats,
  estimateRemeshTriangles,
  remeshBlocked,
  remeshIterationsInput,
} from "./isotropic-remesh";

const NO_STATS: EdgeStats = { triangles: 0, meanEdge: 0, area: 0 };

/** How long the mesh must rest after a change before its statistics are recounted, in ms. */
export const STATS_DELAY_MS = 150;

export function useIsotropicRemesh(args: { store: SceneStore; activeItem: Item | null }) {
  const { store, activeItem } = args;
  const mesh = activeItem?.mesh ?? null;
  const editor = useEditor();
  const cmd = editor.commands.modeling;
  const m = useEditorStore(cmd.state, (s) => s);
  const runner = useCommandRunner(editor);

  const [stats, setStats] = useState<EdgeStats>(NO_STATS);
  const [lockBoundaries, setLockBoundaries] = useState(true);
  const [preserveCreases, setPreserveCreases] = useState(true);
  const [creaseAngle, setCreaseAngle] = useState(DEFAULT_CREASE_ANGLE_DEG);
  const prevMeshRef = useRef(mesh);

  // Switching meshes resets any typed target edge so each mesh starts at its own mean.
  useEffect(() => {
    if (prevMeshRef.current !== mesh) {
      prevMeshRef.current = mesh;
      if (cmd.state.getSnapshot().remeshTargetEdge !== null) {
        cmd.patch({ remeshTargetEdge: null });
      }
    }
  }, [cmd, mesh]);

  useEffect(() => {
    if (mesh === null) {
      setStats(NO_STATS);
      return;
    }
    const read = () => {
      try {
        const v = store.scene.views(mesh);
        setStats(edgeStats(v.positions(), v.indices()));
      } catch {
        setStats(NO_STATS);
      }
    };
    read();
    // Recounted once the mesh rests: each change restarts the wait, so a
    // stroke or a drag on a large mesh costs one pass at its end.
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = store.scene.onChanges((changes) => {
      if (changes.some((c) => c.mesh === mesh)) {
        if (timer !== null) {
          clearTimeout(timer);
        }
        timer = setTimeout(() => {
          timer = null;
          read();
        }, STATS_DELAY_MS);
      }
    });
    return () => {
      off();
      if (timer !== null) {
        clearTimeout(timer);
      }
    };
  }, [store, mesh]);

  const target = m.remeshTargetEdge ?? defaultTargetEdge(stats.meanEdge);
  const estimate = estimateRemeshTriangles(stats.area, target);
  const blocked = mesh === null || stats.triangles === 0 || remeshBlocked(target);
  const canExecute =
    activeItem !== null &&
    !blocked &&
    cmd.remesh.canExecute({ mesh: activeItem.mesh, targetEdge: target });
  const busy = runner.busy && runner.activeId === "modeling:remesh" ? (runner.activeLabel ?? "Running") : null;
  const report = m.report !== null && m.report.label === "Isotropic remesh" ? m.report : null;

  const run = async () => {
    if (activeItem === null || !canExecute) {
      return;
    }
    await cmd.remesh.execute({
      mesh: activeItem.mesh,
      targetEdge: target,
      iterations: m.remeshIterations,
      lockBoundaries,
      preserveCreases,
      creaseAngleDeg: creaseAngle,
    });
  };

  return {
    stats,
    target,
    /** A typed target edge length, in mm (for the active mesh). */
    setTarget: (mm: number) => {
      if (mesh !== null) {
        cmd.patch({ remeshTargetEdge: mm });
      }
    },
    /** Back to the active mesh's mean edge length. */
    resetTargetToMean: () => cmd.patch({ remeshTargetEdge: null }),
    targetIsMean: m.remeshTargetEdge === null,
    estimate,
    blocked,
    iterations: m.remeshIterations,
    setIterationsText: (text: string) => cmd.patch({ remeshIterations: remeshIterationsInput(text) }),
    lockBoundaries,
    setLockBoundaries,
    preserveCreases,
    setPreserveCreases,
    creaseAngle,
    setCreaseAngleText: (text: string) => setCreaseAngle(creaseAngleInput(text)),
    busy,
    anyBusy: runner.busy,
    canExecute,
    report,
    run,
  };
}
