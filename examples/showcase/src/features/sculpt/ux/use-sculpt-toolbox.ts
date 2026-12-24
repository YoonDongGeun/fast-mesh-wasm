// The sculpt toolbox's behaviour: the brush picker table, the mesh it targets,
// the brush state it keeps (tool, radius, per-tool strength, falloff) and arms
// the sculpt brush with live, the per-brush method pickers, the Dyntopo ROI
// remesh, and the mask group's paint toggle, invert and stale clear. One
// pointer owner: arming a brush disarms the mask paint and vice versa.
import type { GrabMethod, InflateMethod, MeshHandle, SmoothMethod, TwistMethod } from "fast-mesh-wasm";
import { useScene, useSelection, useStoreSelector } from "fast-mesh-wasm/react";
import { meshState } from "fast-mesh-wasm/store";
import { useEffect, useMemo, useRef, useState } from "react";
import { inspect } from "../../../editor-core/state/readouts";
import { useCommandRunner, useDocument, useEditor, useToolState, useView } from "../../../editor-core/react";
import type { EditorTools } from "../../../editor-core/state/editor-tools";
import type { SculptFilterSettings, SculptMethods, SculptSymmetrySettings } from "../../../shared/ux/settings";
import {
  applyDyntopoRoi,
  checkMask,
  DEFAULT_STRENGTHS,
  GRAB_METHOD_OPTIONS,
  INFLATE_METHOD_OPTIONS,
  invertMaskIds,
  sculptBrush,
  SMOOTH_METHOD_OPTIONS,
  type BrushId,
  TWIST_METHOD_OPTIONS,
} from "./sculpt";
import { resolveTargetFromEligible } from "./sculpt-target";

/** The brush picker's buttons, in toolbox order. */
export const SCULPT_TOOLS: { tool: BrushId; label: string; title: string }[] = [
  { tool: "inflate", label: "Inflate", title: "Puff the surface up along its normals" },
  { tool: "deflate", label: "Deflate", title: "Shrink the surface back along its normals" },
  { tool: "smooth", label: "Smooth", title: "Relax the surface toward its neighbours" },
  { tool: "grab", label: "Grab", title: "Drag the surface along with the pointer" },
  { tool: "flatten", label: "Flatten", title: "Project peaks and valleys toward the brush plane" },
  { tool: "scrape", label: "Scrape", title: "Shave convex peaks down to the brush plane" },
  { tool: "fill", label: "Fill", title: "Lift concave valleys up to the brush plane" },
  { tool: "crease", label: "Crease", title: "Carve a sharp groove while pinching vertices inward" },
  { tool: "pinch", label: "Pinch", title: "Draw vertices radially toward the brush center" },
  { tool: "clay", label: "Clay", title: "Build flat-topped round clay dabs" },
  { tool: "clayStrips", label: "Strips", title: "Lay oriented square clay strips along the stroke" },
  { tool: "twist", label: "Twist", title: "Swirl vertices around the brush normal" },
];

/** A slider readout, to three significant digits. */
export const formatReadout = (v: number): string => String(Number(v.toPrecision(3)));

/** The method picker for `tool`'s brush kernel, or null when the brush has one kernel. */
export function methodConfigFor(
  tool: BrushId,
  methods: SculptMethods,
  toolState: Pick<EditorTools, "setSculptMethods">,
): {
  value: string;
  options: readonly { value: string; label: string; description: string }[];
  description: string;
  onChange: (next: string) => void;
} | null {
  if (tool === "inflate" || tool === "deflate") {
    const desc = INFLATE_METHOD_OPTIONS.find((o) => o.value === methods.inflate)?.description ?? "";
    return {
      value: methods.inflate,
      options: INFLATE_METHOD_OPTIONS,
      description: desc,
      onChange: (next) => toolState.setSculptMethods({ inflate: next as InflateMethod }),
    };
  }
  if (tool === "smooth") {
    const desc = SMOOTH_METHOD_OPTIONS.find((o) => o.value === methods.smooth)?.description ?? "";
    return {
      value: methods.smooth,
      options: SMOOTH_METHOD_OPTIONS,
      description: desc,
      onChange: (next) => toolState.setSculptMethods({ smooth: next as SmoothMethod }),
    };
  }
  if (tool === "grab") {
    const desc = GRAB_METHOD_OPTIONS.find((o) => o.value === methods.grab)?.description ?? "";
    return {
      value: methods.grab,
      options: GRAB_METHOD_OPTIONS,
      description: desc,
      onChange: (next) => toolState.setSculptMethods({ grab: next as GrabMethod }),
    };
  }
  if (tool === "twist") {
    const desc = TWIST_METHOD_OPTIONS.find((o) => o.value === methods.twist)?.description ?? "";
    return {
      value: methods.twist,
      options: TWIST_METHOD_OPTIONS,
      description: desc,
      onChange: (next) => toolState.setSculptMethods({ twist: next as TwistMethod }),
    };
  }
  return null;
}

/** Arms (or steers) the sculpt brush for `tool` (see `sculptBrush`). */
export function armSculptBrush(
  toolState: Pick<EditorTools, "setSculpt">,
  mesh: MeshHandle,
  tool: BrushId,
  radius: number,
  strength: number,
  falloff: "linear" | "smooth",
  extras: {
    methods: SculptMethods;
    grabPoisson: number;
    filter: SculptFilterSettings;
    symmetry: SculptSymmetrySettings;
  },
): void {
  toolState.setSculpt(sculptBrush(tool, mesh, radius, strength, falloff, extras));
}

/**
 * The toolbox's state and actions. `selectionProp` overrides the store's
 * selection when given. `eligibleItems` is empty when nothing can be sculpted.
 */
export function useSculptToolbox(selectionProp: MeshHandle | null | undefined) {
  const { runner, toolState } = useEditor();
  const { busy } = useCommandRunner();
  const store = useScene();
  const [storeSelection] = useSelection();
  const selection = selectionProp !== undefined ? selectionProp : storeSelection;
  const items = useDocument((s) => s.items);
  const sculpt = useToolState((s) => s.sculpt);
  const mask = useToolState((s) => s.sculptMask);
  const brushPick = useToolState((s) => s.brushPick);
  const pinToActive = useToolState((s) => s.sculptPinToActive);
  const remesh = useToolState((s) => s.sculptRemesh);
  const liveRemesh = useToolState((s) => s.sculptLiveRemesh);
  const dyntopo = useToolState((s) => s.sculptDyntopo);
  const dyntopoMode = useToolState((s) => s.sculptDyntopoMode);
  const dyntopoDetail = useToolState((s) => s.sculptDyntopoDetail);
  const methods = useToolState((s) => s.sculptMethods);
  const grabPoisson = useToolState((s) => s.sculptGrabPoisson);
  const filter = useToolState((s) => s.sculptFilter);
  const symmetry = useToolState((s) => s.sculptSymmetry);
  const units = useView((s) => s.units);
  const visMask = useStoreSelector((s) =>
    items.map((i) => (!i.locked && meshState(s, i.mesh).desired.visible ? "1" : "0")).join(""),
  );
  const eligibleItems = useMemo(
    () => items.filter((_, idx) => visMask[idx] === "1"),
    [items, visMask],
  );
  const preferredCurrent = sculpt?.mesh ?? mask?.mesh ?? null;
  const targetItem = useMemo(
    () => resolveTargetFromEligible(eligibleItems, selection, preferredCurrent, pinToActive),
    [eligibleItems, selection, preferredCurrent, pinToActive],
  );
  const targetMesh = targetItem?.mesh ?? null;
  const [tool, setTool] = useState<BrushId>(() => sculpt?.tool ?? "inflate");
  const [radius, setRadius] = useState(0.25);
  const [strengths, setStrengths] = useState<Record<BrushId, number>>(DEFAULT_STRENGTHS);
  const [falloff, setFalloff] = useState<"linear" | "smooth">("smooth");
  const armed = sculpt !== null && targetMesh !== null && sculpt.mesh === targetMesh;
  const activeTool = armed && sculpt.tool !== undefined ? sculpt.tool : tool;
  const lastTargetMeshRef = useRef<MeshHandle | null>(null);
  const pushedRadiusRef = useRef<number>(radius);

  useEffect(() => {
    if (armed && sculpt.tool !== undefined && sculpt.tool !== tool) {
      setTool(sculpt.tool);
    }
  }, [armed, sculpt?.tool, tool]);

  // Sync external radius changes (e.g. Ctrl+Scroll wheel resize on canvas).
  useEffect(() => {
    if (armed && sculpt && Math.abs(sculpt.radius - pushedRadiusRef.current) > 1e-6) {
      pushedRadiusRef.current = sculpt.radius;
      setRadius(sculpt.radius);
    }
  }, [armed, sculpt?.radius]);

  // If all eligible meshes disappear (hidden/locked/removed), disarm sculpting.
  useEffect(() => {
    if (targetMesh === null && sculpt !== null) {
      toolState.setSculpt(null);
    }
  }, [toolState, targetMesh, sculpt]);

  // The radius follows the target mesh (adopting hover-scaled radius if already armed there).
  useEffect(() => {
    if (targetItem === null) {
      lastTargetMeshRef.current = null;
      return;
    }
    if (lastTargetMeshRef.current !== targetItem.mesh) {
      lastTargetMeshRef.current = targetItem.mesh;
      if (sculpt !== null && sculpt.mesh === targetItem.mesh) {
        pushedRadiusRef.current = sculpt.radius;
        setRadius(sculpt.radius);
        return;
      }
      const nextR = targetItem.radius / 4;
      pushedRadiusRef.current = nextR;
      setRadius(nextR);
    }
  }, [targetItem?.mesh, targetItem?.radius, sculpt]);

  // While armed, the toolbox drives the sculpt brush live (sliders and pickers
  // stay adjustable mid-stroke).
  useEffect(() => {
    if (armed && targetMesh !== null) {
      pushedRadiusRef.current = radius;
      armSculptBrush(toolState, targetMesh, activeTool, radius, strengths[activeTool], falloff, {
        methods,
        grabPoisson,
        filter,
        symmetry,
      });
    }
  }, [toolState, armed, targetMesh, activeTool, radius, strengths, falloff, methods, grabPoisson, filter, symmetry]);

  /** Arms `next` on the target, or disarms it when it is the armed tool. */
  const pickTool = (next: BrushId) => {
    if (armed && activeTool === next) {
      toolState.setSculpt(null);
      return;
    }
    if (targetMesh === null) {
      return;
    }
    setTool(next);
    // One pointer owner: sculpting disarms the mask paint.
    toolState.setMaskPaint(false);
    pushedRadiusRef.current = radius;
    armSculptBrush(toolState, targetMesh, next, radius, strengths[next], falloff, {
      methods,
      grabPoisson,
      filter,
      symmetry,
    });
  };

  /** Resets brush size/strength/falloff/topology/filter/symmetry to safe clean defaults. */
  const resetDefaults = () => {
    const defaultR = targetItem ? targetItem.radius / 4 : 0.25;
    pushedRadiusRef.current = defaultR;
    setRadius(defaultR);
    setStrengths({ ...DEFAULT_STRENGTHS });
    setFalloff("smooth");
    toolState.setSculptDyntopo(false);
    toolState.setSculptLiveRemesh(false);
    toolState.setSculptRemesh(false);
    toolState.setSculptMethods({ inflate: "averageNormal" });
    toolState.setSculptFilter({ kind: "none", threshold: 0.05, contrast: 0.5, maxAngleDeg: 45 });
    toolState.setSculptSymmetry({ x: false, y: false, z: false });
  };

  /** Sets the active tool's strength. */
  const setStrength = (value: number) => setStrengths({ ...strengths, [activeTool]: value });

  /** Cleans and subdivides the Dyntopo ROI around the brush center, or the mesh center. */
  const remeshRoi = () => {
    if (targetItem === null) {
      return;
    }
    void runner.run({ label: "Remesh ROI", detail: targetItem.name }, () =>
      applyDyntopoRoi({
        scene: store.scene,
        target: targetItem,
        brushPick,
        mask,
        mode: dyntopoMode,
        detail: dyntopoDetail,
        brushRadius: radius,
      }),
    );
  };

  return {
    eligibleItems,
    targetItem,
    targetMesh,
    armed,
    activeTool,
    radius,
    setRadius,
    strengths,
    setStrength,
    falloff,
    setFalloff,
    pinToActive,
    remesh,
    liveRemesh,
    dyntopo,
    dyntopoMode,
    dyntopoDetail,
    methods,
    grabPoisson,
    filter,
    symmetry,
    units,
    pickTool,
    resetDefaults,
    canRemeshRoi: targetItem !== null && !busy,
    remeshRoi,
  };
}

/**
 * The mask group's state and actions on `targetMesh`; the paint radius
 * follows `radius`, the target mesh's, like the sculpt radius.
 */
export function useMaskTools(targetMesh: MeshHandle | null, radius: number) {
  const { toolState } = useEditor();
  const store = useScene();
  const mask = useToolState((s) => s.sculptMask);
  const painting = useToolState((s) => s.maskPaint);
  const maskRadius = useToolState((s) => s.maskRadius);
  const notice = useToolState((s) => s.sculptMaskNotice);
  const shown = useToolState((s) => s.sculptMaskShown);
  const units = useView((s) => s.units);
  // The paint radius follows the mesh, like the sculpt radius.
  useEffect(() => {
    toolState.setMaskRadius(radius / 4);
  }, [toolState, radius]);

  /** Clears a mask its mesh outlived: loud, with the notice, never silent. */
  const staleClear = () => {
    toolState.setSculptMask(null);
    toolState.setSculptMaskNotice("The mask went stale after a topology edit and was cleared — repaint it.");
    inspect.sculpt.maskStale++;
  };

  /** Protects everything outside the mask instead, in place over the mirrored views. */
  const onInvert = () => {
    if (mask === null || targetMesh === null || mask.mesh !== targetMesh) {
      return;
    }
    try {
      const v = store.scene.views(targetMesh);
      const slots = v.positions().length / 3;
      checkMask(mask, targetMesh, v.indices(), slots);
      toolState.setSculptMask({ mesh: targetMesh, vertices: invertMaskIds(mask.vertices, v.indices(), slots), slots });
    } catch {
      // Removed meanwhile, or stale: a stale mask never silently reinterprets.
      staleClear();
    }
  };

  /** Turns mask painting on or off on the target. */
  const togglePaint = () => {
    if (targetMesh === null) {
      return;
    }
    const on = !painting;
    if (on) {
      // One pointer owner: mask painting disarms the sculpt brush.
      toolState.setSculpt(null);
    }
    toolState.setMaskPaint(on);
  };

  return { mask, painting, maskRadius, notice, shown, units, onInvert, togglePaint };
}
