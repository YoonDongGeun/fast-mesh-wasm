// Primitive fitting and datum alignment commands backed by `EditorDocument.metrology`.
// An edit in which the engine changed nothing leaves no undo step (see `Edits`).
import type {
  FittedPrimitive,
  FittedPrimitiveReport,
  MeshHandle,
  Placement,
  PrimitiveKindInput,
  Vec3,
} from "fast-mesh-wasm";
import type { Item } from "../../document/editor-document";
import { type AsyncEditorCommand, type CommandContext, defineAsyncCommand } from "../define-command";

export interface PrimitiveFitCommandDeps {
  readonly host: Pick<CommandContext, "store" | "document" | "runner">;
  isDisposed(): boolean;
  resolveLiveTarget(mesh?: MeshHandle): Item | null;
  resolveMutableTarget(mesh?: MeshHandle): Item | null;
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

export interface InspectPrimitiveFitCommands {
  readonly fitPrimitive: AsyncEditorCommand<[options?: FitPrimitiveCommandOptions], FittedPrimitiveReport | undefined>;
  readonly alignToFittedPrimitive: AsyncEditorCommand<
    [options?: AlignToFittedPrimitiveCommandOptions],
    Placement | undefined
  >;
  clearFittedPrimitive(): void;
}

export function createPrimitiveFitCommands(deps: PrimitiveFitCommandDeps): InspectPrimitiveFitCommands {
  const { host, isDisposed, resolveLiveTarget, resolveMutableTarget } = deps;

  return {
    fitPrimitive: defineAsyncCommand({
      id: "inspect:fit-primitive",
      label: "Fit Primitive",
      canExecute: (options) =>
        !host.runner.busy &&
        resolveLiveTarget(options?.mesh) !== null &&
        typeof host.store.scene.inspect?.fitPrimitive === "function",
      execute: async (options) => {
        const target = resolveLiveTarget(options?.mesh);
        const inspectDomain = host.store.scene.inspect;
        if (host.runner.busy || target === null || typeof inspectDomain?.fitPrimitive !== "function") {
          return undefined;
        }
        return host.runner.run(
          { id: "inspect:fit-primitive", label: "Fit Primitive", detail: target.name, recordHistory: false },
          async (ctx) => {
            const report = await Promise.resolve(
              inspectDomain.fitPrimitive!(target.mesh, { kind: options?.kind ?? "auto" }),
            );
            if (ctx.signal.aborted || isDisposed() || !host.store.getSnapshot().meshes.has(target.mesh)) {
              return undefined;
            }
            host.document.setMetrology({
              fittedPrimitive: { mesh: target.mesh, report },
              showPrimitiveOverlay: options?.showOverlay ?? true,
            });
            return report;
          },
        );
      },
    }),

    alignToFittedPrimitive: defineAsyncCommand({
      id: "inspect:align-to-fitted-primitive",
      label: "Align to Fitted Primitive",
      canExecute: (options) => {
        const target = resolveMutableTarget(options?.mesh);
        const primitive =
          options?.primitive ?? host.document.getSnapshot().metrology.fittedPrimitive?.report.primitive ?? null;
        return (
          target !== null &&
          primitive !== null &&
          typeof host.store.scene.inspect?.alignToFittedPrimitive === "function"
        );
      },
      execute: async (options) => {
        const target = resolveMutableTarget(options?.mesh);
        const primitive =
          options?.primitive ?? host.document.getSnapshot().metrology.fittedPrimitive?.report.primitive ?? null;
        const inspectDomain = host.store.scene.inspect;
        if (target === null || primitive === null || typeof inspectDomain?.alignToFittedPrimitive !== "function") {
          return undefined;
        }
        return host.runner.run(
          {
            id: "inspect:align-to-fitted-primitive",
            label: "Align to Fitted Primitive",
            detail: target.name,
            recordHistory: true,
          },
          async (ctx) => {
            const placement = await Promise.resolve(
              inspectDomain.alignToFittedPrimitive!(
                target.mesh,
                primitive,
                options?.targetAxis ?? [0, 0, 1],
                options?.targetOrigin ?? [0, 0, 0],
              ),
            );
            if (ctx.signal.aborted || isDisposed()) {
              return undefined;
            }
            host.store.commitFrame();
            return placement;
          },
        );
      },
    }),

    clearFittedPrimitive(): void {
      if (isDisposed()) {
        return;
      }
      host.document.setMetrology({ fittedPrimitive: null });
    },
  };
}
