// The wrap section's behaviour (#263): thin React view over
// `editor.commands.repair.wrap` and its shared parameters, plus the debounced
// grid plan preview.
import type { WrapPlan } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import { useEffect, useMemo, useRef, useState } from "react";
import { type AppState, type Item, useSceneState } from "../../../app/state/app-state";
import { useCommandRunner, useEditor, useEditorStore } from "../../../editor-core/react";
import { planWrap } from "../../../engine/workbench-ops";
import { hullSources, worldExtent } from "../../../shared/domain/repair-metrics";
import { defaultWrapGap, detailVoxelSize, wrapMeshName, wrapOptions, type WrapSettings } from "./wrap";

/** How long the settings and meshes must rest before the grid is planned again, in ms. */
export const WRAP_PLAN_DELAY_MS = 150;

export interface WrapReport {
  text: string;
  error: boolean;
}

const WRAP_SUCCESS_RE = /\(grid \d+ × \d+ × \d+, /;

export function useWrap(args: { app: AppState; store: SceneStore; items: readonly Item[]; activeItem: Item | null }) {
  const { app, store, items, activeItem } = args;
  const editor = useEditor();
  const cmd = editor.commands.repair;
  const rState = useEditorStore(cmd.state, (s) => s);
  const runner = useCommandRunner(editor);
  const multi = useSceneState(app.scene, (s) => s.multi);
  // The multi-selection while it starts at the active mesh, else the active mesh.
  const sources = hullSources(items, multi, activeItem);
  const key = sources.map((i) => i.id).join(",");

  const settings: WrapSettings = useMemo(
    () => ({
      gap: rState.wrapGap,
      sizing: rState.wrapSizing,
      detail: rState.wrapDetail,
      voxelSize: rState.wrapVoxelSize,
      project: rState.wrapProject,
    }),
    [rState.wrapGap, rState.wrapSizing, rState.wrapDetail, rState.wrapVoxelSize, rState.wrapProject],
  );

  const [extent, setExtent] = useState(0);
  const [plan, setPlan] = useState<{ plan: WrapPlan | null; error: string | null }>({ plan: null, error: null });
  const [revision, setRevision] = useState(0);
  const planned = useRef(0);

  // The meshes a wrap would read, for the change listener.
  const meshes = useRef<ReadonlySet<unknown>>(new Set());
  meshes.current = new Set(sources.map((i) => i.mesh));
  useEffect(() => {
    // Once the meshes rest: a drag or a stroke replans at its end.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = store.scene.onChanges((changes) => {
      if (changes.some((c) => meshes.current.has(c.mesh))) {
        clearTimeout(timer);
        timer = setTimeout(() => setRevision((r) => r + 1), WRAP_PLAN_DELAY_MS);
      }
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, [store]);

  const sourcesRef = useRef(sources);
  sourcesRef.current = sources;
  useEffect(() => {
    const n = ++planned.current;
    const targets = sourcesRef.current;
    if (targets.length === 0) {
      setExtent(0);
      setPlan({ plan: null, error: null });
      return;
    }
    const timer = setTimeout(() => {
      const size = worldExtent(store.scene, targets);
      setExtent(size);
      planWrap({ store, sources: targets, options: wrapOptions(settings, defaultWrapGap(size)) }).then(
        (p) => {
          if (n === planned.current) setPlan({ plan: p, error: null });
        },
        (e: unknown) => {
          if (n === planned.current) setPlan({ plan: null, error: e instanceof Error ? e.message : String(e) });
        },
      );
    }, WRAP_PLAN_DELAY_MS);
    return () => clearTimeout(timer);
  }, [store, key, settings, revision]);

  const update = (patch: Partial<WrapSettings>) => {
    cmd.patch({
      ...(patch.gap !== undefined ? { wrapGap: patch.gap } : {}),
      ...(patch.sizing !== undefined ? { wrapSizing: patch.sizing } : {}),
      ...(patch.detail !== undefined ? { wrapDetail: patch.detail } : {}),
      ...(patch.voxelSize !== undefined ? { wrapVoxelSize: patch.voxelSize } : {}),
      ...(patch.project !== undefined ? { wrapProject: patch.project } : {}),
    });
  };
  const autoGap = defaultWrapGap(extent);
  const busy = runner.busy && runner.activeId === "repair:wrap";
  const canExecute = cmd.wrap.canExecute({ sources: sources.map((i) => i.mesh) });
  const report: WrapReport | null =
    rState.report !== null && (rState.report.line.startsWith("Wrap failed:") || WRAP_SUCCESS_RE.test(rState.report.line))
      ? { text: rState.report.line, error: rState.report.failed }
      : null;

  const run = async () => {
    const targets = sourcesRef.current;
    if (targets.length === 0 || !cmd.wrap.canExecute({ sources: targets.map((i) => i.mesh) })) {
      return;
    }
    await cmd.wrap.execute({
      sources: targets.map((i) => i.mesh),
      name: wrapMeshName(targets),
    });
  };

  return {
    sources,
    settings,
    update,
    /** The gap in mm: typed, or the selection's default. */
    gap: settings.gap ?? autoGap,
    gapIsAuto: settings.gap === null,
    /** The voxel size in mm: typed, or what the detail gives. */
    voxelSize: settings.voxelSize ?? detailVoxelSize(extent, settings.detail),
    plan: plan.plan,
    planError: plan.error,
    /** Nothing to wrap, a plan that failed, or a grid over the limit. */
    blocked: sources.length === 0 || plan.error !== null || (plan.plan !== null && !plan.plan.fits),
    busy,
    anyBusy: runner.busy,
    canExecute,
    report,
    run,
  };
}
