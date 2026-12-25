// Reflection symmetry plane detection and mirror commands backed by `EditorDocument.symmetry`.
// `mirrorAcrossSymmetry` transforms `plane.point`/`plane.normal` via `matrix4(plane.mesh)`.
import type { MeshHandle } from "fast-mesh-wasm";
import { askInPlace } from "../../../engine/ops/ask-in-place";
import { mirrorMesh, runDetectSymmetryPlane } from "../../../engine/workbench-ops";
import type { SymmetryPlaneShown } from "../../../shared/domain/align-types";
import { liveVertexIds } from "../../../shared/domain/mesh-verts";
import { planeToLocal, planeToWorld } from "../../../shared/domain/placement-math";
import type { Item } from "../../document/editor-document";
import { mayChange } from "../../lock-guard";
import { type AsyncEditorCommand, defineAsyncCommand } from "../define-command";
import { errorMessage, type MirrorAcrossSymmetryCommandOptions, type TransformCommandDeps } from "./state";

export interface TransformSymmetryCommands {
  readonly detectSymmetry: AsyncEditorCommand<[mesh?: MeshHandle], SymmetryPlaneShown | undefined>;
  readonly mirrorAcrossSymmetry: AsyncEditorCommand<[options?: MirrorAcrossSymmetryCommandOptions], boolean | undefined>;
}

export function createTransformSymmetryCommands(deps: TransformCommandDeps): TransformSymmetryCommands {
  const { host, state, isDisposed, resolveLiveItem, resolveLiveTarget } = deps;

  const resolveSymmetryMirror = (
    options?: MirrorAcrossSymmetryCommandOptions,
  ): { target: Item; plane: SymmetryPlaneShown } | null => {
    if (host.runner.busy) {
      return null;
    }
    const plane = options?.plane ?? host.document.getSnapshot().symmetry;
    if (plane === null || resolveLiveItem(plane.mesh) === null) {
      return null;
    }
    const target = resolveLiveItem(options?.mesh ?? plane.mesh);
    return target === null ? null : { target, plane };
  };

  const onError = (err: unknown) => {
    if (!isDisposed()) {
      state.update({ error: errorMessage(err) });
    }
  };

  return {
    detectSymmetry: defineAsyncCommand({
      id: "transform:detect-symmetry",
      label: "Detect Symmetry Plane",
      // Read-only detection: allowed on locked meshes and records no history step.
      canExecute: (mesh) => !host.runner.busy && resolveLiveTarget(mesh) !== null,
      execute: async (mesh) => {
        const target = resolveLiveTarget(mesh);
        if (host.runner.busy || target === null) {
          return undefined;
        }
        return host.runner.run(
          {
            id: "transform:detect-symmetry",
            label: "Detect Symmetry Plane",
            detail: target.name,
            recordHistory: false,
            onError,
          },
          async (ctx) => {
            state.update({ error: null });
            const { answer: report, matrix } = await askInPlace(host.store, target.mesh, () =>
              runDetectSymmetryPlane(host.store, target.mesh),
            );
            if (ctx.signal.aborted || isDisposed() || !host.store.getSnapshot().meshes.has(target.mesh)) {
              return undefined;
            }
            const local = planeToLocal(matrix, report.planePoint, report.planeNormal);
            const shown: SymmetryPlaneShown = {
              mesh: target.mesh,
              point: local.point,
              normal: local.normal,
              errorRms: report.symmetryErrorRms,
              score: report.symmetryScore,
            };
            host.document.setSymmetry(shown);
            state.update({ error: null });
            return shown;
          },
        );
      },
    }),

    mirrorAcrossSymmetry: defineAsyncCommand({
      id: "transform:mirror-across-symmetry",
      label: "Mirror Across Symmetry",
      canExecute: (options) => mayChange(resolveSymmetryMirror(options)?.target),
      execute: async (options) => {
        const resolved = resolveSymmetryMirror(options);
        if (resolved === null) {
          return undefined;
        }
        return host.runner.run(
          {
            id: "transform:mirror-across-symmetry",
            label: "Mirror Across Symmetry",
            detail: resolved.target.name,
            changes: [resolved.target.mesh],
            onError,
          },
          async (ctx) => {
            state.update({ error: null });
            const views = host.store.scene.views(resolved.target.mesh);
            if (liveVertexIds(Math.floor(views.positions().length / 3), views.indices()).length === 0) {
              ctx.markNoOp();
              return false;
            }
            const worldPlane = planeToWorld(
              host.store.scene.matrix4(resolved.plane.mesh),
              resolved.plane.point,
              resolved.plane.normal,
            );
            await mirrorMesh(host.store, resolved.target.mesh, worldPlane);
            return ctx.signal.aborted || isDisposed() ? undefined : true;
          },
        );
      },
    }),
  };
}
