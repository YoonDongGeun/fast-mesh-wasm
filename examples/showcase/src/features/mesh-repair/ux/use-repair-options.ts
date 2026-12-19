// The repair panel's op parameters, shared by the per-op buttons, Auto
// repair and Selective heal so they never disagree: weld tolerance,
// component cutoff, the Fill holes size limit and fairing, continuity fill,
// the Auto repair preset and self-intersection modes, the arc bridge ranges
// and the bridge loop size; and how their number fields parse.
import type { AutoRepairPreset, FillContinuity, SelfIntersectionMode } from "fast-mesh-wasm";
import { useState } from "react";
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
  const [weldTolerance, setWeldTolerance] = useState(DEFAULT_REPAIR_OPTIONS.weldTolerance);
  const [minTriangles, setMinTriangles] = useState(DEFAULT_REPAIR_OPTIONS.minTriangles);
  const [maxEdges, setMaxEdges] = useState(DEFAULT_REPAIR_OPTIONS.maxEdges);
  const [fair, setFair] = useState(DEFAULT_REPAIR_OPTIONS.fair);
  const [continuity, setContinuity] = useState<FillContinuity>(DEFAULT_REPAIR_OPTIONS.continuity);
  const [refinePatch, setRefinePatch] = useState(DEFAULT_REPAIR_OPTIONS.refinePatch);
  const [detectIslands, setDetectIslands] = useState(DEFAULT_REPAIR_OPTIONS.detectIslands);
  const [preset, setPreset] = useState<AutoRepairPreset>(DEFAULT_REPAIR_OPTIONS.preset);
  const [siOverride, setSiOverride] = useState<SelfIntersectionMode | "auto">(DEFAULT_REPAIR_OPTIONS.siOverride);
  const [healSiMode, setHealSiMode] = useState<SelfIntersectionMode>(DEFAULT_REPAIR_OPTIONS.healSiMode);
  const [siVoxelSize, setSiVoxelSize] = useState(DEFAULT_REPAIR_OPTIONS.siVoxelSize);
  const [arcAStart, setArcAStart] = useState(DEFAULT_REPAIR_OPTIONS.arcAStart);
  const [arcAEnd, setArcAEnd] = useState(DEFAULT_REPAIR_OPTIONS.arcAEnd);
  const [arcBStart, setArcBStart] = useState(DEFAULT_REPAIR_OPTIONS.arcBStart);
  const [arcBEnd, setArcBEnd] = useState(DEFAULT_REPAIR_OPTIONS.arcBEnd);
  const [partialTwist, setPartialTwist] = useState(DEFAULT_REPAIR_OPTIONS.partialTwist);
  const [partialSubdiv, setPartialSubdiv] = useState(DEFAULT_REPAIR_OPTIONS.partialSubdiv);
  const [loopMax, setLoopMax] = useState(DEFAULT_REPAIR_OPTIONS.loopMax);
  return {
    weldTolerance,
    setWeldTolerance,
    minTriangles,
    setMinTriangles,
    maxEdges,
    setMaxEdges,
    fair,
    setFair,
    continuity,
    setContinuity,
    refinePatch,
    setRefinePatch,
    detectIslands,
    setDetectIslands,
    preset,
    setPreset,
    siOverride,
    setSiOverride,
    healSiMode,
    setHealSiMode,
    siVoxelSize,
    setSiVoxelSize,
    arcAStart,
    setArcAStart,
    arcAEnd,
    setArcAEnd,
    arcBStart,
    setArcBStart,
    arcBEnd,
    setArcBEnd,
    partialTwist,
    setPartialTwist,
    partialSubdiv,
    setPartialSubdiv,
    loopMax,
    setLoopMax,
  };
}

export type RepairOptions = ReturnType<typeof useRepairOptions>;
