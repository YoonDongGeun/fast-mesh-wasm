// Pure state-transition helpers for the ViewPrefs domain slice:
// theme, sidebars, wireframe/diagnostic shading, camera projection & view requests,
// scale indicator, axis basis, heatmap display sliders, units/import scale,
// decimate-on-load, simple mode, and settings persistence helpers.
import {
  clampSidebarWidth,
  type PersistedSnapshot,
  settingsFromSnapshot,
  type ShowcaseSettings,
} from "../../shared/ux/settings";
import { NO_IMPORT_SCALE } from "../../shared/ux/units";
import type {
  AppSnapshot,
  CameraDirectionRequest,
  CameraPreset,
  CameraPresetRequest,
  CameraStep,
  CameraStepRequest,
  DiagnosticShadingMode,
  ViewPrefsSlice,
} from "./types";

export function createInitialViewPrefsSlice(initial: ShowcaseSettings): ViewPrefsSlice {
  return {
    theme: initial.theme,
    leftVisible: initial.leftVisible,
    rightVisible: initial.rightVisible,
    leftWidth: initial.leftWidth,
    rightWidth: initial.rightWidth,
    wireframe: initial.wireframe,
    shadingMode: "smooth",
    creaseAngleDeg: 35,
    gizmoMode: "translate",
    focusRequest: null,
    resetViewTick: 0,
    cameraProjection: initial.cameraProjection,
    cameraPresetRequest: null,
    cameraDirectionRequest: null,
    cameraStepRequest: null,
    scaleIndicator: initial.scaleIndicator,
    showAxisBasis: initial.showAxisBasis,
    edgeSoftness: initial.edgeSoftness,
    heatmapParams: initial.heatmap === null ? null : { ...initial.heatmap },
    heatmapFast: initial.heatmapFast,
    units: initial.defaultUnits,
    defaultUnits: initial.defaultUnits,
    importScale: NO_IMPORT_SCALE,
    decimateOnLoad: initial.decimateOnLoad,
    simpleMode: false,
  };
}

/**
 * Projects a persisted `ShowcaseSettings` document onto the corresponding
 * `AppSnapshot` patch (used by `AppState` construction and `resetDisplaySettings`).
 */
export function applySettings(settings: ShowcaseSettings): Partial<AppSnapshot> {
  return {
    theme: settings.theme,
    leftVisible: settings.leftVisible,
    rightVisible: settings.rightVisible,
    leftWidth: settings.leftWidth,
    rightWidth: settings.rightWidth,
    wireframe: settings.wireframe,
    edgeSoftness: settings.edgeSoftness,
    repairOverlays: { ...settings.repairOverlays },
    collisionMode: settings.collisionMode,
    heatmapParams: settings.heatmap === null ? null : { ...settings.heatmap },
    heatmapFast: settings.heatmapFast,
    decimateOnLoad: settings.decimateOnLoad,
    sculptRemesh: settings.sculptEvenOut,
    sculptLiveRemesh: settings.sculptLiveRemesh,
    sculptDyntopo: settings.sculptDyntopo,
    sculptDyntopoMode: settings.sculptDyntopoMode,
    sculptDyntopoDetail: settings.sculptDyntopoDetail,
    maskRadius: settings.maskRadius,
    sculptMethods: { ...settings.sculptMethods },
    sculptGrabPoisson: settings.sculptGrabPoisson,
    sculptFilter: { ...settings.sculptFilter },
    sculptSymmetry: { ...settings.sculptSymmetry },
    units: settings.defaultUnits,
    defaultUnits: settings.defaultUnits,
    importScale: NO_IMPORT_SCALE,
    shadingMode: "smooth",
    creaseAngleDeg: 35,
    healerOverlays: { selfIntersections: true, inverted: true, slivers: true },
    sculptPinToActive: false,
    cameraProjection: settings.cameraProjection,
    scaleIndicator: settings.scaleIndicator,
    showAxisBasis: settings.showAxisBasis,
    buildPlate: { ...settings.buildPlate },
  };
}

/** Collects the persisted display settings from an `AppSnapshot` (or compatible subset). */
export function settingsSnapshot(snap: PersistedSnapshot): ShowcaseSettings {
  return settingsFromSnapshot(snap);
}

export function wireframePatch(
  on: boolean,
  currentShadingMode: DiagnosticShadingMode,
): Partial<Pick<ViewPrefsSlice, "wireframe" | "shadingMode">> {
  return {
    wireframe: on,
    ...(on === false && currentShadingMode === "wireframeShaded" ? { shadingMode: "smooth" } : {}),
  };
}

export function clampCreaseAngleDeg(deg: number): number | null {
  if (!Number.isFinite(deg)) {
    return null;
  }
  return Math.min(175, Math.max(5, deg));
}

export function nextCameraPresetRequest(
  prev: CameraPresetRequest | null,
  preset: CameraPreset,
): CameraPresetRequest {
  return { preset, n: (prev?.n ?? 0) + 1 };
}

export function nextCameraDirectionRequest(
  prev: CameraDirectionRequest | null,
  dir: readonly [number, number, number],
  up: readonly [number, number, number],
): CameraDirectionRequest {
  return { dir: [...dir], up: [...up], n: (prev?.n ?? 0) + 1 };
}

export function nextCameraStepRequest(
  prev: CameraStepRequest | null,
  step: CameraStep,
): CameraStepRequest {
  return { ...step, n: (prev?.n ?? 0) + 1 };
}

export { clampSidebarWidth };
