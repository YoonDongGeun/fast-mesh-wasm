// Independent external store for viewport & display preferences:
// theme, sidebars, wireframe/shading, gizmo mode, camera requests,
// scale indicator, axis basis, heatmap display sliders, units, decimate-on-load,
// simple mode, and build plate.
import type { MeshHandle } from "fast-mesh-wasm";
import { type BuildPlate, DEFAULT_BUILD_PLATE } from "../../features/build-plate/ux/plate";
import {
  defaultSettings,
  type ScaleIndicator,
  type ShowcaseSettings,
  type ShowcaseTheme,
} from "../../shared/ux/settings";
import { type ImportScale, type LengthUnit, NO_IMPORT_SCALE } from "../../shared/ux/units";
import { ExternalStore, useStoreSlice } from "./external-store";
import type {
  CameraPreset,
  CameraProjection,
  CameraStep,
  DiagnosticShadingMode,
  FocusRequest,
  GizmoMode,
  HeatmapParams,
  ViewPrefsSlice,
} from "./types";
import {
  clampCreaseAngleDeg,
  clampSidebarWidth,
  createInitialViewPrefsSlice,
  nextCameraDirectionRequest,
  nextCameraPresetRequest,
  nextCameraStepRequest,
  wireframePatch,
} from "./view-prefs-slice";

export interface ViewStateSnapshot extends ViewPrefsSlice {
  readonly buildPlate: BuildPlate;
}

export function createInitialViewState(initial: ShowcaseSettings = defaultSettings()): ViewStateSnapshot {
  return {
    ...createInitialViewPrefsSlice(initial),
    buildPlate: { ...DEFAULT_BUILD_PLATE, ...initial.buildPlate },
  };
}

export class ViewState extends ExternalStore<ViewStateSnapshot> {
  constructor(initial: ShowcaseSettings = defaultSettings()) {
    super(createInitialViewState(initial));
  }

  /** Sets the heatmap's boundary softness (a display setting: not undoable). */
  setEdgeSoftness(width: number): void {
    this.patch({ edgeSoftness: width });
  }

  /** Draws every mesh wireframed or solid (a display setting: not undoable). */
  setWireframe(on: boolean): void {
    this.patch(wireframePatch(on, this.getSnapshot().shadingMode));
  }

  /** Sets the viewport diagnostic shading mode (#232). */
  setShadingMode(shadingMode: DiagnosticShadingMode): void {
    this.patch({ shadingMode });
  }

  /** Sets the dihedral crease threshold (degrees) for Auto-Crease shading (#232). */
  setCreaseAngleDeg(deg: number): void {
    const clamped = clampCreaseAngleDeg(deg);
    if (clamped !== null) {
      this.patch({ creaseAngleDeg: clamped });
    }
  }

  /** Sets the active TransformControls gizmo mode ("translate" | "rotate" | "scale"). */
  setGizmoMode(gizmoMode: GizmoMode): void {
    if (this.getSnapshot().gizmoMode !== gizmoMode) {
      this.patch({ gizmoMode });
    }
  }

  /** Requests the viewport camera to focus a mesh or world bounding box. */
  requestFocus(
    mesh: MeshHandle | null,
    dir?: readonly [number, number, number],
    box?: { center: readonly [number, number, number]; radius: number },
  ): void {
    const n = (this.getSnapshot().focusRequest?.n ?? 0) + 1;
    const req: FocusRequest = { mesh, n };
    if (dir !== undefined) {
      req.dir = dir;
    }
    if (box !== undefined) {
      req.box = box;
    }
    this.patch({ focusRequest: req });
  }

  /** Triggers a viewport camera reset-view transition. */
  requestResetView(): void {
    this.patch({ resetViewTick: this.getSnapshot().resetViewTick + 1 });
  }

  /** Switches the viewport camera projection mode (#195). */
  setCameraProjection(cameraProjection: CameraProjection): void {
    if (this.getSnapshot().cameraProjection !== cameraProjection) {
      this.patch({ cameraProjection });
    }
  }

  /** Toggles between Perspective and Orthographic projection (#195). */
  toggleCameraProjection(): CameraProjection {
    const next: CameraProjection =
      this.getSnapshot().cameraProjection === "perspective" ? "orthographic" : "perspective";
    this.patch({ cameraProjection: next });
    return next;
  }

  /** Requests the viewport to frame the scene from a standard camera preset (#195). */
  requestCameraPreset(preset: CameraPreset): void {
    this.patch({ cameraPresetRequest: nextCameraPresetRequest(this.getSnapshot().cameraPresetRequest, preset) });
  }

  /** Requests the viewport to orbit/snap along an arbitrary ViewCube direction (#232). */
  requestCameraDirection(dir: readonly [number, number, number], up: readonly [number, number, number]): void {
    this.patch({
      cameraDirectionRequest: nextCameraDirectionRequest(this.getSnapshot().cameraDirectionRequest, dir, up),
    });
  }

  /** Requests a navigation cube arrow step: an orbit or a roll of the view (#255). */
  requestCameraStep(step: CameraStep): void {
    this.patch({ cameraStepRequest: nextCameraStepRequest(this.getSnapshot().cameraStepRequest, step) });
  }

  /** Sets the viewport's scale indicator (#255). */
  setScaleIndicator(scaleIndicator: ScaleIndicator): void {
    this.patch({ scaleIndicator });
  }

  /** Shows or hides the XYZ axis basis (#255). */
  setShowAxisBasis(showAxisBasis: boolean): void {
    this.patch({ showAxisBasis });
  }

  /** Whether heavy loads are decimated on load. */
  setDecimateOnLoad(on: boolean): void {
    this.patch({ decimateOnLoad: on });
  }

  /** Sets the app theme. */
  setTheme(theme: ShowcaseTheme): void {
    this.patch({ theme });
  }

  /** Shows or hides the left sidebar. */
  setLeftVisible(visible: boolean): void {
    this.patch({ leftVisible: visible });
  }

  /** Shows or hides the right sidebar. */
  setRightVisible(visible: boolean): void {
    this.patch({ rightVisible: visible });
  }

  /** Sets the left sidebar's width in pixels, clamped. */
  setLeftWidth(width: number): void {
    this.patch({ leftWidth: clampSidebarWidth(width) });
  }

  /** Sets the right sidebar's width in pixels, clamped. */
  setRightWidth(width: number): void {
    this.patch({ rightWidth: clampSidebarWidth(width) });
  }

  /** Sets the heatmap sliders (`null`: follow the meshes' scale). */
  setHeatmapParams(params: HeatmapParams | null): void {
    this.patch({ heatmapParams: params });
  }

  /** Sets fast heatmap mode (bounded fields). */
  setHeatmapFast(fast: boolean): void {
    this.patch({ heatmapFast: fast });
  }

  /** The display unit picked by hand: this project's, and the default from here on. */
  setUnits(units: LengthUnit): void {
    this.patch({ units, defaultUnits: units });
  }

  /** The display unit of a project just opened; `undefined` takes the default. */
  setProjectUnits(units: LengthUnit | undefined): void {
    this.patch({ units: units ?? this.getSnapshot().defaultUnits });
  }

  /** Sets what files loaded from here on are assumed to be in. */
  setImportScale(importScale: ImportScale): void {
    this.patch({ importScale });
  }

  /** Enables or disables the simplified single-strip Mesh Editor mode. */
  setSimpleMode(simpleMode: boolean): void {
    if (this.getSnapshot().simpleMode !== simpleMode) {
      this.patch({ simpleMode });
    }
  }

  /** Toggles simplified Mesh Editor mode. */
  toggleSimpleMode(): void {
    this.setSimpleMode(!this.getSnapshot().simpleMode);
  }

  /** Changes the build plate: its size, place, spacing, or whether it shows (#266). */
  setBuildPlate(patch: Partial<BuildPlate>): void {
    this.patch({ buildPlate: { ...this.getSnapshot().buildPlate, ...patch } });
  }

  /** Restores all persisted view/display settings to `settings`. */
  applyDisplaySettings(settings: ShowcaseSettings): void {
    this.patch({
      theme: settings.theme,
      leftVisible: settings.leftVisible,
      rightVisible: settings.rightVisible,
      leftWidth: settings.leftWidth,
      rightWidth: settings.rightWidth,
      wireframe: settings.wireframe,
      edgeSoftness: settings.edgeSoftness,
      heatmapParams: settings.heatmap === null ? null : { ...settings.heatmap },
      heatmapFast: settings.heatmapFast,
      decimateOnLoad: settings.decimateOnLoad,
      units: settings.defaultUnits,
      defaultUnits: settings.defaultUnits,
      importScale: NO_IMPORT_SCALE,
      shadingMode: "smooth",
      creaseAngleDeg: 35,
      cameraProjection: settings.cameraProjection,
      scaleIndicator: settings.scaleIndicator,
      showAxisBasis: settings.showAxisBasis,
      buildPlate: { ...settings.buildPlate },
    });
  }
}

export function useViewState<T>(store: ViewState, select: (snap: ViewStateSnapshot) => T): T {
  return useStoreSlice(store, select);
}
