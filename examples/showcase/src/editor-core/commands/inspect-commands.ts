// Headless inspect & metrology commands (`applySurfaceField`, `clearSurfaceField`,
// `fitPrimitive`, `alignToFittedPrimitive`, `sliceContours`, `measureSelected`)
// backed by `ExternalStore` and `CommandRunner`. Zero React, Three.js, DOM, or `features/` imports.
import type {
  ContourSlice,
  FieldHandle,
  FittedPrimitive,
  FittedPrimitiveReport,
  MeasureResult,
  MeshHandle,
  Placement,
  PrimitiveKindInput,
  Vec3,
} from "fast-mesh-wasm";
import type { CommandRunner } from "fast-mesh-wasm/editor";
import type { SceneStore } from "fast-mesh-wasm/store";
import type { AppState, Item } from "../../app/state/app-state";
import { ExternalStore } from "../../app/state/external-store";
import {
  type AppliedSurfaceField,
  applySurfaceField as applySurfaceFieldOp,
  clearAppliedSurfaceField,
  isWorkerScene,
} from "../../engine/workbench-ops";
import { samePlacement } from "../../shared/domain/placement-math";
import type { SurfaceColormap, SurfaceFieldMode, SurfaceFieldState } from "../../shared/domain/view-types";
import { worldCenter } from "../../shared/ux/mesh-center";
import type { AsyncEditorCommand, SyncEditorCommand } from "./scene-commands";

/** Narrow structural host satisfied by `Editor` (avoids circular runtime/type imports). */
export interface InspectCommandHost {
  readonly store: SceneStore;
  readonly state: AppState;
  readonly runner: CommandRunner;
  readonly lifetime: AbortSignal;
  readonly selectedMesh: MeshHandle | null;
  readonly selectedItem: Item | null;
}

/** Finite scalar summary over a surface field's vertex values. */
export interface FieldSummary {
  readonly min: number;
  readonly max: number;
  readonly mean: number;
  readonly count: number;
}

/** Snapshot exposed by `InspectCommands.state` (`ExternalStore`). */
export interface InspectCommandState {
  readonly lastFieldSummary: FieldSummary | null;
  readonly fittedPrimitive: FittedPrimitiveReport | null;
  readonly lastContours: readonly ContourSlice[] | null;
  readonly lastMeasure: MeasureResult | null;
}

export interface ApplySurfaceFieldCommandOptions {
  readonly mesh?: MeshHandle;
  readonly mode?: SurfaceFieldMode;
  readonly target?: MeshHandle | null;
  readonly map?: SurfaceColormap;
  readonly min?: number;
  readonly max?: number;
  readonly maxDistance?: number;
  readonly autoRange?: boolean;
}

export interface FitPrimitiveCommandOptions {
  readonly mesh?: MeshHandle;
  readonly kind?: PrimitiveKindInput;
  readonly showOverlay?: boolean;
}

export interface AlignToFittedPrimitiveCommandOptions {
  readonly mesh?: MeshHandle;
  readonly primitive?: FittedPrimitive;
  readonly targetAxis?: Readonly<Vec3>;
  readonly targetOrigin?: Readonly<Vec3>;
}

export interface SliceContoursCommandOptions {
  readonly mesh?: MeshHandle;
  readonly origin?: Readonly<Vec3>;
  readonly normal?: Readonly<Vec3>;
  readonly offset?: number;
  readonly spacing?: number;
  readonly count?: number;
  readonly showOverlay?: boolean;
}

/** Initial state snapshot for `InspectCommands`. */
export function createInitialInspectState(): InspectCommandState {
  return {
    lastFieldSummary: null,
    fittedPrimitive: null,
    lastContours: null,
    lastMeasure: null,
  };
}

class InspectStateStore extends ExternalStore<InspectCommandState> {
  update(patch: Partial<InspectCommandState>): void {
    this.patch(patch);
  }
}

function normalizeNormal(v: Readonly<Vec3> | undefined): [number, number, number] {
  if (v === undefined) {
    return [0, 0, 1];
  }
  const len = Math.hypot(v[0], v[1], v[2]);
  if (!Number.isFinite(len) || len < 1e-8) {
    return [0, 0, 1];
  }
  return [v[0] / len, v[1] / len, v[2] / len];
}

/**
 * Headless inspection and metrology command module.
 * Read-only commands (`applySurfaceField`, `clearSurfaceField`, `fitPrimitive`,
 * `sliceContours`, `measureSelected`) allow locked meshes and run with
 * `recordHistory: false`; `alignToFittedPrimitive` mutates placement with
 * `recordHistory: true` and blocks locked meshes.
 */
export class InspectCommands {
  readonly #host: InspectCommandHost;
  readonly #state: InspectStateStore;
  readonly #cleanups: (() => void)[] = [];
  #activeField: { mesh: MeshHandle | null; field: FieldHandle | null; target: MeshHandle | null } = {
    mesh: null,
    field: null,
    target: null,
  };
  #fittedMesh: MeshHandle | null = null;
  #contourMesh: MeshHandle | null = null;
  #measuredMesh: MeshHandle | null = null;
  #disposed = false;

  readonly state: ExternalStore<InspectCommandState>;

  readonly applySurfaceField: AsyncEditorCommand<
    [options?: ApplySurfaceFieldCommandOptions],
    AppliedSurfaceField | undefined
  >;
  readonly clearSurfaceField: SyncEditorCommand<[], void>;
  readonly fitPrimitive: AsyncEditorCommand<[options?: FitPrimitiveCommandOptions], FittedPrimitiveReport | undefined>;
  readonly alignToFittedPrimitive: AsyncEditorCommand<
    [options?: AlignToFittedPrimitiveCommandOptions],
    Placement | undefined
  >;
  readonly sliceContours: AsyncEditorCommand<[options?: SliceContoursCommandOptions], ContourSlice[] | undefined>;
  readonly measureSelected: AsyncEditorCommand<[mesh?: MeshHandle], MeasureResult | undefined>;

  constructor(host: InspectCommandHost) {
    this.#host = host;
    this.#state = new InspectStateStore(createInitialInspectState());
    this.state = this.#state;

    if (!host.lifetime.aborted) {
      const onAbort = () => this.dispose();
      host.lifetime.addEventListener("abort", onAbort, { once: true });
      this.#cleanups.push(() => host.lifetime.removeEventListener("abort", onAbort));
      this.#cleanups.push(host.state.onItemRemoved((item) => this.#reconcileHandles(item.mesh)));
      this.#cleanups.push(host.store.subscribe(() => this.#reconcileHandles()));
    }

    this.applySurfaceField = {
      id: "inspect:apply-surface-field",
      label: "Apply Surface Field",
      canExecute: (options) =>
        !this.#host.runner.busy && this.#canApplySurfaceField(this.#resolveSurfaceFieldState(options)),
      execute: async (options) => {
        if (this.#host.runner.busy) {
          return undefined;
        }
        const next = this.#resolveSurfaceFieldState(options);
        if (!this.#canApplySurfaceField(next)) {
          return undefined;
        }
        const item = next.mode === "none" ? null : this.#resolveLiveItem(next.mesh);
        return this.#host.runner.run(
          {
            id: "inspect:apply-surface-field",
            label: "Apply Surface Field",
            detail: item?.name,
            recordHistory: false,
            onError: () => {
              if (!this.#disposed) {
                this.#activeField = { mesh: null, field: null, target: null };
                this.#host.state.setSurfaceField({ mode: "none", target: null });
                this.#state.update({ lastFieldSummary: null });
              }
            },
          },
          async (ctx) => {
            clearAppliedSurfaceField(this.#host.store, this.#host.state, this.#activeField);
            this.#activeField = { mesh: null, field: null, target: null };
            this.#state.update({ lastFieldSummary: null });
            this.#host.state.setSurfaceField(next);
            const applied = await applySurfaceFieldOp({
              store: this.#host.store,
              app: this.#host.state,
              state: next,
              autoRange: options?.autoRange,
            });
            if (ctx.signal.aborted || this.#disposed) {
              clearAppliedSurfaceField(this.#host.store, this.#host.state, {
                mesh: applied.mesh,
                field: applied.field,
              });
              if (!this.#disposed) {
                this.#host.state.setSurfaceField({ mode: "none", target: null });
              }
              return undefined;
            }
            this.#activeField = {
              mesh: applied.mesh,
              field: applied.field,
              target: next.mode === "distance" ? next.target : null,
            };
            this.#state.update({ lastFieldSummary: applied.summary });
            return applied;
          },
        );
      },
    };

    this.clearSurfaceField = {
      id: "inspect:clear-surface-field",
      label: "Clear Surface Field",
      canExecute: () => !this.#host.runner.busy,
      execute: () => {
        if (this.#host.runner.busy) {
          return;
        }
        this.#host.runner.runSync(
          { id: "inspect:clear-surface-field", label: "Clear Surface Field", recordHistory: false },
          () => {
            clearAppliedSurfaceField(this.#host.store, this.#host.state, this.#activeField);
            this.#activeField = { mesh: null, field: null, target: null };
            this.#host.state.setSurfaceField({ mode: "none", target: null });
            this.#state.update({ lastFieldSummary: null });
          },
        );
      },
    };

    this.fitPrimitive = {
      id: "inspect:fit-primitive",
      label: "Fit Primitive",
      canExecute: (options) =>
        !this.#host.runner.busy &&
        this.#resolveLiveTarget(options?.mesh) !== null &&
        typeof this.#host.store.scene.inspect?.fitPrimitive === "function",
      execute: async (options) => {
        const target = this.#resolveLiveTarget(options?.mesh);
        const inspectDomain = this.#host.store.scene.inspect;
        if (this.#host.runner.busy || target === null || typeof inspectDomain?.fitPrimitive !== "function") {
          return undefined;
        }
        return this.#host.runner.run(
          {
            id: "inspect:fit-primitive",
            label: "Fit Primitive",
            detail: target.name,
            recordHistory: false,
          },
          async (ctx) => {
            const report = await Promise.resolve(
              inspectDomain.fitPrimitive!(target.mesh, { kind: options?.kind ?? "auto" }),
            );
            if (ctx.signal.aborted || this.#disposed || !this.#host.store.getSnapshot().meshes.has(target.mesh)) {
              return undefined;
            }
            this.#fittedMesh = target.mesh;
            this.#state.update({ fittedPrimitive: report });
            this.#host.state.updateWave6((prev) => ({
              ...prev,
              metrology: {
                ...prev.metrology,
                fittedPrimitive: report,
                showPrimitiveOverlay: options?.showOverlay ?? true,
              },
            }));
            return report;
          },
        );
      },
    };

    this.alignToFittedPrimitive = {
      id: "inspect:align-to-fitted-primitive",
      label: "Align to Fitted Primitive",
      canExecute: (options) => {
        const target = this.#resolveMutableTarget(options?.mesh);
        const primitive = options?.primitive ?? this.#state.getSnapshot().fittedPrimitive?.primitive ?? null;
        return (
          target !== null &&
          primitive !== null &&
          typeof this.#host.store.scene.inspect?.alignToFittedPrimitive === "function"
        );
      },
      execute: async (options) => {
        const target = this.#resolveMutableTarget(options?.mesh);
        const primitive = options?.primitive ?? this.#state.getSnapshot().fittedPrimitive?.primitive ?? null;
        const inspectDomain = this.#host.store.scene.inspect;
        if (
          target === null ||
          primitive === null ||
          typeof inspectDomain?.alignToFittedPrimitive !== "function"
        ) {
          return undefined;
        }
        return this.#host.runner.run(
          {
            id: "inspect:align-to-fitted-primitive",
            label: "Align to Fitted Primitive",
            detail: target.name,
            recordHistory: true,
          },
          async (ctx) => {
            const beforePlacement = this.#host.store.scene.placement(target.mesh);
            const placement = await Promise.resolve(
              inspectDomain.alignToFittedPrimitive!(
                target.mesh,
                primitive,
                options?.targetAxis ?? [0, 0, 1],
                options?.targetOrigin ?? [0, 0, 0],
              ),
            );
            if (ctx.signal.aborted || this.#disposed) {
              return undefined;
            }
            if (samePlacement(beforePlacement, placement)) {
              ctx.markNoOp();
            } else {
              this.#host.store.commitFrame();
            }
            return placement;
          },
        );
      },
    };

    this.sliceContours = {
      id: "inspect:slice-contours",
      label: "Slice Contours",
      canExecute: (options) => {
        const target = this.#resolveLiveTarget(options?.mesh);
        const inspectDomain = this.#host.store.scene.inspect;
        const count = options?.count ?? 1;
        return (
          !this.#host.runner.busy &&
          target !== null &&
          (count > 1
            ? typeof inspectDomain?.sliceContourStack === "function"
            : typeof inspectDomain?.sliceContours === "function")
        );
      },
      execute: async (options) => {
        const target = this.#resolveLiveTarget(options?.mesh);
        const inspectDomain = this.#host.store.scene.inspect;
        const count = Math.max(1, Math.round(options?.count ?? 1));
        if (
          this.#host.runner.busy ||
          target === null ||
          (count > 1
            ? typeof inspectDomain?.sliceContourStack !== "function"
            : typeof inspectDomain?.sliceContours !== "function")
        ) {
          return undefined;
        }
        return this.#host.runner.run(
          {
            id: "inspect:slice-contours",
            label: "Slice Contours",
            detail: target.name,
            recordHistory: false,
          },
          async (ctx) => {
            const normal = normalizeNormal(options?.normal);
            const offset = options?.offset ?? 0;
            const origin: [number, number, number] =
              options?.origin !== undefined
                ? [options.origin[0], options.origin[1], options.origin[2]]
                : (() => {
                    const c = worldCenter(this.#host.store.scene, target.mesh);
                    return [c[0] + normal[0] * offset, c[1] + normal[1] * offset, c[2] + normal[2] * offset];
                  })();
            const slices =
              count > 1
                ? await Promise.resolve(
                    inspectDomain!.sliceContourStack!(
                      target.mesh,
                      origin,
                      normal,
                      Math.max(0.001, options?.spacing ?? 1),
                      count,
                    ),
                  )
                : [await Promise.resolve(inspectDomain!.sliceContours!(target.mesh, origin, normal))];
            if (ctx.signal.aborted || this.#disposed || !this.#host.store.getSnapshot().meshes.has(target.mesh)) {
              return undefined;
            }
            this.#contourMesh = target.mesh;
            this.#state.update({ lastContours: slices });
            this.#host.state.updateWave6((prev) => ({
              ...prev,
              metrology: {
                ...prev.metrology,
                contourSlices: slices,
                showContoursOverlay: options?.showOverlay ?? true,
              },
            }));
            return slices;
          },
        );
      },
    };

    this.measureSelected = {
      id: "inspect:measure-selected",
      label: "Measure Mesh",
      canExecute: (mesh) =>
        !this.#host.runner.busy &&
        this.#resolveLiveTarget(mesh) !== null &&
        typeof this.#host.store.scene.inspect?.measure === "function",
      execute: async (mesh) => {
        const target = this.#resolveLiveTarget(mesh);
        const inspectDomain = this.#host.store.scene.inspect;
        if (this.#host.runner.busy || target === null || typeof inspectDomain?.measure !== "function") {
          return undefined;
        }
        return this.#host.runner.run(
          {
            id: "inspect:measure-selected",
            label: "Measure Mesh",
            detail: target.name,
            recordHistory: false,
          },
          async (ctx) => {
            const result = await Promise.resolve(inspectDomain.measure!(target.mesh));
            if (ctx.signal.aborted || this.#disposed || !this.#host.store.getSnapshot().meshes.has(target.mesh)) {
              return undefined;
            }
            this.#measuredMesh = target.mesh;
            this.#state.update({ lastMeasure: result });
            return result;
          },
        );
      },
    };
  }

  /**
   * Updates colormap or range for the currently active surface field without
   * recomputing it. Also updates `AppState.surfaceField` and any active overlay values.
   */
  updateSurfaceFieldAppearance(patch: {
    map?: SurfaceColormap;
    min?: number;
    max?: number;
    mesh?: MeshHandle | null;
    target?: MeshHandle | null;
  }): void {
    if (this.#disposed) {
      return;
    }
    const liveMeshes = this.#host.store.getSnapshot().meshes;
    const isLive = (mesh: MeshHandle | null | undefined): mesh is MeshHandle =>
      mesh !== null && mesh !== undefined && liveMeshes.has(mesh);
    const snap = this.#host.state.getSnapshot();
    const sf = snap.surfaceField;
    const nextMap = patch.map ?? sf.map;
    const nextMin = patch.min ?? sf.min;
    const nextMax = patch.max ?? sf.max;
    this.#host.state.setSurfaceField({ map: nextMap, min: nextMin, max: nextMax });
    const inspectedMesh = patch.mesh !== undefined ? patch.mesh : sf.mesh;
    const targetMesh = patch.target !== undefined ? patch.target : sf.target;
    if (sf.mode === "none" || !isLive(inspectedMesh)) {
      return;
    }
    const lo = nextMin;
    const hi = nextMax > nextMin ? nextMax : nextMin + 1;
    const overlayValues = snap.surfaceFieldValues;
    if (overlayValues !== null && overlayValues.mesh === inspectedMesh) {
      this.#host.state.setSurfaceFieldValues({ ...overlayValues, map: nextMap, min: lo, max: hi });
      return;
    }
    if (sf.mode === "distance") {
      if (!isLive(targetMesh) || targetMesh === inspectedMesh) {
        return;
      }
      if (isWorkerScene(this.#host.store.scene)) {
        this.#host.store.setDisplay(inspectedMesh, {
          coloring: { distanceTo: targetMesh, maxDistance: Math.max(sf.maxDistance, 1e-4), map: nextMap, range: [lo, hi] },
        });
        return;
      }
    }
    if (this.#activeField.field !== null && this.#activeField.mesh === inspectedMesh) {
      this.#host.store.scene.inspect?.setColoring(inspectedMesh, {
        field: this.#activeField.field,
        map: nextMap,
        range: [lo, hi],
      });
    }
  }

  /** Clears the cached fitted primitive and its metrology state. */
  clearFittedPrimitive(): void {
    if (this.#disposed) {
      return;
    }
    this.#fittedMesh = null;
    this.#state.update({ fittedPrimitive: null });
    this.#host.state.updateWave6((prev) => ({
      ...prev,
      metrology: { ...prev.metrology, fittedPrimitive: null },
    }));
  }

  /** Clears the cached contour slices and their metrology state. */
  clearContours(): void {
    if (this.#disposed) {
      return;
    }
    this.#contourMesh = null;
    this.#state.update({ lastContours: null });
    this.#host.state.updateWave6((prev) => ({
      ...prev,
      metrology: { ...prev.metrology, contourSlices: null },
    }));
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    for (const cleanup of this.#cleanups.splice(0, this.#cleanups.length).reverse()) {
      cleanup();
    }
  }

  #canApplySurfaceField(next: SurfaceFieldState): boolean {
    if (next.mode === "none") {
      return true;
    }
    const item = this.#resolveLiveItem(next.mesh);
    if (item === null) {
      return false;
    }
    if (next.mode === "distance") {
      const target = this.#resolveLiveItem(next.target);
      return target !== null && target.mesh !== item.mesh;
    }
    return true;
  }

  #resolveSurfaceFieldState(options?: ApplySurfaceFieldCommandOptions): SurfaceFieldState {
    const current = this.#host.state.getSnapshot().surfaceField;
    const liveCurrentMesh = this.#resolveLiveItem(current.mesh)?.mesh ?? null;
    return {
      mode: options?.mode ?? current.mode,
      mesh: options?.mesh ?? liveCurrentMesh ?? this.#host.selectedItem?.mesh ?? null,
      target: options?.target !== undefined ? options.target : current.target,
      map: options?.map ?? current.map,
      min: options?.min ?? current.min,
      max: options?.max ?? current.max,
      maxDistance: options?.maxDistance ?? current.maxDistance,
    };
  }

  #resolveLiveItem(mesh: MeshHandle | null | undefined): Item | null {
    if (mesh === null || mesh === undefined) {
      return null;
    }
    if (!this.#host.store.getSnapshot().meshes.has(mesh)) {
      return null;
    }
    return this.#host.state.scene.getSnapshot().items.find((item) => item.mesh === mesh) ?? null;
  }

  #resolveLiveTarget(mesh?: MeshHandle): Item | null {
    return mesh !== undefined ? this.#resolveLiveItem(mesh) : this.#resolveLiveItem(this.#host.selectedItem?.mesh);
  }

  #resolveMutableTarget(mesh?: MeshHandle): Item | null {
    if (this.#host.runner.busy) {
      return null;
    }
    const target = this.#resolveLiveTarget(mesh);
    if (target === null || target.locked) {
      return null;
    }
    return target;
  }

  #reconcileHandles(removed?: MeshHandle): void {
    const liveMeshes = this.#host.store.getSnapshot().meshes;
    const isLive = (mesh: MeshHandle) => mesh !== removed && liveMeshes.has(mesh);
    const snap = this.#state.getSnapshot();
    const sf = this.#host.state.getSnapshot().surfaceField;
    let changed = false;
    let clearWave6Fitted = false;
    let clearWave6Contours = false;
    let lastFieldSummary = snap.lastFieldSummary;
    let fittedPrimitive = snap.fittedPrimitive;
    let lastContours = snap.lastContours;
    let lastMeasure = snap.lastMeasure;

    const activeMeshDead = this.#activeField.mesh !== null && !isLive(this.#activeField.mesh);
    const activeTargetDead = this.#activeField.target !== null && !isLive(this.#activeField.target);
    const stateTargetDead = sf.mode === "distance" && sf.target !== null && !isLive(sf.target);

    if (activeMeshDead || activeTargetDead || stateTargetDead) {
      const prevField = this.#activeField;
      this.#activeField = { mesh: null, field: null, target: null };
      if (activeTargetDead || stateTargetDead) {
        this.#host.state.setSurfaceField({ mode: "none", target: null });
        const liveMeshToClear =
          prevField.mesh !== null && isLive(prevField.mesh)
            ? prevField.mesh
            : sf.mesh !== null && isLive(sf.mesh)
              ? sf.mesh
              : null;
        clearAppliedSurfaceField(this.#host.store, this.#host.state, {
          mesh: liveMeshToClear,
          field: prevField.field,
        });
      } else if (prevField.field !== null) {
        try {
          this.#host.store.scene.inspect?.removeField(prevField.field);
        } catch {
          // Field or mesh may already have been removed.
        }
      }
      lastFieldSummary = null;
      changed = true;
    }
    if (this.#fittedMesh !== null && !isLive(this.#fittedMesh)) {
      this.#fittedMesh = null;
      fittedPrimitive = null;
      clearWave6Fitted = true;
      changed = true;
    }
    if (this.#contourMesh !== null && !isLive(this.#contourMesh)) {
      this.#contourMesh = null;
      lastContours = null;
      clearWave6Contours = true;
      changed = true;
    }
    if (this.#measuredMesh !== null && !isLive(this.#measuredMesh)) {
      this.#measuredMesh = null;
      lastMeasure = null;
      changed = true;
    }
    if (clearWave6Fitted || clearWave6Contours) {
      this.#host.state.updateWave6((prev) => ({
        ...prev,
        metrology: {
          ...prev.metrology,
          ...(clearWave6Fitted ? { fittedPrimitive: null } : {}),
          ...(clearWave6Contours ? { contourSlices: null } : {}),
        },
      }));
    }
    if (changed) {
      this.#state.update({ lastFieldSummary, fittedPrimitive, lastContours, lastMeasure });
    }
  }
}
