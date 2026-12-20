// The Sculpt & Deform inspector card's state and actions: the mesh it
// targets (the armed brush's, else the mask's, else the selection), the
// dyntopo detail readout, the dyntopo pass over the stroke region, and
// disarming the brush and mask paint.
import type { DyntopoMode, MeshHandle } from "fast-mesh-wasm";
import { useScene } from "fast-mesh-wasm/react";
import { useDocument, useEditor, useToolState, useView } from "../../editor-core/react";
import { applyDyntopoRoi } from "../../features/sculpt/ux/sculpt";
import { formatLength, type LengthUnit } from "../../shared/ux/units";

/** The shading modes the card offers while sculpting. */
export const SCULPT_SHADING_MODES = ["smooth", "matcap", "wireframeShaded", "backfaceWarning"] as const;

/**
 * The dyntopo detail readout: a percentage in brush-relative mode (the
 * target edge length follows the brush radius), else the length it sets on
 * a mesh of `meshRadius`.
 */
export function dyntopoDetailLabel(mode: DyntopoMode, detail: number, meshRadius: number, units: LengthUnit): string {
  return mode === "brush-relative" ? `${Math.round(detail * 100)}%` : formatLength(detail * meshRadius, units);
}

export function useSculptInspector(selection: MeshHandle | null) {
  const { toolState, workspace } = useEditor();
  const store = useScene();
  const sculpt = useToolState((s) => s.sculpt);
  const maskPaint = useToolState((s) => s.maskPaint);
  const mask = useToolState((s) => s.sculptMask);
  const brushPick = useToolState((s) => s.brushPick);
  const pinToActive = useToolState((s) => s.sculptPinToActive);
  const liveRemesh = useToolState((s) => s.sculptLiveRemesh);
  const remesh = useToolState((s) => s.sculptRemesh);
  const dyntopo = useToolState((s) => s.sculptDyntopo);
  const dyntopoMode = useToolState((s) => s.sculptDyntopoMode);
  const dyntopoDetail = useToolState((s) => s.sculptDyntopoDetail);
  const symmetry = useToolState((s) => s.sculptSymmetry);
  const shadingMode = useView((s) => s.shadingMode);
  const units = useView((s) => s.units);
  const items = useDocument((s) => s.items);
  const targetMesh = sculpt?.mesh ?? mask?.mesh ?? selection;
  const targetItem = targetMesh === null ? null : (items.find((i) => i.mesh === targetMesh) ?? null);
  const targetRadius = targetItem?.radius ?? 1;

  /** Subdivides and cleans the dyntopo region on the target (no-op without one). */
  const applyDyntopo = () => {
    if (targetItem === null) {
      return;
    }
    void applyDyntopoRoi({
      scene: store.scene,
      store,
      target: targetItem,
      brushPick,
      mask,
      mode: dyntopoMode,
      detail: dyntopoDetail,
      brushRadius: sculpt?.radius ?? targetItem.radius * 0.25,
    });
  };

  const disarm = () => {
    toolState.setSculpt(null);
    toolState.setMaskPaint(false);
  };

  const exitToSelect = () => {
    toolState.setSculpt(null);
    toolState.setMaskPaint(false);
    workspace.setActiveTab("select");
  };

  return {
    sculpt,
    maskPaint,
    pinToActive,
    liveRemesh,
    remesh,
    dyntopo,
    dyntopoMode,
    dyntopoDetail,
    detailLabel: dyntopoDetailLabel(dyntopoMode, dyntopoDetail, targetRadius, units),
    symmetry,
    shadingMode,
    targetItem,
    applyDyntopo,
    disarm,
    exitToSelect,
  };
}
