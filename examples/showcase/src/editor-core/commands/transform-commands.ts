// Headless transform & alignment commands (`icpAlign`, `multistageAlign`,
// `landmarkAlign`, `detectSymmetry`, `mirrorAcrossSymmetry`,
// `moveToOriginCenter`, `moveToOriginBottom`, `applyTransform`) backed by
// `ExternalStore` and `CommandRunner`. Zero React, Three.js, DOM, or `features/` imports.
import type {
  CoarseAlignMethod,
  IcpObjective,
  LandmarkAlignment,
  LandmarkPair,
  MeshHandle,
  PlacementInput,
  RegisterResult,
} from "fast-mesh-wasm";
import type { CommandRunner } from "fast-mesh-wasm/editor";
import type { SceneStore } from "fast-mesh-wasm/store";
import type { AppState, Item } from "../../app/state/app-state";
import { ExternalStore } from "../../app/state/external-store";
import { applyTransform as applyTransformOp, placeMesh } from "../../engine/ops/placement-ops";
import {
  mirrorMesh,
  type MultistageAlignResult,
  runDetectSymmetryPlane,
  runIcpAlign,
  runLandmarkAlign,
  runMultistageAlign,
} from "../../engine/workbench-ops";
import type { SymmetryPlaneShown } from "../../shared/domain/align-types";
import { liveVertexIds } from "../../shared/domain/mesh-verts";
import {
  moveToOrigin,
  planeToLocal,
  planeToWorld,
  type SignedAxis,
  type UpAxis,
} from "../../shared/domain/placement-math";
import type { AsyncEditorCommand, SyncEditorCommand } from "./scene-commands";

/** Narrow structural host satisfied by `Editor` (avoids circular runtime/type imports). */
export interface TransformCommandHost {
  readonly store: SceneStore;
  readonly state: AppState;
  readonly runner: CommandRunner;
  readonly lifetime: AbortSignal;
  readonly selectedMesh: MeshHandle | null;
  readonly selectedItem: Item | null;
}

/** Snapshot exposed by `TransformCommands.state` (`ExternalStore`). */
export interface TransformCommandState {
  readonly moving: MeshHandle | null;
  readonly fixed: MeshHandle | null;
  readonly maxIterations: number;
  readonly overlap: number;
  readonly maxDistance: number;
  readonly allowScaling: boolean;
  readonly coarseMethod: CoarseAlignMethod;
  readonly objective: IcpObjective;
  readonly upAxis: UpAxis;
  readonly alignTargetAxis: SignedAxis;
  readonly icpResult: RegisterResult | null;
  readonly multistageResult: MultistageAlignResult | null;
  readonly landmarkResult: LandmarkAlignment | null;
  readonly error: string | null;
  readonly symmetry: SymmetryPlaneShown | null;
}

export interface IcpAlignCommandOptions {
  readonly moving?: MeshHandle;
  readonly fixed?: MeshHandle;
  readonly maxIterations?: number;
  readonly overlap?: number;
  readonly maxDistance?: number;
}

export interface MultistageAlignCommandOptions {
  readonly moving?: MeshHandle;
  readonly fixed?: MeshHandle;
  readonly coarseMethod?: CoarseAlignMethod;
  readonly objective?: IcpObjective;
  readonly maxIterations?: number;
  readonly overlap?: number;
  readonly maxDistance?: number;
}

export interface LandmarkAlignCommandOptions {
  readonly pairs: readonly LandmarkPair[];
  readonly moving?: MeshHandle;
  readonly fixed?: MeshHandle;
  readonly allowScaling?: boolean;
}

export interface MirrorAcrossSymmetryCommandOptions {
  readonly mesh?: MeshHandle;
  readonly plane?: SymmetryPlaneShown;
}

/** Initial state snapshot matching showcase transform/align defaults. */
export function createInitialTransformState(): TransformCommandState {
  return {
    moving: null,
    fixed: null,
    maxIterations: 50,
    overlap: 1,
    maxDistance: 0,
    allowScaling: false,
    coarseMethod: "orientedBoundingBox",
    objective: "pointToPlane",
    upAxis: "z",
    alignTargetAxis: "+z",
    icpResult: null,
    multistageResult: null,
    landmarkResult: null,
    error: null,
    symmetry: null,
  };
}

class TransformStateStore extends ExternalStore<TransformCommandState> {
  update(patch: Partial<TransformCommandState>): void {
    this.patch(patch);
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function pickDistinctLive(items: readonly Item[], exclude: MeshHandle, preferred: MeshHandle | null): Item | null {
  if (preferred !== null && preferred !== exclude) {
    const match = items.find((item) => item.mesh === preferred);
    if (match !== undefined) {
      return match;
    }
  }
  return items.find((item) => item.mesh !== exclude) ?? null;
}

/**
 * Headless transform and alignment command module owning alignment options,
 * detected symmetry plane (single source of truth), and placement commands.
 */
export class TransformCommands {
  readonly #host: TransformCommandHost;
  readonly #state: TransformStateStore;
  readonly #cleanups: (() => void)[] = [];
  #disposed = false;

  readonly state: ExternalStore<TransformCommandState>;

  readonly icpAlign: AsyncEditorCommand<[options?: IcpAlignCommandOptions], RegisterResult | undefined>;
  readonly multistageAlign: AsyncEditorCommand<[options?: MultistageAlignCommandOptions], MultistageAlignResult | undefined>;
  readonly landmarkAlign: AsyncEditorCommand<[options: LandmarkAlignCommandOptions], LandmarkAlignment | undefined>;
  readonly detectSymmetry: AsyncEditorCommand<[mesh?: MeshHandle], SymmetryPlaneShown | undefined>;
  readonly mirrorAcrossSymmetry: AsyncEditorCommand<[options?: MirrorAcrossSymmetryCommandOptions], boolean | undefined>;
  readonly moveToOriginCenter: SyncEditorCommand<[mesh?: MeshHandle], PlacementInput | null | undefined>;
  readonly moveToOriginBottom: SyncEditorCommand<[mesh?: MeshHandle, upAxis?: UpAxis], PlacementInput | null | undefined>;
  readonly applyTransform: AsyncEditorCommand<[mesh?: MeshHandle], boolean | undefined>;

  constructor(host: TransformCommandHost) {
    this.#host = host;
    this.#state = new TransformStateStore(createInitialTransformState());
    this.state = this.#state;

    if (!host.lifetime.aborted) {
      const onAbort = () => this.dispose();
      host.lifetime.addEventListener("abort", onAbort, { once: true });
      this.#cleanups.push(() => host.lifetime.removeEventListener("abort", onAbort));
      this.#cleanups.push(host.state.onItemRemoved((item) => this.#reconcileHandles(item.mesh)));
      this.#cleanups.push(host.store.subscribe(() => this.#reconcileHandles()));
    }

    this.icpAlign = {
      id: "transform:icp-align",
      label: "ICP Align",
      canExecute: (options) => this.#resolveAlignPair(options?.moving, options?.fixed) !== null,
      execute: async (options) => {
        const pair = this.#resolveAlignPair(options?.moving, options?.fixed);
        if (pair === null) {
          return undefined;
        }
        const snap = this.#state.getSnapshot();
        const maxIterations = Math.max(1, Math.round(options?.maxIterations ?? snap.maxIterations));
        const overlap = Math.max(0.05, Math.min(1, options?.overlap ?? snap.overlap));
        const rawMaxDistance = options?.maxDistance ?? snap.maxDistance;
        const maxDistance = rawMaxDistance > 0 ? rawMaxDistance : undefined;

        return this.#host.runner.run(
          {
            id: "transform:icp-align",
            label: "ICP Align",
            detail: pair.moving.name,
            onError: (err) => {
              if (!this.#disposed) {
                this.#state.update({ error: errorMessage(err) });
              }
            },
          },
          async (ctx) => {
            this.#state.update({ error: null });
            const result = await runIcpAlign({
              store: this.#host.store,
              moving: pair.moving.mesh,
              fixed: pair.fixed.mesh,
              maxIterations,
              overlap,
              maxDistance,
            });
            if (ctx.signal.aborted || this.#disposed) {
              return undefined;
            }
            this.#state.update({ icpResult: result, error: null });
            return result;
          },
        );
      },
    };

    this.multistageAlign = {
      id: "transform:multistage-align",
      label: "Coarse + ICP Align",
      canExecute: (options) => this.#resolveAlignPair(options?.moving, options?.fixed) !== null,
      execute: async (options) => {
        const pair = this.#resolveAlignPair(options?.moving, options?.fixed);
        if (pair === null) {
          return undefined;
        }
        const snap = this.#state.getSnapshot();
        const coarseMethod = options?.coarseMethod ?? snap.coarseMethod;
        const objective = options?.objective ?? snap.objective;
        const maxIterations = Math.max(1, Math.round(options?.maxIterations ?? snap.maxIterations));
        const overlap = Math.max(0.05, Math.min(1, options?.overlap ?? snap.overlap));
        const rawMaxDistance = options?.maxDistance ?? snap.maxDistance;
        const maxDistance = rawMaxDistance > 0 ? rawMaxDistance : undefined;

        return this.#runInOneStep("transform:multistage-align", "Coarse + ICP Align", pair.moving.name, async () => {
          const result = await runMultistageAlign({
            store: this.#host.store,
            moving: pair.moving.mesh,
            fixed: pair.fixed.mesh,
            coarseMethod,
            objective,
            maxIterations,
            overlap,
            maxDistance,
          });
          return {
            value: result,
            commit: true,
            onCommit: () => this.#state.update({ multistageResult: result, error: null }),
          };
        });
      },
    };

    this.landmarkAlign = {
      id: "transform:landmark-align",
      label: "Landmark Align",
      canExecute: (options) =>
        options.pairs.length >= 3 && this.#resolveAlignPair(options.moving, options.fixed) !== null,
      execute: async (options) => {
        if (options.pairs.length < 3) {
          return undefined;
        }
        const pair = this.#resolveAlignPair(options.moving, options.fixed);
        if (pair === null) {
          return undefined;
        }
        const allowScaling = options.allowScaling ?? this.#state.getSnapshot().allowScaling;

        return this.#runInOneStep("transform:landmark-align", "Landmark Align", pair.moving.name, async () => {
          const result = await runLandmarkAlign({
            store: this.#host.store,
            moving: pair.moving.mesh,
            fixed: pair.fixed.mesh,
            pairs: options.pairs,
            allowScaling,
          });
          return {
            value: result,
            commit: true,
            onCommit: () => this.#state.update({ landmarkResult: result, error: null }),
          };
        });
      },
    };

    this.detectSymmetry = {
      id: "transform:detect-symmetry",
      label: "Detect Symmetry Plane",
      // Read-only detection: allowed on locked meshes and records no history step.
      canExecute: (mesh) => !this.#host.runner.busy && this.#resolveLiveTarget(mesh) !== null,
      execute: async (mesh) => {
        const target = this.#resolveLiveTarget(mesh);
        if (this.#host.runner.busy || target === null) {
          return undefined;
        }
        return this.#host.runner.run(
          {
            id: "transform:detect-symmetry",
            label: "Detect Symmetry Plane",
            detail: target.name,
            recordHistory: false,
            onError: (err) => {
              if (!this.#disposed) {
                this.#state.update({ error: errorMessage(err) });
              }
            },
          },
          async (ctx) => {
            this.#state.update({ error: null });
            const report = await runDetectSymmetryPlane(this.#host.store, target.mesh);
            if (ctx.signal.aborted || this.#disposed || !this.#host.store.getSnapshot().meshes.has(target.mesh)) {
              return undefined;
            }
            const local = planeToLocal(
              this.#host.store.scene.matrix4(target.mesh),
              report.planePoint,
              report.planeNormal,
            );
            const shown: SymmetryPlaneShown = {
              mesh: target.mesh,
              point: local.point,
              normal: local.normal,
              errorRms: report.symmetryErrorRms,
              score: report.symmetryScore,
            };
            this.#state.update({ symmetry: shown, error: null });
            return shown;
          },
        );
      },
    };

    this.mirrorAcrossSymmetry = {
      id: "transform:mirror-across-symmetry",
      label: "Mirror Across Symmetry",
      canExecute: (options) => this.#resolveSymmetryMirror(options) !== null,
      execute: async (options) => {
        const resolved = this.#resolveSymmetryMirror(options);
        if (resolved === null) {
          return undefined;
        }
        return this.#host.runner.run(
          {
            id: "transform:mirror-across-symmetry",
            label: "Mirror Across Symmetry",
            detail: resolved.target.name,
            onError: (err) => {
              if (!this.#disposed) {
                this.#state.update({ error: errorMessage(err) });
              }
            },
          },
          async (ctx) => {
            this.#state.update({ error: null });
            const views = this.#host.store.scene.views(resolved.target.mesh);
            if (liveVertexIds(Math.floor(views.positions().length / 3), views.indices()).length === 0) {
              ctx.markNoOp();
              return false;
            }
            const worldPlane = planeToWorld(
              this.#host.store.scene.matrix4(resolved.target.mesh),
              resolved.plane.point,
              resolved.plane.normal,
            );
            await mirrorMesh(this.#host.store, resolved.target.mesh, worldPlane);
            return ctx.signal.aborted || this.#disposed ? undefined : true;
          },
        );
      },
    };

    this.moveToOriginCenter = {
      id: "transform:move-to-origin-center",
      label: "Move to Origin (Center)",
      canExecute: (mesh) => this.#resolveMutableTarget(mesh) !== null,
      execute: (mesh) => {
        const target = this.#resolveMutableTarget(mesh);
        if (target === null) {
          return undefined;
        }
        return this.#host.runner.runSync(
          {
            id: "transform:move-to-origin-center",
            label: "Move to Origin (Center)",
            detail: target.name,
            onError: (err) => {
              if (!this.#disposed) {
                this.#state.update({ error: errorMessage(err) });
              }
            },
          },
          (ctx) => {
            this.#state.update({ error: null });
            const placed = placeMesh(this.#host.store, target.mesh, (m) =>
              moveToOrigin(m, "center", this.#state.getSnapshot().upAxis),
            );
            if (placed === null) {
              ctx.markNoOp();
            }
            return placed;
          },
        );
      },
    };

    this.moveToOriginBottom = {
      id: "transform:move-to-origin-bottom",
      label: "Move to Origin (Bottom)",
      canExecute: (mesh) => this.#resolveMutableTarget(mesh) !== null,
      execute: (mesh, upAxis) => {
        const target = this.#resolveMutableTarget(mesh);
        if (target === null) {
          return undefined;
        }
        const up = upAxis ?? this.#state.getSnapshot().upAxis;
        return this.#host.runner.runSync(
          {
            id: "transform:move-to-origin-bottom",
            label: "Move to Origin (Bottom)",
            detail: target.name,
            onError: (err) => {
              if (!this.#disposed) {
                this.#state.update({ error: errorMessage(err) });
              }
            },
          },
          (ctx) => {
            this.#state.update({ error: null });
            const placed = placeMesh(this.#host.store, target.mesh, (m) => moveToOrigin(m, "bottom", up));
            if (placed === null) {
              ctx.markNoOp();
            }
            return placed;
          },
        );
      },
    };

    this.applyTransform = {
      id: "transform:apply-transform",
      label: "Apply Transform",
      canExecute: (mesh) => this.#resolveMutableTarget(mesh) !== null,
      execute: async (mesh) => {
        const target = this.#resolveMutableTarget(mesh);
        if (target === null) {
          return undefined;
        }
        return this.#runInOneStep("transform:apply-transform", "Apply Transform", target.name, async () => {
          const applied = await applyTransformOp(this.#host.store, target.mesh);
          return {
            value: applied,
            commit: applied,
            onCommit: () => this.#state.update({ error: null }),
          };
        });
      },
    };
  }

  patch(update: Partial<TransformCommandState>): void {
    if (this.#disposed) {
      return;
    }
    this.#state.update(update);
  }

  clearSymmetry(): void {
    if (this.#disposed) {
      return;
    }
    if (this.#state.getSnapshot().symmetry !== null) {
      this.#state.update({ symmetry: null });
    }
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

  #liveItems(): Item[] {
    const liveMeshes = this.#host.store.getSnapshot().meshes;
    return this.#host.state.scene.getSnapshot().items.filter((item) => liveMeshes.has(item.mesh));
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

  #resolveAlignPair(movingArg?: MeshHandle, fixedArg?: MeshHandle): { moving: Item; fixed: Item } | null {
    if (this.#host.runner.busy) {
      return null;
    }
    const snap = this.#state.getSnapshot();
    const liveItems = this.#liveItems();
    const moving =
      movingArg !== undefined
        ? this.#resolveLiveItem(movingArg)
        : this.#resolveLiveItem(snap.moving) ?? this.#resolveLiveItem(this.#host.selectedItem?.mesh) ?? liveItems[0] ?? null;
    if (moving === null || moving.locked) {
      return null;
    }
    const fixed =
      fixedArg !== undefined
        ? this.#resolveLiveItem(fixedArg)
        : pickDistinctLive(liveItems, moving.mesh, snap.fixed);
    if (fixed === null || fixed.mesh === moving.mesh) {
      return null;
    }
    return { moving, fixed };
  }

  #resolveSymmetryMirror(options?: MirrorAcrossSymmetryCommandOptions): {
    target: Item;
    plane: SymmetryPlaneShown;
  } | null {
    if (this.#host.runner.busy) {
      return null;
    }
    const plane = options?.plane ?? this.#state.getSnapshot().symmetry;
    if (plane === null) {
      return null;
    }
    const target = this.#resolveLiveItem(options?.mesh ?? plane.mesh);
    if (target === null || target.locked) {
      return null;
    }
    return { target, plane };
  }

  #reconcileHandles(removed?: MeshHandle): void {
    const snap = this.#state.getSnapshot();
    const liveMeshes = this.#host.store.getSnapshot().meshes;
    const liveItems = this.#host.state.scene.getSnapshot().items;
    const isLive = (mesh: MeshHandle) =>
      mesh !== removed && liveMeshes.has(mesh) && liveItems.some((item) => item.mesh === mesh);

    const nextMoving = snap.moving !== null && !isLive(snap.moving) ? null : snap.moving;
    const nextFixed = snap.fixed !== null && !isLive(snap.fixed) ? null : snap.fixed;
    const nextSymmetry = snap.symmetry !== null && !isLive(snap.symmetry.mesh) ? null : snap.symmetry;
    if (nextMoving !== snap.moving || nextFixed !== snap.fixed || nextSymmetry !== snap.symmetry) {
      this.#state.update({
        moving: nextMoving,
        fixed: nextFixed,
        symmetry: nextSymmetry,
      });
    }
  }

  /**
   * Runs ops that manage an inner `beginStep`/`endStep`/`cancelStep` pair.
   * Passing `recordHistory: false` to `CommandRunner` and owning the labeled
   * outer step here avoids double-`cancelStep()` on inner failure and drops
   * empty steps when `result.commit` is `false` (e.g. identity `applyTransform`).
   */
  #runInOneStep<T>(
    id: string,
    label: string,
    detail: string,
    fn: () => Promise<{ value: T; commit: boolean; onCommit: () => void }>,
  ): Promise<T | undefined> {
    return this.#host.runner.run(
      {
        id,
        label,
        detail,
        recordHistory: false,
        onError: (err) => {
          if (!this.#disposed) {
            this.#state.update({ error: errorMessage(err) });
          }
        },
      },
      async (ctx) => {
        this.#state.update({ error: null });
        let cancelled = false;
        const unsub = this.#host.store.onHistory((event) => {
          if (event.type === "cancel") {
            cancelled = true;
          }
        });
        this.#host.store.beginStep({ label, detail });
        try {
          const result = await fn();
          if (ctx.signal.aborted || this.#disposed || !result.commit) {
            if (!cancelled) {
              this.#host.store.cancelStep();
              if (ctx.signal.aborted) {
                this.#host.state.syncMeshes(this.#host.store);
              }
            }
            return ctx.signal.aborted || this.#disposed ? undefined : result.value;
          }
          this.#host.store.endStep();
          result.onCommit();
          return result.value;
        } catch (err) {
          if (!cancelled) {
            this.#host.store.cancelStep();
            this.#host.state.syncMeshes(this.#host.store);
          }
          throw err;
        } finally {
          unsub();
        }
      },
    );
  }
}
