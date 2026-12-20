// Contour slicing and measurement commands backed by `EditorDocument.metrology`.
import type { ContourSlice, MeasureResult, MeshHandle, Vec3 } from "fast-mesh-wasm";
import { worldCenter } from "../../../shared/ux/mesh-center";
import type { Item } from "../../document/editor-document";
import { type AsyncEditorCommand, type CommandContext, defineAsyncCommand } from "../define-command";

export interface ContoursMeasureCommandDeps {
  readonly host: Pick<CommandContext, "store" | "document" | "runner">;
  isDisposed(): boolean;
  resolveLiveTarget(mesh?: MeshHandle): Item | null;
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

export interface InspectContoursMeasureCommands {
  readonly sliceContours: AsyncEditorCommand<[options?: SliceContoursCommandOptions], ContourSlice[] | undefined>;
  readonly measureSelected: AsyncEditorCommand<[mesh?: MeshHandle], MeasureResult | undefined>;
  clearContours(): void;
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

export function createContoursMeasureCommands(deps: ContoursMeasureCommandDeps): InspectContoursMeasureCommands {
  const { host, isDisposed, resolveLiveTarget } = deps;

  return {
    sliceContours: defineAsyncCommand({
      id: "inspect:slice-contours",
      label: "Slice Contours",
      canExecute: (options) => {
        const target = resolveLiveTarget(options?.mesh);
        const inspectDomain = host.store.scene.inspect;
        const count = options?.count ?? 1;
        return (
          !host.runner.busy &&
          target !== null &&
          (count > 1
            ? typeof inspectDomain?.sliceContourStack === "function"
            : typeof inspectDomain?.sliceContours === "function")
        );
      },
      execute: async (options) => {
        const target = resolveLiveTarget(options?.mesh);
        const inspectDomain = host.store.scene.inspect;
        const count = Math.max(1, Math.round(options?.count ?? 1));
        if (
          host.runner.busy ||
          target === null ||
          (count > 1
            ? typeof inspectDomain?.sliceContourStack !== "function"
            : typeof inspectDomain?.sliceContours !== "function")
        ) {
          return undefined;
        }
        return host.runner.run(
          { id: "inspect:slice-contours", label: "Slice Contours", detail: target.name, recordHistory: false },
          async (ctx) => {
            const normal = normalizeNormal(options?.normal);
            const offset = options?.offset ?? 0;
            const origin: [number, number, number] =
              options?.origin !== undefined
                ? [options.origin[0], options.origin[1], options.origin[2]]
                : (() => {
                    const c = worldCenter(host.store.scene, target.mesh);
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
            if (ctx.signal.aborted || isDisposed() || !host.store.getSnapshot().meshes.has(target.mesh)) {
              return undefined;
            }
            host.document.setMetrology({
              contourSlices: { mesh: target.mesh, slices },
              showContoursOverlay: options?.showOverlay ?? true,
            });
            return slices;
          },
        );
      },
    }),

    measureSelected: defineAsyncCommand({
      id: "inspect:measure-selected",
      label: "Measure Mesh",
      canExecute: (mesh) =>
        !host.runner.busy &&
        resolveLiveTarget(mesh) !== null &&
        typeof host.store.scene.inspect?.measure === "function",
      execute: async (mesh) => {
        const target = resolveLiveTarget(mesh);
        const inspectDomain = host.store.scene.inspect;
        if (host.runner.busy || target === null || typeof inspectDomain?.measure !== "function") {
          return undefined;
        }
        return host.runner.run(
          { id: "inspect:measure-selected", label: "Measure Mesh", detail: target.name, recordHistory: false },
          async (ctx) => {
            const result = await Promise.resolve(inspectDomain.measure!(target.mesh));
            if (ctx.signal.aborted || isDisposed() || !host.store.getSnapshot().meshes.has(target.mesh)) {
              return undefined;
            }
            host.document.setMetrology({ measure: { mesh: target.mesh, result } });
            return result;
          },
        );
      },
    }),

    clearContours(): void {
      if (isDisposed()) {
        return;
      }
      host.document.setMetrology({ contourSlices: null });
    },
  };
}
