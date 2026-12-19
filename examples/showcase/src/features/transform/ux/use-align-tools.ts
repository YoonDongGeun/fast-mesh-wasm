// The align panel's landmark, coarse + ICP and symmetry tools (#253). The
// landmark pairs belong to the panel's moving and fixed meshes (choosing
// others clears them) and picking stands down when another pointer tool
// arms. Every alignment is one undo step; so is a mirror across the plane.
import type { MeshHandle, Vec3 } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { type AppState, type Item, useToolState } from "../../../app/state/app-state";
import { useOptionalEditor } from "../../../editor-core/react";
import {
  mirrorMesh,
  runDetectSymmetryPlane,
  runLandmarkAlign,
  runMultistageAlign,
} from "../../../engine/workbench-ops";
import type { SymmetryPlaneShown } from "../../../shared/domain/align-types";
import { alignToolOf, useAlignTool } from "./align-state";
import {
  type AlignStage,
  completePairs,
  landmarkPairs,
  landmarkResiduals,
  landmarksProblem,
  MIN_LANDMARK_PAIRS,
  multistageStages,
  multistageWarning,
  planeToLocal,
  planeToWorld,
  removeLastLandmark,
  startLandmarks,
} from "./align-tools";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** `pick` while it is loaded, else `selection` while it is loaded, else the first mesh. */
export function resolveMesh(items: readonly Item[], pick: MeshHandle | null, selection: MeshHandle | null): MeshHandle | null {
  const loaded = (m: MeshHandle | null) => m !== null && items.some((i) => i.mesh === m);
  return loaded(pick) ? pick : loaded(selection) ? selection : (items[0]?.mesh ?? null);
}

/** Disarms the other pointer tools, so landmark picking owns the canvas. */
function disarmOtherTools(app: AppState): void {
  const s = app.getSnapshot();
  if (s.sculpt !== null) app.setSculpt(null);
  if (s.maskPaint) app.setMaskPaint(false);
  if (s.inspectTool !== null) app.setInspectTool(null);
  s.interactionClaims.placementPick?.();
  app.disarmWave6Tools();
}

/** The latest landmark alignment: its RMSE (mm), scale and each pair's distance after it (mm). */
export interface LandmarkResult {
  rmse: number;
  scale: number;
  residuals: number[];
}

/** Landmark pairs between `moving` and `fixed`: picking, editing and the alignment. */
export function useLandmarkAlign(app: AppState, store: SceneStore, moving: MeshHandle | null, fixed: MeshHandle | null) {
  const align = alignToolOf(app);
  const set = useAlignTool(app, (s) => s.landmarks);
  const otherToolArmed = useToolState(app.tools, (s) =>
      s.sculpt !== null ||
      s.maskPaint ||
      s.inspectTool !== null ||
      s.interactionClaims.placementPick !== undefined ||
      s.wave6.select.activeTool !== null ||
      s.wave6.deform.activeTool !== null ||
      s.wave6.printPrep.activeTool !== null,);
  const [allowScaling, setAllowScaling] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<LandmarkResult | null>(null);

  // The pairs are on the panel's meshes: other meshes, or a removed one, clear them.
  useEffect(() => {
    if (set !== null && (set.moving !== moving || set.fixed !== fixed)) {
      align.set({ landmarks: null });
      setResult(null);
    }
  }, [align, set, moving, fixed]);

  useEffect(() => {
    if (set !== null && set.picking && otherToolArmed) {
      align.set({ landmarks: { ...set, picking: false } });
    }
  }, [align, set, otherToolArmed]);

  const pairs = set === null ? 0 : completePairs(set);
  const problem = set === null ? null : landmarksProblem(set);
  const canAlign = !busy && set !== null && pairs >= MIN_LANDMARK_PAIRS && problem === null;

  /** Starts (or resumes) picking pairs on the canvas. */
  const pick = () => {
    if (moving === null || fixed === null || moving === fixed) return;
    disarmOtherTools(app);
    const current = align.getSnapshot().landmarks;
    const same = current !== null && current.moving === moving && current.fixed === fixed;
    align.set({ landmarks: same ? { ...current, picking: true } : startLandmarks(moving, fixed) });
    setError(null);
  };

  /** Stops picking and keeps the points. */
  const stop = () => {
    const current = align.getSnapshot().landmarks;
    if (current !== null && current.picking) {
      align.set({ landmarks: { ...current, picking: false } });
    }
  };

  /** Drops the latest point. */
  const undoPoint = () => {
    const current = align.getSnapshot().landmarks;
    if (current !== null) {
      align.set({ landmarks: removeLastLandmark(current) });
    }
  };

  /** Drops every point and the report. */
  const clear = () => {
    align.set({ landmarks: null });
    setResult(null);
    setError(null);
  };

  /** Moves the moving mesh onto the fixed one by the complete pairs (one undo step). */
  const alignMeshes = async () => {
    const current = align.getSnapshot().landmarks;
    if (!canAlign || current === null) return;
    stop();
    setBusy(true);
    setError(null);
    try {
      const scene = store.scene;
      const r = await runLandmarkAlign({
        store,
        moving: current.moving,
        fixed: current.fixed,
        pairs: landmarkPairs(current, scene.matrix4(current.moving), scene.matrix4(current.fixed)),
        allowScaling,
      });
      const residuals = landmarkResiduals(current, scene.matrix4(current.moving), scene.matrix4(current.fixed));
      setResult({ rmse: r.rmse, scale: r.scale, residuals });
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  return { set, pairs, problem, canAlign, allowScaling, setAllowScaling, busy, error, result, pick, stop, undoPoint, clear, align: alignMeshes };
}

/** Coarse + ICP between `moving` and `fixed`, with the ICP options of the panel. */
export function useMultistageAlign(
  store: SceneStore,
  moving: MeshHandle | null,
  fixed: MeshHandle | null,
  options: { maxIterations: number; overlap: number; maxDistance: number },
) {
  const [coarseMethod, setCoarseMethod] = useState<"orientedBoundingBox" | "pcaCentroid">("orientedBoundingBox");
  const [objective, setObjective] = useState<"pointToPlane" | "pointToPoint" | "symmetricNormal">("pointToPlane");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<{ stages: AlignStage[]; warning: string | null } | null>(null);

  const canRun = !busy && moving !== null && fixed !== null && moving !== fixed;

  /** Coarse pre-alignment, then ICP (one undo step). */
  const run = async () => {
    if (!canRun || moving === null || fixed === null) return;
    setBusy(true);
    setError(null);
    try {
      const { coarse, fine } = await runMultistageAlign({
        store,
        moving,
        fixed,
        coarseMethod,
        objective,
        maxIterations: Math.max(1, Math.round(options.maxIterations)),
        overlap: Math.max(0.05, Math.min(1, options.overlap)),
        maxDistance: options.maxDistance > 0 ? options.maxDistance : undefined,
      });
      setReport({ stages: multistageStages(coarseMethod, coarse, fine), warning: multistageWarning(coarse, fine) });
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  return { coarseMethod, setCoarseMethod, objective, setObjective, busy, error, report, canRun, run };
}

/** The symmetry plane: which mesh to detect it on, the detection, and the mirror across it. */
export function useSymmetryPlane(_app: AppState, store: SceneStore, items: readonly Item[], selection: MeshHandle | null) {
  const editor = useOptionalEditor();
  const [fallbackShown, setFallbackShown] = useState<SymmetryPlaneShown | null>(null);
  const [meshPick, setMeshPick] = useState<MeshHandle | null>(null);
  const [running, setRunning] = useState<"detect" | "mirror" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mirrored, setMirrored] = useState(false);
  const busy = running !== null;
  const editorShown = useSyncExternalStore(
    useCallback(
      (listener: () => void) => (editor ? editor.commands.transform.state.subscribe(listener) : () => {}),
      [editor],
    ),
    useCallback(
      () => (editor ? editor.commands.transform.state.getSnapshot().symmetry : null),
      [editor],
    ),
  );
  const shown = editor !== null ? editorShown : fallbackShown;
  const mesh = resolveMesh(items, meshPick, selection);

  // Fallback cleanup when rendered standalone without `<EditorProvider>`.
  useEffect(() => {
    if (editor === null && fallbackShown !== null && !items.some((i) => i.mesh === fallbackShown.mesh)) {
      setFallbackShown(null);
    }
  }, [editor, items, fallbackShown]);

  /** Detects the plane on the chosen mesh and shows it. */
  const detect = async () => {
    if (mesh === null || busy) return;
    setRunning("detect");
    setError(null);
    setMirrored(false);
    try {
      if (editor !== null) {
        if (!editor.commands.transform.detectSymmetry.canExecute(mesh)) {
          return;
        }
        const result = await editor.commands.transform.detectSymmetry.execute(mesh);
        if (result === undefined) {
          const cmdError = editor.commands.transform.state.getSnapshot().error;
          if (cmdError !== null) {
            setError(cmdError);
          }
        }
      } else {
        const r = await runDetectSymmetryPlane(store, mesh);
        const local = planeToLocal(store.scene.matrix4(mesh), r.planePoint, r.planeNormal);
        setFallbackShown({ mesh, point: local.point, normal: local.normal, errorRms: r.symmetryErrorRms, score: r.symmetryScore });
      }
    } catch (e) {
      setError(message(e));
    } finally {
      setRunning(null);
    }
  };

  /** Mirrors the plane's mesh across the plane where it is now (one undo step). */
  const mirror = async () => {
    const plane = editor !== null ? editor.commands.transform.state.getSnapshot().symmetry : fallbackShown;
    if (plane === null || busy) return;
    setRunning("mirror");
    setError(null);
    try {
      if (editor !== null) {
        if (!editor.commands.transform.mirrorAcrossSymmetry.canExecute({ plane })) {
          return;
        }
        const mirroredOk = await editor.commands.transform.mirrorAcrossSymmetry.execute({ plane });
        if (mirroredOk === true) {
          setMirrored(true);
        } else if (mirroredOk === undefined) {
          const cmdError = editor.commands.transform.state.getSnapshot().error;
          if (cmdError !== null) {
            setError(cmdError);
          }
        }
      } else {
        await mirrorMesh(store, plane.mesh, planeToWorld(store.scene.matrix4(plane.mesh), plane.point, plane.normal));
        setMirrored(true);
      }
    } catch (e) {
      setError(message(e));
    } finally {
      setRunning(null);
    }
  };

  /** Hides the plane. */
  const clear = () => {
    if (editor !== null) {
      editor.commands.transform.clearSymmetry();
    } else {
      setFallbackShown(null);
    }
    setMirrored(false);
    setError(null);
  };

  // The plane's world normal where its mesh is now (as of this render).
  let worldNormal: Vec3 | null = null;
  if (shown !== null) {
    try {
      worldNormal = planeToWorld(store.scene.matrix4(shown.mesh), shown.point, shown.normal).normal;
    } catch {
      // Removed meanwhile: the effect above hides the plane.
    }
  }

  return {
    mesh,
    shown,
    worldNormal,
    busy,
    running,
    error,
    mirrored,
    /** Picks the mesh to detect on by its index in `items`. */
    chooseMesh: (index: number) => setMeshPick(items[index]?.mesh ?? null),
    detect,
    mirror,
    clear,
  };
}
