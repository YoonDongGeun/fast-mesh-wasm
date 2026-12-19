// The repair panel's op parameters, backed by `editor.commands.repair.state`
// so the per-op buttons, Auto repair, Selective heal, and headless callers
// never disagree.
import type { AutoRepairPreset, FillContinuity, SelfIntersectionMode } from "fast-mesh-wasm";
import { useEditor, useEditorStore } from "../../../editor-core/react";
import {
  AUTO_REPAIR_ANY_SIZE,
  buildAutoRepairRequest,
  DEFAULT_REPAIR_OPTIONS,
  formatRepairOpReport,
  type RepairOptionsSnapshot,
  voxelSizeField,
  wholeAtLeast,
  wholeNumber,
} from "../../../shared/domain/repair-options";

export {
  AUTO_REPAIR_ANY_SIZE,
  buildAutoRepairRequest,
  DEFAULT_REPAIR_OPTIONS,
  formatRepairOpReport,
  type RepairOptionsSnapshot,
  voxelSizeField,
  wholeAtLeast,
  wholeNumber,
};

/** "Any size" for Fill holes (an empty field): the op needs a bound (or a list of loops). */
export const ANY_SIZE = AUTO_REPAIR_ANY_SIZE;

export function useRepairOptions() {
  const editor = useEditor();
  const cmd = editor.commands.repair;
  const s = useEditorStore(cmd.state, (snap) => snap);
  return {
    weldTolerance: s.weldTolerance,
    setWeldTolerance: (weldTolerance: number) => cmd.patch({ weldTolerance }),
    minTriangles: s.minTriangles,
    setMinTriangles: (minTriangles: number) => cmd.patch({ minTriangles }),
    maxEdges: s.maxEdges,
    setMaxEdges: (maxEdges: number) => cmd.patch({ maxEdges }),
    fair: s.fair,
    setFair: (fair: boolean) => cmd.patch({ fair }),
    continuity: s.continuity,
    setContinuity: (continuity: FillContinuity) => cmd.patch({ continuity }),
    refinePatch: s.refinePatch,
    setRefinePatch: (refinePatch: boolean) => cmd.patch({ refinePatch }),
    detectIslands: s.detectIslands,
    setDetectIslands: (detectIslands: boolean) => cmd.patch({ detectIslands }),
    preset: s.preset,
    setPreset: (preset: AutoRepairPreset) => cmd.patch({ preset }),
    siOverride: s.siOverride,
    setSiOverride: (siOverride: SelfIntersectionMode | "auto") => cmd.patch({ siOverride }),
    healSiMode: s.healSiMode,
    setHealSiMode: (healSiMode: SelfIntersectionMode) => cmd.patch({ healSiMode }),
    siVoxelSize: s.siVoxelSize,
    setSiVoxelSize: (siVoxelSize: string) => cmd.patch({ siVoxelSize }),
    arcAStart: s.arcAStart,
    setArcAStart: (arcAStart: number) => cmd.patch({ arcAStart }),
    arcAEnd: s.arcAEnd,
    setArcAEnd: (arcAEnd: number) => cmd.patch({ arcAEnd }),
    arcBStart: s.arcBStart,
    setArcBStart: (arcBStart: number) => cmd.patch({ arcBStart }),
    arcBEnd: s.arcBEnd,
    setArcBEnd: (arcBEnd: number) => cmd.patch({ arcBEnd }),
    partialTwist: s.partialTwist,
    setPartialTwist: (partialTwist: number) => cmd.patch({ partialTwist }),
    partialSubdiv: s.partialSubdiv,
    setPartialSubdiv: (partialSubdiv: number) => cmd.patch({ partialSubdiv }),
    loopMax: s.loopMax,
    setLoopMax: (loopMax: number) => cmd.patch({ loopMax }),
  };
}

export type RepairOptions = ReturnType<typeof useRepairOptions>;
