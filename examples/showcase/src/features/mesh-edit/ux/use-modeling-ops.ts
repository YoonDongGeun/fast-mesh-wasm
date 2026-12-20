// The Modeling & Resampling panel's behaviour (#195): thin React view over
// `editor.commands.modeling` for Boolean CSG, destructive plane cut, offset,
// shell, simplify, and subdivide parameters and execution, plus live triangle
// count and cut-axis bounds derived from the active mesh.
import type { MeshHandle } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import { useCallback, useEffect, useState } from "react";
import type { AppState, Item } from "../../../app/state/app-state";
import {
  isVoxelOffset,
  type ModelingReport,
  offsetBlocked,
  pickOtherMesh,
  simplifyTargetFor,
} from "../../../editor-core/commands";
import { useCommandRunner, useEditor, useEditorStore } from "../../../editor-core/react";
import {
  type BooleanOperation,
  type CutAxis,
  type CutKeepSide,
  extractLiveMeshData,
  type OffsetModeAlgorithm,
} from "../../../engine/workbench-ops";
import { fromDisplayLength, type LengthUnit } from "../../../shared/ux/units";
import { computeLocalExtents } from "../../transform/ux/transform-math";
import { localToWorld } from "./batch-boolean";

export { isVoxelOffset, type ModelingReport, offsetBlocked, pickOtherMesh, simplifyTargetFor };

/** The Boolean operations and their button labels. */
export const BOOLEAN_OPERATIONS: readonly (readonly [BooleanOperation, string])[] = [
  ["union", "Union"],
  ["intersect", "Intersection"],
  ["subtract", "Difference"],
];

/** The simplify percentage field: 1 to 100; an empty or invalid entry reads as 50. */
export function simplifyPercentInput(text: string): number {
  return Math.max(1, Math.min(100, Number(text) || 50));
}

/** The simplify triangle-count field: a whole number of at least 1. */
export function triangleCountInput(text: string): number {
  return Math.max(1, Math.round(Number(text) || 1));
}

/** The cut offset slider's range along `axis`: the mesh's extent padded by a quarter (at least 1) each side. */
export function cutRangeAlong(ext: ReturnType<typeof computeLocalExtents>, axis: CutAxis): [number, number] {
  const idx = axis === "x" ? 0 : axis === "y" ? 1 : 2;
  const pad = Math.max(ext.extents[idx] * 0.25, 1);
  return [ext.min[idx] - pad, ext.max[idx] + pad];
}

export function useModelingOps(args: {
  app: AppState;
  store: SceneStore;
  items: readonly Item[];
  /** The selected mesh, else the first one. */
  activeItem: Item | null;
  units: LengthUnit;
}) {
  const { store, items, activeItem, units } = args;
  const editor = useEditor();
  const cmd = editor.commands.modeling;
  const m = useEditorStore(cmd.state, (s) => s);
  const boolPair = useEditorStore(editor.document, (s) => s.boolPair);
  const runner = useCommandRunner(editor);

  // Live triangle count & axis bounds derived from the active mesh geometry.
  const [liveTris, setLiveTris] = useState(0);
  const [cutBounds, setCutBounds] = useState<[number, number]>([-50, 50]);

  const simplifyUseRatio = m.simplifyMode === "percent";
  const simplifyRatio = m.simplifyPercent;
  const simplifyTarget = m.simplifyTarget;

  const resolvedTarget =
    (boolPair.target !== null && items.some((i) => i.mesh === boolPair.target) ? boolPair.target : null) ??
    activeItem?.mesh ??
    null;
  const resolvedSource = pickOtherMesh(items, resolvedTarget, boolPair.source);

  useEffect(() => {
    if (activeItem === null) {
      setLiveTris(0);
      setCutBounds([-50, 50]);
      return;
    }
    const updateStats = () => {
      try {
        const snap = extractLiveMeshData(store.scene, activeItem.mesh);
        const tris = Math.floor(snap.indices.length / 3);
        setLiveTris(tris);
        if (simplifyUseRatio) {
          const nextTarget = simplifyTargetFor(tris, simplifyRatio);
          if (cmd.state.getSnapshot().simplifyTarget !== nextTarget) {
            cmd.patch({ simplifyTarget: nextTarget });
          }
        }
        // The cut plane is in the world, so its range is the mesh's there.
        const world = localToWorld(store.scene.matrix4(activeItem.mesh), snap.positions);
        setCutBounds(cutRangeAlong(computeLocalExtents(world, snap.indices), m.cutAxis));
      } catch {
        setLiveTris(activeItem.triangles);
      }
    };
    updateStats();
    const unsubStore = store.subscribe(updateStats);
    const unsubScene = store.scene.onChanges((changes) => {
      if (changes.some((c) => c.mesh === activeItem.mesh)) {
        updateStats();
      }
    });
    return () => {
      unsubStore();
      unsubScene();
    };
  }, [activeItem, store, cmd, m.cutAxis, simplifyUseRatio, simplifyRatio]);

  const targetItem = resolvedTarget === null ? null : (items.find((i) => i.mesh === resolvedTarget) ?? null);
  const sourceItem = resolvedSource === null ? null : (items.find((i) => i.mesh === resolvedSource) ?? null);
  /** The triangle count Simplify aims for: the ratio of the live count, or the typed count. */
  const simplifyCount = simplifyUseRatio ? simplifyTargetFor(liveTris, simplifyRatio) : simplifyTarget;
  const busy = runner.busy ? (runner.activeLabel ?? "Running") : null;

  /** Sets one component of the custom cut normal from its field (an invalid entry reads as 0). */
  const setCutOffset = useCallback((cutOffset: number) => cmd.patch({ cutOffset }), [cmd]);
  const setCutNormalComponent = (idx: number, text: string) => {
    const next: [number, number, number] = [...m.cutCustomNormal];
    next[idx] = Number(text) || 0;
    cmd.patch({ cutCustomNormal: next });
  };

  /** The offset voxel field as typed in display units, kept in mm (empty for automatic). */
  const setOffsetVoxelInput = (typed: string) => {
    cmd.patch({ offsetVoxelSize: typed === "" ? "" : String(fromDisplayLength(Number(typed), units)) });
  };

  /** A new simplify percentage, which also retargets the count from the live triangles. */
  const setSimplifyPercent = (text: string) => {
    const pct = simplifyPercentInput(text);
    cmd.patch(
      liveTris > 0
        ? { simplifyPercent: pct, simplifyTarget: simplifyTargetFor(liveTris, pct) }
        : { simplifyPercent: pct },
    );
  };

  const setSimplifyUseRatio = (value: boolean | ((prev: boolean) => boolean)) => {
    const curr = cmd.state.getSnapshot().simplifyMode === "percent";
    const next = typeof value === "function" ? value(curr) : value;
    cmd.patch({ simplifyMode: next ? "percent" : "count" });
  };

  const canBoolean =
    targetItem !== null &&
    sourceItem !== null &&
    cmd.boolean.canExecute({ target: targetItem.mesh, source: sourceItem.mesh });
  const canCut = activeItem !== null && cmd.planeCut.canExecute({ mesh: activeItem.mesh });
  const canOffset = activeItem !== null && cmd.offset.canExecute({ mesh: activeItem.mesh });
  const canShell = activeItem !== null && cmd.shell.canExecute({ mesh: activeItem.mesh });
  const canSimplify = activeItem !== null && liveTris > 0 && cmd.simplify.canExecute({ mesh: activeItem.mesh });
  const canSubdivide = activeItem !== null && cmd.subdivide.canExecute({ mesh: activeItem.mesh });

  const runBoolean = () => {
    if (!targetItem || !sourceItem) return;
    void cmd.boolean.execute({ target: targetItem.mesh, source: sourceItem.mesh });
  };

  const runCut = () => {
    if (!activeItem) return;
    void cmd.planeCut.execute({ mesh: activeItem.mesh });
  };

  const runOffsetOp = () => {
    if (!activeItem) return;
    void cmd.offset.execute({ mesh: activeItem.mesh });
  };

  const runShellOp = () => {
    if (!activeItem) return;
    void cmd.shell.execute({ mesh: activeItem.mesh });
  };

  const runSimplifyOp = () => {
    if (!activeItem) return;
    void cmd.simplify.execute({ mesh: activeItem.mesh, targetTriangles: simplifyCount });
  };

  const runSubdivideOp = () => {
    if (!activeItem) return;
    void cmd.subdivide.execute({ mesh: activeItem.mesh });
  };

  return {
    resolvedTarget,
    setBoolTarget: (mesh: MeshHandle | null) => editor.document.setBoolPair({ target: mesh }),
    resolvedSource,
    setBoolSource: (mesh: MeshHandle | null) => editor.document.setBoolPair({ source: mesh }),
    boolOp: m.boolOp,
    setBoolOp: (boolOp: BooleanOperation) => cmd.patch({ boolOp }),
    keepOriginals: m.keepOriginals,
    setKeepOriginals: (keepOriginals: boolean) => cmd.patch({ keepOriginals }),
    targetItem,
    sourceItem,
    cutAxis: m.cutAxis,
    setCutAxis: (cutAxis: CutAxis) => cmd.patch({ cutAxis }),
    cutCustomNormal: m.cutCustomNormal,
    setCutNormalComponent,
    cutOffset: m.cutOffset,
    setCutOffset,
    cutCap: m.cutCap,
    setCutCap: (cutCap: boolean) => cmd.patch({ cutCap }),
    cutKeepSide: m.cutKeepSide,
    setCutKeepSide: (cutKeepSide: CutKeepSide) => cmd.patch({ cutKeepSide }),
    cutBounds,
    offsetAlgorithm: m.offsetAlgorithm,
    setOffsetAlgorithm: (offsetAlgorithm: OffsetModeAlgorithm) => cmd.patch({ offsetAlgorithm }),
    offsetDistance: m.offsetDistance,
    setOffsetDistance: (offsetDistance: number) => cmd.patch({ offsetDistance }),
    offsetVoxelSize: m.offsetVoxelSize,
    setOffsetVoxelInput,
    shellThickness: m.shellThickness,
    setShellThickness: (shellThickness: number) => cmd.patch({ shellThickness }),
    lockBoundaries: m.simplifyPreserveBoundary,
    setLockBoundaries: (simplifyPreserveBoundary: boolean) => cmd.patch({ simplifyPreserveBoundary }),
    simplifyRatio,
    setSimplifyPercent,
    simplifyTarget,
    setSimplifyTarget: (target: number) => cmd.patch({ simplifyTarget: target }),
    simplifyUseRatio,
    setSimplifyUseRatio,
    simplifyCount,
    subdivideLevels: m.subdivideIterations,
    setSubdivideLevels: (subdivideIterations: number) => cmd.patch({ subdivideIterations }),
    liveTris,
    busy,
    report: m.report,
    canBoolean,
    canCut,
    canOffset,
    canShell,
    canSimplify,
    canSubdivide,
    runBoolean,
    runCut,
    runOffset: runOffsetOp,
    runShell: runShellOp,
    runSimplify: runSimplifyOp,
    runSubdivide: runSubdivideOp,
  };
}
