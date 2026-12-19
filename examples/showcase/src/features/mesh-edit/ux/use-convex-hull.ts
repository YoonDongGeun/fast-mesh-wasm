// The Modeling panel's Convex Hull action: thin React view over
// `editor.commands.modeling.convexHull`.
import type { SceneStore } from "fast-mesh-wasm/store";
import { type AppState, type Item, useSceneState } from "../../../app/state/app-state";
import { useCommandRunner, useEditor } from "../../../editor-core/react";
import { hullSources } from "../../../shared/domain/repair-metrics";

export { hullSources };

/** The new mesh's name: after its one source, or the number of sources. */
export function hullMeshName(sources: readonly Item[]): string {
  return sources.length === 1 ? `${sources[0].name} hull` : `Hull of ${sources.length} meshes`;
}

/** The report line for a finished hull. */
export function describeHull(r: { name: string; inputPoints: number; vertices: number; triangles: number }): string {
  return (
    `${r.name}: ${r.vertices.toLocaleString()} vertices, ${r.triangles.toLocaleString()} triangles ` +
    `from ${r.inputPoints.toLocaleString()} points`
  );
}

/**
 * The hull sources and the action delegating directly to
 * `editor.commands.modeling.convexHull`.
 */
export function useConvexHull(args: {
  app: AppState;
  store: SceneStore;
  items: readonly Item[];
  activeItem: Item | null;
}) {
  const { app, items, activeItem } = args;
  const editor = useEditor();
  const cmd = editor.commands.modeling;
  useCommandRunner(editor);
  const multi = useSceneState(app.scene, (s) => s.multi);
  const sources = hullSources(items, multi, activeItem);
  const sourceHandles = sources.map((i) => i.mesh);
  const canRun = sources.length > 0 && cmd.convexHull.canExecute({ sources: sourceHandles });

  const runHull = () => {
    if (!canRun) return;
    void cmd.convexHull.execute({ sources: sourceHandles, name: hullMeshName(sources) });
  };

  return { hullSources: sources, canRun, runHull };
}
