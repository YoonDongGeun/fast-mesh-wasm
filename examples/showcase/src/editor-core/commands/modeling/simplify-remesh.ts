// Simplify, subdivide, and isotropic remesh commands (0-change steps suppressed by Rust `end_step()`).
import type { SimplifyReport, SubdivideReport, SurfaceRemeshReport } from "fast-mesh-wasm";
import { hasLiveTriangles, trianglesOf } from "../../../engine/ops/live-triangles";
import { runIsotropicRemesh, runSimplify, runSubdivide } from "../../../engine/workbench-ops";
import { describeReport } from "../../../shared/domain/repair-metrics";
import type { Item } from "../../document/editor-document";
import { mayChange } from "../../lock-guard";
import { type AsyncEditorCommand, defineAsyncCommand } from "../define-command";
import {
  clampRemeshIterations,
  defaultTargetEdge,
  describeIsotropicRemesh,
  meanEdgeStats,
  resolveTarget,
} from "./format";
import {
  DEFAULT_CREASE_ANGLE_DEG,
  type ModelingCommandDeps,
  type ModelingCommandState,
  type RemeshCommandOptions,
  type SimplifyCommandOptions,
  simplifyTargetFor,
  type SubdivideCommandOptions,
} from "./state";

export interface ModelingSimplifyRemeshCommands {
  readonly simplify: AsyncEditorCommand<[options?: SimplifyCommandOptions], SimplifyReport | undefined>;
  readonly subdivide: AsyncEditorCommand<[options?: SubdivideCommandOptions], SubdivideReport | undefined>;
  readonly remesh: AsyncEditorCommand<[options?: RemeshCommandOptions], SurfaceRemeshReport | undefined>;
}

export function createSimplifyRemeshCommands(deps: ModelingCommandDeps): ModelingSimplifyRemeshCommands {
  const { host, state, runStep } = deps;

  const liveTriangleCount = (target: Item): number => {
    try {
      return trianglesOf(host.store.scene, target.mesh);
    } catch {
      return target.triangles;
    }
  };

  /** The triangles to leave: a share is one of those that the mesh has now. */
  const trianglesToLeave = (
    target: Item,
    { targetTriangles, percent, mode }: SimplifyCommandOptions,
    set: ModelingCommandState,
  ): number => {
    const share = percent ?? ((mode ?? set.simplifyMode) === "percent" ? set.simplifyPercent : undefined);
    return targetTriangles === undefined && share !== undefined
      ? simplifyTargetFor(liveTriangleCount(target), share)
      : Math.max(1, Math.round(targetTriangles ?? set.simplifyTarget));
  };

  /** The edge length to remesh to: the one asked for, or else the mean one that the mesh has now. */
  const edgeToAimAt = (target: Item, asked: number | null): number | null => {
    const views = host.store.scene.views(target.mesh);
    const indices = views.indices();
    if (!hasLiveTriangles(indices)) {
      return null;
    }
    const edge = asked ?? defaultTargetEdge(meanEdgeStats(views.positions(), indices).meanEdge);
    return edge > 0 && Number.isFinite(edge) ? edge : null;
  };

  const resolveRemeshTarget = (options?: RemeshCommandOptions): Item | null => {
    const target = resolveTarget(host, options?.mesh);
    const asked = options?.targetEdge ?? state.getSnapshot().remeshTargetEdge;
    return target === null || edgeToAimAt(target, asked) === null ? null : target;
  };

  return {
    simplify: defineAsyncCommand({
      id: "modeling:simplify",
      label: "Simplify",
      canExecute: (options) => mayChange(resolveTarget(host, options?.mesh)),
      execute: async (options) => {
        const target = resolveTarget(host, options?.mesh);
        if (target === null) {
          return undefined;
        }
        const snap = state.getSnapshot();
        const preserveBoundary = options?.preserveBoundary ?? snap.simplifyPreserveBoundary;
        const step = { id: "modeling:simplify", label: "Simplify", detail: target.name, changes: [target.mesh] };
        return runStep(step, async () => {
          const targetTriangles = trianglesToLeave(target, options ?? {}, snap);
          const r = await runSimplify({ store: host.store, mesh: target.mesh, targetTriangles, preserveBoundary });
          return { value: r, text: describeReport("simplify", r, host.view.getSnapshot().units) };
        });
      },
    }),

    subdivide: defineAsyncCommand({
      id: "modeling:subdivide",
      label: "Subdivide",
      canExecute: (options) => mayChange(resolveTarget(host, options?.mesh)),
      execute: async (options) => {
        const target = resolveTarget(host, options?.mesh);
        if (target === null) {
          return undefined;
        }
        const levels = options?.iterations ?? state.getSnapshot().subdivideIterations;
        const step = { id: "modeling:subdivide", label: "Subdivide", detail: target.name, changes: [target.mesh] };
        return runStep(step, async () => {
          const r = await runSubdivide({ store: host.store, mesh: target.mesh, levels });
          return { value: r, text: describeReport("subdivide", r, host.view.getSnapshot().units) };
        });
      },
    }),

    remesh: defineAsyncCommand({
      id: "modeling:remesh",
      label: "Isotropic remesh",
      canExecute: (options) => mayChange(resolveRemeshTarget(options)),
      execute: async (options) => {
        const target = resolveRemeshTarget(options);
        if (target === null) {
          return undefined;
        }
        const snap = state.getSnapshot();
        const asked = options?.targetEdge ?? snap.remeshTargetEdge;
        const iterations = clampRemeshIterations(options?.iterations ?? snap.remeshIterations);
        const { lockBoundaries = true, preserveCreases: lockCreases = true } = options ?? {};
        const creases = lockCreases ? { creaseAngleDeg: options?.creaseAngleDeg ?? DEFAULT_CREASE_ANGLE_DEG } : {};
        const step = { id: "modeling:remesh", label: "Isotropic remesh", detail: target.name, changes: [target.mesh] };
        return runStep(step, async () => {
          const targetEdgeLength = edgeToAimAt(target, asked);
          if (targetEdgeLength === null) {
            throw new Error("There are no triangles left to remesh.");
          }
          const r = await runIsotropicRemesh({
            store: host.store,
            mesh: target.mesh,
            options: { targetEdgeLength, iterations, lockBoundaries, lockCreases, ...creases },
          });
          return { value: r, text: describeIsotropicRemesh(r) };
        });
      },
    }),
  };
}
