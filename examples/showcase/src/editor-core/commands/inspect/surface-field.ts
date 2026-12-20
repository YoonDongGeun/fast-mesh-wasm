// Surface field analysis commands reading/writing `EditorDocument` directly
// (`surfaceField`, `surfaceFieldValues`, `activeField`, `lastFieldSummary`).
import type { MeshHandle } from "fast-mesh-wasm";
import {
  type AppliedSurfaceField,
  applySurfaceField as applySurfaceFieldOp,
  clearAppliedSurfaceField,
  isWorkerScene,
} from "../../../engine/workbench-ops";
import type { SurfaceColormap, SurfaceFieldMode, SurfaceFieldState } from "../../../shared/domain/view-types";
import type { Item } from "../../document/editor-document";
import {
  type AsyncEditorCommand,
  type CommandContext,
  defineAsyncCommand,
  defineSyncCommand,
  type SyncEditorCommand,
} from "../define-command";

export interface SurfaceFieldCommandDeps {
  readonly host: Pick<CommandContext, "store" | "document" | "runner" | "selectedItem">;
  isDisposed(): boolean;
  resolveLiveItem(mesh: MeshHandle | null | undefined): Item | null;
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

export interface SurfaceFieldAppearancePatch {
  readonly map?: SurfaceColormap;
  readonly min?: number;
  readonly max?: number;
  readonly mesh?: MeshHandle | null;
  readonly target?: MeshHandle | null;
}

export interface InspectSurfaceFieldCommands {
  readonly applySurfaceField: AsyncEditorCommand<
    [options?: ApplySurfaceFieldCommandOptions],
    AppliedSurfaceField | undefined
  >;
  readonly clearSurfaceField: SyncEditorCommand<[], void>;
  updateSurfaceFieldAppearance(patch: SurfaceFieldAppearancePatch): void;
}

const EMPTY_ACTIVE_FIELD = { mesh: null, field: null, target: null } as const;

export function createSurfaceFieldCommands(deps: SurfaceFieldCommandDeps): InspectSurfaceFieldCommands {
  const { host, isDisposed, resolveLiveItem } = deps;

  const canApplySurfaceField = (next: SurfaceFieldState): boolean => {
    if (next.mode === "none") {
      return true;
    }
    const item = resolveLiveItem(next.mesh);
    if (item === null) {
      return false;
    }
    if (next.mode === "distance") {
      const target = resolveLiveItem(next.target);
      return target !== null && target.mesh !== item.mesh;
    }
    return true;
  };

  const resolveSurfaceFieldState = (options?: ApplySurfaceFieldCommandOptions): SurfaceFieldState => {
    const current = host.document.getSnapshot().surfaceField;
    const liveCurrentMesh = resolveLiveItem(current.mesh)?.mesh ?? null;
    return {
      mode: options?.mode ?? current.mode,
      mesh: options?.mesh ?? liveCurrentMesh ?? host.selectedItem?.mesh ?? null,
      target: options?.target !== undefined ? options.target : current.target,
      map: options?.map ?? current.map,
      min: options?.min ?? current.min,
      max: options?.max ?? current.max,
      maxDistance: options?.maxDistance ?? current.maxDistance,
    };
  };

  const clearCurrentField = () => {
    const doc = host.document.getSnapshot();
    clearAppliedSurfaceField(host.store, host.document, doc.activeField);
    host.document.setActiveField(EMPTY_ACTIVE_FIELD);
    host.document.setSurfaceField({ mode: "none", target: null });
    host.document.setLastFieldSummary(null);
  };

  return {
    applySurfaceField: defineAsyncCommand({
      id: "inspect:apply-surface-field",
      label: "Apply Surface Field",
      canExecute: (options) => !host.runner.busy && canApplySurfaceField(resolveSurfaceFieldState(options)),
      execute: async (options) => {
        if (host.runner.busy) {
          return undefined;
        }
        const next = resolveSurfaceFieldState(options);
        if (!canApplySurfaceField(next)) {
          return undefined;
        }
        const item = next.mode === "none" ? null : resolveLiveItem(next.mesh);
        return host.runner.run(
          {
            id: "inspect:apply-surface-field",
            label: "Apply Surface Field",
            detail: item?.name,
            recordHistory: false,
            onError: () => {
              if (!isDisposed()) {
                host.document.setActiveField(EMPTY_ACTIVE_FIELD);
                host.document.setSurfaceField({ mode: "none", target: null });
                host.document.setLastFieldSummary(null);
              }
            },
          },
          async (ctx) => {
            const prevField = host.document.getSnapshot().activeField;
            clearAppliedSurfaceField(host.store, host.document, prevField);
            host.document.setActiveField(EMPTY_ACTIVE_FIELD);
            host.document.setLastFieldSummary(null);
            host.document.setSurfaceField(next);
            const applied = await applySurfaceFieldOp({
              store: host.store,
              app: host.document,
              state: next,
              autoRange: options?.autoRange,
            });
            if (ctx.signal.aborted || isDisposed()) {
              clearAppliedSurfaceField(host.store, host.document, {
                mesh: applied.mesh,
                field: applied.field,
              });
              if (!isDisposed()) {
                host.document.setSurfaceField({ mode: "none", target: null });
              }
              return undefined;
            }
            host.document.setActiveField({
              mesh: applied.mesh,
              field: applied.field,
              target: next.mode === "distance" ? next.target : null,
            });
            host.document.setLastFieldSummary(applied.summary);
            return applied;
          },
        );
      },
    }),

    clearSurfaceField: defineSyncCommand({
      id: "inspect:clear-surface-field",
      label: "Clear Surface Field",
      canExecute: () => !host.runner.busy,
      execute: () => {
        if (host.runner.busy) {
          return;
        }
        host.runner.runSync(
          { id: "inspect:clear-surface-field", label: "Clear Surface Field", recordHistory: false },
          clearCurrentField,
        );
      },
    }),

    updateSurfaceFieldAppearance(patch: SurfaceFieldAppearancePatch): void {
      if (isDisposed()) {
        return;
      }
      const liveMeshes = host.store.getSnapshot().meshes;
      const isLive = (mesh: MeshHandle | null | undefined): mesh is MeshHandle =>
        mesh !== null && mesh !== undefined && liveMeshes.has(mesh);
      const snap = host.document.getSnapshot();
      const sf = snap.surfaceField;
      const nextMap = patch.map ?? sf.map;
      const nextMin = patch.min ?? sf.min;
      const nextMax = patch.max ?? sf.max;
      host.document.setSurfaceField({ map: nextMap, min: nextMin, max: nextMax });
      const inspectedMesh = patch.mesh !== undefined ? patch.mesh : sf.mesh;
      const targetMesh = patch.target !== undefined ? patch.target : sf.target;
      if (sf.mode === "none" || !isLive(inspectedMesh)) {
        return;
      }
      const lo = nextMin;
      const hi = nextMax > nextMin ? nextMax : nextMin + 1;
      const overlayValues = snap.surfaceFieldValues;
      if (overlayValues !== null && overlayValues.mesh === inspectedMesh) {
        host.document.setSurfaceFieldValues({ ...overlayValues, map: nextMap, min: lo, max: hi });
        return;
      }
      if (sf.mode === "distance") {
        if (!isLive(targetMesh) || targetMesh === inspectedMesh) {
          return;
        }
        if (isWorkerScene(host.store.scene)) {
          host.store.setDisplay(inspectedMesh, {
            coloring: {
              distanceTo: targetMesh,
              maxDistance: Math.max(sf.maxDistance, 1e-4),
              map: nextMap,
              range: [lo, hi],
            },
          });
          return;
        }
      }
      if (snap.activeField.field !== null && snap.activeField.mesh === inspectedMesh) {
        host.store.scene.inspect?.setColoring(inspectedMesh, {
          field: snap.activeField.field,
          map: nextMap,
          range: [lo, hi],
        });
      }
    },
  };
}
