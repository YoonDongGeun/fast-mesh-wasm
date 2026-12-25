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
import { askInPlace } from "../../../engine/ops/ask-in-place";
import { fitAt } from "../../../shared/domain/primitive-fit";
import type { Item } from "../../document/editor-document";
import { mayChange } from "../../lock-guard";
import { type AsyncEditorCommand, type CommandContext, defineAsyncCommand } from "../define-command";

export interface PrimitiveFitCommandDeps {
  readonly host: Pick<CommandContext, "store" | "document" | "runner">;
  isDisposed(): boolean;
  resolveLiveTarget(mesh?: MeshHandle): Item | null;
  /** The mesh a command is to change: {@link resolveLiveTarget}, but none while another command runs. */
  resolveTarget(mesh?: MeshHandle): Item | null;
}

export interface FitPrimitiveCommandOptions {
  readonly mesh?: MeshHandle;
  readonly kind?: PrimitiveKindInput;
  readonly showOverlay?: boolean;
}

export interface AlignToFittedPrimitiveCommandOptions {
  readonly mesh?: MeshHandle;
  /** In world coordinates, as the mesh lies now; by default the one that was fitted to it. */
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
  const { host, isDisposed, resolveLiveTarget, resolveTarget } = deps;

  /** The primitive that was fitted to a mesh, where the mesh lies now. */
  const fittedTo = (mesh: MeshHandle): FittedPrimitive | null => {
    const fit = host.document.getSnapshot().metrology.fittedPrimitive;
    return fit?.mesh === mesh ? fitAt(fit, host.store.scene.matrix4(mesh)).report.primitive : null;
  };

  const resolveAlign = (options?: AlignToFittedPrimitiveCommandOptions): Item | null => {
    const target = resolveTarget(options?.mesh);
    if (target === null || typeof host.store.scene.inspect?.alignToFittedPrimitive !== "function") {
      return null;
    }
    return options?.primitive !== undefined || fittedTo(target.mesh) !== null ? target : null;
  };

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
        if (host.runner.busy || target === null || typeof host.store.scene.inspect?.fitPrimitive !== "function") {
          return undefined;
        }
        return host.runner.run(
          { id: "inspect:fit-primitive", label: "Fit Primitive", detail: target.name, recordHistory: false },
          async (ctx) => {
            const { mesh } = target;
            const { answer: report, matrix } = await askInPlace(host.store, mesh, () =>
              host.store.scene.inspect!.fitPrimitive!(mesh, { kind: options?.kind ?? "auto" }),
            );
            if (ctx.signal.aborted || isDisposed() || !host.store.getSnapshot().meshes.has(mesh)) {
              return undefined;
            }
            host.document.setMetrology({
              fittedPrimitive: { mesh, report, matrix },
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
      canExecute: (options) => mayChange(resolveAlign(options)),
      execute: async (options) => {
        const target = resolveAlign(options);
        if (target === null) {
          return undefined;
        }
        return host.runner.run(
          {
            id: "inspect:align-to-fitted-primitive",
            label: "Align to Fitted Primitive",
            detail: target.name,
            changes: [target.mesh],
          },
          async (ctx) => {
            const primitive = options?.primitive ?? fittedTo(target.mesh);
            if (primitive === null) {
              ctx.markNoOp();
              return undefined;
            }
            const placement = await host.store.scene.inspect!.alignToFittedPrimitive!(
              target.mesh,
              primitive,
              options?.targetAxis ?? [0, 0, 1],
              options?.targetOrigin ?? [0, 0, 0],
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
