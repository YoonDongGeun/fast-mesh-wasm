// Placement commands (`moveToOriginCenter`, `moveToOriginBottom`, `applyTransform`).
// A placement that is the mesh's already is not set, which leaves no undo step (see `Edits`).
import type { MeshHandle, PlacementInput } from "fast-mesh-wasm";
import { applyTransform as applyTransformOp, placeMesh } from "../../../engine/ops/placement-ops";
import { moveToOrigin, type UpAxis } from "../../../shared/domain/placement-math";
import { mayChange } from "../../lock-guard";
import {
  type AsyncEditorCommand,
  defineAsyncCommand,
  defineSyncCommand,
  type SyncEditorCommand,
} from "../define-command";
import { errorMessage, type TransformCommandDeps } from "./state";

export interface TransformPlacementCommands {
  readonly moveToOriginCenter: SyncEditorCommand<[mesh?: MeshHandle], PlacementInput | null | undefined>;
  readonly moveToOriginBottom: SyncEditorCommand<[mesh?: MeshHandle, upAxis?: UpAxis], PlacementInput | null | undefined>;
  readonly applyTransform: AsyncEditorCommand<[mesh?: MeshHandle], boolean | undefined>;
}

export function createTransformPlacementCommands(deps: TransformCommandDeps): TransformPlacementCommands {
  const { host, state, isDisposed, resolveLiveTarget, resolveTarget } = deps;

  const onError = (err: unknown) => {
    if (!isDisposed()) {
      state.update({ error: errorMessage(err) });
    }
  };

  return {
    moveToOriginCenter: defineSyncCommand({
      id: "transform:move-to-origin-center",
      label: "Move to Origin (Center)",
      canExecute: (mesh) => mayChange(resolveTarget(mesh)),
      execute: (mesh) => {
        const target = resolveLiveTarget(mesh);
        if (target === null) {
          return undefined;
        }
        return host.runner.runSync(
          {
            id: "transform:move-to-origin-center",
            label: "Move to Origin (Center)",
            detail: target.name,
            changes: [target.mesh],
            onError,
          },
          () => {
            state.update({ error: null });
            return placeMesh(host.store, target.mesh, (m) =>
              moveToOrigin(m, "center", state.getSnapshot().upAxis),
            );
          },
        );
      },
    }),

    moveToOriginBottom: defineSyncCommand({
      id: "transform:move-to-origin-bottom",
      label: "Move to Origin (Bottom)",
      canExecute: (mesh) => mayChange(resolveTarget(mesh)),
      execute: (mesh, upAxis) => {
        const target = resolveLiveTarget(mesh);
        if (target === null) {
          return undefined;
        }
        const up = upAxis ?? state.getSnapshot().upAxis;
        return host.runner.runSync(
          {
            id: "transform:move-to-origin-bottom",
            label: "Move to Origin (Bottom)",
            detail: target.name,
            changes: [target.mesh],
            onError,
          },
          () => {
            state.update({ error: null });
            return placeMesh(host.store, target.mesh, (m) => moveToOrigin(m, "bottom", up));
          },
        );
      },
    }),

    applyTransform: defineAsyncCommand({
      id: "transform:apply-transform",
      label: "Apply Transform",
      canExecute: (mesh) => mayChange(resolveTarget(mesh)),
      execute: async (mesh) => {
        const target = resolveTarget(mesh);
        if (target === null) {
          return undefined;
        }
        return host.runner.run(
          {
            id: "transform:apply-transform",
            label: "Apply Transform",
            detail: target.name,
            changes: [target.mesh],
            onError,
          },
          async (ctx) => {
            state.update({ error: null });
            const { mesh } = target;
            const before = host.store.scene.matrix4(mesh);
            const applied = await applyTransformOp(host.store, mesh);
            if (ctx.signal.aborted || isDisposed()) {
              return undefined;
            }
            if (applied) {
              const after = host.store.scene.matrix4(mesh);
              ctx.recordEntry({
                undo: () => host.document.keepInPlace(mesh, after, before),
                redo: () => host.document.keepInPlace(mesh, before, after),
              });
              host.document.keepInPlace(mesh, before, after);
            }
            return applied;
          },
        );
      },
    }),
  };
}
