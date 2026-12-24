// Simplify, subdivide, and isotropic remesh commands (0-change steps suppressed by Rust `end_step()`).
import type { IsotropicRemeshOptions, SimplifyReport, SubdivideReport, SurfaceRemeshReport } from "fast-mesh-wasm";
import { trianglesOf } from "../../../engine/ops/live-triangles";
import { runIsotropicRemesh, runSimplify, runSubdivide } from "../../../engine/workbench-ops";
import { describeReport } from "../../../shared/domain/repair-metrics";
import type { Item } from "../../document/editor-document";
import { type AsyncEditorCommand, defineAsyncCommand } from "../define-command";
import {
  clampRemeshIterations,
  defaultTargetEdge,
  describeIsotropicRemesh,
  meanEdgeStats,
  resolveMutableTarget,
} from "./format";
import {
  DEFAULT_CREASE_ANGLE_DEG,
  type ModelingCommandDeps,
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

  const resolveRemeshArgs = (
    options?: RemeshCommandOptions,
  ): { target: Item; remeshOptions: IsotropicRemeshOptions } | null => {
    const target = resolveMutableTarget(host, options?.mesh);
    if (target === null) {
      return null;
    }
    const snap = state.getSnapshot();
    let stats: { triangles: number; meanEdge: number };
    try {
      const views = host.store.scene.views(target.mesh);
      stats = meanEdgeStats(views.positions(), views.indices());
    } catch {
      return null;
    }
    if (stats.triangles === 0) {
      return null;
    }
    const targetEdge =
      options?.targetEdge !== undefined
        ? options.targetEdge
        : snap.remeshTargetEdge !== null
          ? snap.remeshTargetEdge
          : defaultTargetEdge(stats.meanEdge);
    if (!(targetEdge > 0) || !Number.isFinite(targetEdge)) {
      return null;
    }
    const preserveCreases = options?.preserveCreases ?? true;
    return {
      target,
      remeshOptions: {
        targetEdgeLength: targetEdge,
        iterations: clampRemeshIterations(options?.iterations ?? snap.remeshIterations),
        lockBoundaries: options?.lockBoundaries ?? true,
        lockCreases: preserveCreases,
        ...(preserveCreases ? { creaseAngleDeg: options?.creaseAngleDeg ?? DEFAULT_CREASE_ANGLE_DEG } : {}),
      },
    };
  };

  return {
    simplify: defineAsyncCommand({
      id: "modeling:simplify",
      label: "Simplify",
      canExecute: (options) => resolveMutableTarget(host, options?.mesh) !== null,
      execute: async (options) => {
        const target = resolveMutableTarget(host, options?.mesh);
        if (target === null) {
          return undefined;
        }
        const snap = state.getSnapshot();
        const liveTris = liveTriangleCount(target);
        const targetTriangles =
          options?.targetTriangles !== undefined
            ? Math.max(1, Math.round(options.targetTriangles))
            : options?.percent !== undefined
              ? simplifyTargetFor(liveTris, options.percent)
              : (options?.mode ?? snap.simplifyMode) === "percent"
                ? simplifyTargetFor(liveTris, snap.simplifyPercent)
                : Math.max(1, Math.round(snap.simplifyTarget));
        const preserveBoundary = options?.preserveBoundary ?? snap.simplifyPreserveBoundary;
        return runStep("modeling:simplify", "Simplify", target.name, async () => {
          const r = await runSimplify({ store: host.store, mesh: target.mesh, targetTriangles, preserveBoundary });
          return { value: r, text: describeReport("simplify", r, host.view.getSnapshot().units) };
        });
      },
    }),

    subdivide: defineAsyncCommand({
      id: "modeling:subdivide",
      label: "Subdivide",
      canExecute: (options) => resolveMutableTarget(host, options?.mesh) !== null,
      execute: async (options) => {
        const target = resolveMutableTarget(host, options?.mesh);
        if (target === null) {
          return undefined;
        }
        const levels = options?.iterations ?? state.getSnapshot().subdivideIterations;
        return runStep("modeling:subdivide", "Subdivide", target.name, async () => {
          const r = await runSubdivide({ store: host.store, mesh: target.mesh, levels });
          return { value: r, text: describeReport("subdivide", r, host.view.getSnapshot().units) };
        });
      },
    }),

    remesh: defineAsyncCommand({
      id: "modeling:remesh",
      label: "Isotropic remesh",
      canExecute: (options) => resolveRemeshArgs(options) !== null,
      execute: async (options) => {
        const resolved = resolveRemeshArgs(options);
        if (resolved === null) {
          return undefined;
        }
        return runStep("modeling:remesh", "Isotropic remesh", resolved.target.name, async () => {
          const r = await runIsotropicRemesh({
            store: host.store,
            mesh: resolved.target.mesh,
            options: resolved.remeshOptions,
          });
          return { value: r, text: describeIsotropicRemesh(r) };
        });
      },
    }),
  };
}
