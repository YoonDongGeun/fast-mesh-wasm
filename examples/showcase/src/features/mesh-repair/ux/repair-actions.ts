// The repair panel's actions, delegating core operations directly to
// `editor.commands.repair` while running interactive Selective heal and Join
// through the shared `useRepairRunner` (`editor.runner`).
import type { FillContinuity, MeshHandle, RepairOp, RepairReport, Scene } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import type { AppState, Item } from "../../../app/state/app-state";
import type { Editor } from "../../../editor-core";
import type { LengthUnit } from "../../../shared/ux/units";
import { joinMeshes } from "./join";
import { buildSelectiveHealOps, formatHealerDelta, healerCountsOf, type SelectiveHealCategory } from "./mesh-healer";
import { type AnalysisSummary, describeJoin, describeReport, plural, summarize } from "./repair-summary";
import { type LiveRepairAnalysis, MAX_LISTED } from "./use-repair-analysis";
import type { HoleTarget, RepairLoopPicks } from "./use-repair-loop-picks";
import { ANY_SIZE, type RepairOptions, voxelSizeField } from "./use-repair-options";
import type { RepairRunner } from "./use-repair-runner";

/** The boundary continuity grade of a fill: G0 flat, G1 tangent, G2 curvature. */
export function continuityGrade(continuity: FillContinuity): string {
  return continuity === "flat" ? "G0" : continuity === "tangent" ? "G1" : "G2";
}

/** The panel's actions for this render (they read its current options, picks and busy state). */
export function repairActions(ctx: {
  editor: Editor;
  app: AppState;
  scene: Scene | WorkerScene;
  store: SceneStore;
  mesh: MeshHandle | null;
  items: readonly Item[];
  units: LengthUnit;
  options: RepairOptions;
  runner: RepairRunner;
  live: LiveRepairAnalysis;
  picks: RepairLoopPicks;
  /** The live analysis summary of `mesh` (`null` while there is none). */
  summary: AnalysisSummary | null;
  holeTargets: readonly HoleTarget[];
}) {
  const { editor, app, scene, store, mesh, items, units, options, runner, live, picks, summary, holeTargets } = ctx;
  const cmd = editor.commands.repair;
  const { busy, runGuarded, showReport, setHealerDelta } = runner;
  const { analyze, setSelfIntersects, checkSelfIntersections } = live;

  const run = async (op: RepairOp) => {
    if (mesh === null) {
      return;
    }
    await cmd.runOp.execute(op, mesh);
  };

  const fillContinuity = async () => {
    if (mesh === null) {
      return;
    }
    if (picks.continuityLoop === "all") {
      await cmd.fillAllHoles.execute({ mesh });
    } else {
      await cmd.fillHole.execute({ mesh, loopIndex: Number(picks.continuityLoop) });
    }
    void analyze(mesh);
  };

  const bridgePartialArcs = async () => {
    if (mesh === null || picks.partialA === "" || picks.partialB === "") {
      return;
    }
    const targetA = holeTargets[Number(picks.partialA)];
    const targetB = holeTargets[Number(picks.partialB)];
    if (targetA === undefined || targetB === undefined) {
      return;
    }
    await cmd.bridgePartialArcs.execute({
      mesh,
      loopAVertices: targetA.vertices ?? [],
      loopBVertices: targetB.vertices ?? [],
      loopAIndex: targetA.loopIndex,
      loopBIndex: targetB.loopIndex,
    });
    void analyze(mesh);
  };

  // One "Auto repair" click via `editor.commands.repair.autoRepair`.
  const autoRepair = async () => {
    if (mesh === null) {
      return;
    }
    await cmd.autoRepair.execute({ mesh, checkSelfIntersections });
    void analyze(mesh);
  };

  /** Runs only the checked healing stages, in one undo step, with the before/after delta. */
  const selectiveHeal = async (cats: Record<SelectiveHealCategory, boolean>) => {
    if (mesh === null || busy !== null) {
      return;
    }
    const ops = buildSelectiveHealOps(cats, {
      weldTolerance: options.weldTolerance,
      minTriangles: options.minTriangles,
      maxEdges: options.maxEdges,
      fair: options.fair,
      anySize: ANY_SIZE,
      selfIntersectionMode: options.healSiMode,
      siVoxelSize: options.siVoxelSize,
    });
    if (ops.length === 0) return;
    await runGuarded(
      "Selective heal",
      async (target) => {
        const { weldTolerance } = options;
        const inspectSi = checkSelfIntersections || cats.resolveSelfIntersections;
        const aBefore = await scene.analyze(target, {
          weldTolerance,
          maxListed: MAX_LISTED,
          selfIntersection: inspectSi,
        });
        const beforeExtra = healerCountsOf(scene, target, aBefore);
        const reports = (await store.repair(target, ops)) as RepairReport[];
        const aAfter = await scene.analyze(target, {
          weldTolerance,
          maxListed: MAX_LISTED,
          selfIntersection: inspectSi,
        });
        const afterExtra = healerCountsOf(scene, target, aAfter);
        const beforeSummary = summarize(aBefore);
        const afterSummary = summarize(aAfter);
        const delta = formatHealerDelta(beforeSummary, afterSummary, beforeExtra, afterExtra);
        const stageLines = ops.map((op, i) => describeReport(op.op, reports[i]!, units));
        const line = `Selective heal (${plural(ops.length, "stage")}, one undo step): ${delta}. ${stageLines.join("; ")}`;
        setSelfIntersects(aAfter.selfIntersects);
        setHealerDelta({ mesh: target, text: delta });
        showReport(target, line, false);
        void analyze(target);
      },
      (message) => `Selective heal failed: ${message}`,
      "repair:selective-heal",
    );
  };

  const runJoin = async (source: Item, loopA: number, loopB: number) => {
    if (mesh === null || busy !== null) {
      return;
    }
    const target = summary?.holes[loopA] ?? null;
    const from = picks.sourceSummary?.holes[loopB] ?? null;
    if (target === null || from === null) {
      return;
    }
    const targetName = items.find((i) => i.mesh === mesh)?.name ?? "mesh";
    await runGuarded(
      "Join",
      async (into) => {
        const r = await joinMeshes(store, app, into, source, {
          loopA: target.id,
          loopB: from.id,
          maxEdges: options.loopMax,
        });
        // The queue advances: the next secondary seeds itself.
        picks.setJoinSource("");
        const fate = store.isRestorable(source.mesh)
          ? "undo brings it back"
          : "for good: the join is too large for the undo memory";
        showReport(into, `${describeJoin(r)} — ${source.name} removed (${fate})`, false);
      },
      (message) => `Join ${source.name} into ${targetName} failed: ${message}`,
      "repair:join",
    );
  };

  return {
    weld: () => run({ op: "weld", tolerance: options.weldTolerance }),
    removeDegenerate: () => run({ op: "removeDegenerate" }),
    orient: () => run({ op: "orient" }),
    removeSmallComponents: () => run({ op: "removeSmallComponents", minTriangles: options.minTriangles }),
    fillHoles: () =>
      run({
        op: "fillHoles",
        fair: options.fair,
        maxEdges: options.maxEdges > 0 ? options.maxEdges : ANY_SIZE,
      }),
    fillContinuity,
    makeManifold: () => run({ op: "makeManifold" }),
    cleanupSlivers: () => run({ op: "cleanupSlivers" }),
    resolveSelfIntersections: () =>
      run({
        op: "resolveSelfIntersections",
        mode: options.healSiMode,
        ...(options.healSiMode === "voxelHeal" ? voxelSizeField(options.siVoxelSize) : {}),
      }),
    autoRepair,
    selectiveHeal,
    /** Stitches the two picked holes of this mesh with a tube. */
    bridgeLoops: () => {
      const a = summary?.holes[Number(picks.bridgeA)] ?? null;
      const b = summary?.holes[Number(picks.bridgeB)] ?? null;
      if (a !== null && b !== null) {
        void run({ op: "bridgeLoops", loops: [a.id, b.id], maxEdges: options.loopMax });
      }
    },
    bridgePartialArcs,
    /** Copies the picked source into this mesh, bridges the picked loops and removes the source. */
    join: () => {
      const source = items.find((i) => i.id === picks.joinSource) ?? null;
      if (source !== null) {
        void runJoin(source, Number(picks.joinLoopA), Number(picks.joinLoopB));
      }
    },
  };
}
