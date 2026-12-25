// Thin React bridge over `editor.runner` and `editor.commands.repair.state`
// for the repair panel's busy label, report line, Mesh Healer delta,
// external-change grace timer, and interactive `selectiveHeal` / `join` flows.
import type { MeshHandle, RepairReport, Scene } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { useCallback, useEffect, useRef } from "react";
import type { HealerDeltaLine, RepairReportLine } from "../../../editor-core/commands";
import { useCommandRunner, useEditor, useStoreSlice } from "../../../editor-core/react";
import { inspect } from "../../../editor-core/state/readouts";
import type { Item } from "../../../editor-core/state/types";
import { AUTO_REPAIR_ANY_SIZE } from "../../../shared/domain/repair-options";
import type { LengthUnit } from "../../../shared/ux/units";
import { joinMeshes } from "./join";
import { buildSelectiveHealOps, formatHealerDelta, healerCountsOf, type SelectiveHealCategory } from "./mesh-healer";
import { type AnalysisSummary, describeJoin, describeReport, plural, summarize } from "./repair-summary";
import { type LiveRepairAnalysis, MAX_LISTED } from "./use-repair-analysis";
import type { RepairLoopPicks } from "./use-repair-loop-picks";

export type { HealerDeltaLine, RepairReportLine };

/** How long after an op its own triangle change may still arrive (it has none when nothing changed). */
const OWN_CHANGE_MS = 1000;

export function useRepairRunner(mesh: MeshHandle | null) {
  const editor = useEditor();
  const cmd = editor.commands.repair;
  const runnerSnap = useCommandRunner(editor);
  const repairSnap = useStoreSlice(cmd.state, (s) => s);
  const own = useRef<{ pending: boolean; active: boolean; timer?: ReturnType<typeof setTimeout> }>({
    pending: false,
    active: false,
  });

  useEffect(() => {
    const sync = () => {
      const snap = editor.runner.getSnapshot();
      const isRepair = snap.busy && (snap.activeId?.startsWith("repair:") ?? false);
      if (isRepair) {
        clearTimeout(own.current.timer);
        own.current.pending = true;
        own.current.active = true;
      } else if (own.current.active && !snap.busy) {
        own.current.active = false;
        clearTimeout(own.current.timer);
        own.current.timer = undefined;
        if (own.current.pending) {
          own.current.timer = setTimeout(() => {
            own.current.timer = undefined;
            own.current.pending = false;
          }, OWN_CHANGE_MS);
        }
      }
    };
    sync();
    const unsub = editor.runner.subscribe(sync);
    return () => {
      unsub();
      clearTimeout(own.current.timer);
    };
  }, [editor]);

  /** A triangle change of the panel's mesh arrived: the op's own keeps its report, any other clears it. */
  const noteTriangleChange = useCallback(() => {
    const snap = editor.runner.getSnapshot();
    const inRepair = snap.busy && (snap.activeId?.startsWith("repair:") ?? false);
    if (inRepair || own.current.pending) {
      own.current.pending = false;
    } else {
      cmd.clearReport();
    }
  }, [editor, cmd]);

  const showReport = useCallback(
    (target: MeshHandle, line: string, failed: boolean) => {
      cmd.showReport(target, line, failed);
    },
    [cmd],
  );

  const setHealerDelta = useCallback(
    (delta: HealerDeltaLine | null) => {
      cmd.patch({ healerDelta: delta });
    },
    [cmd],
  );

  /**
   * Runs `body` on the panel's mesh through `editor.runner` (one busy op at a
   * time). `more`: the meshes it changes besides.
   */
  const runGuarded = async (
    label: string,
    body: (target: MeshHandle) => Promise<void>,
    failure: (message: string) => string,
    id = "repair:panel",
    more: readonly MeshHandle[] = [],
  ) => {
    if (mesh === null || editor.runner.busy) {
      return;
    }
    const target = mesh;
    await editor.runner.run(
      {
        id,
        label,
        changes: [target, ...more],
        onError: (err) => {
          showReport(target, failure(err instanceof Error ? err.message : String(err)), true);
        },
      },
      async () => {
        inspect.repair.busy = label;
        try {
          await body(target);
        } finally {
          if (inspect.repair.busy === label) {
            inspect.repair.busy = null;
          }
        }
      },
    );
  };

  /** Runs only the checked healing stages, in one undo step, with the before/after delta. */
  const selectiveHeal = async (args: {
    scene: Scene | WorkerScene;
    store: SceneStore;
    units: LengthUnit;
    live: LiveRepairAnalysis;
    cats: Record<SelectiveHealCategory, boolean>;
  }) => {
    const { scene, store, units, live, cats } = args;
    if (mesh === null || editor.runner.busy) {
      return;
    }
    const options = cmd.state.getSnapshot();
    const ops = buildSelectiveHealOps(cats, {
      weldTolerance: options.weldTolerance,
      minTriangles: options.minTriangles,
      maxEdges: options.maxEdges,
      fair: options.fair,
      anySize: AUTO_REPAIR_ANY_SIZE,
      selfIntersectionMode: options.healSiMode,
      siVoxelSize: options.siVoxelSize,
    });
    if (ops.length === 0) return;
    await runGuarded(
      "Selective heal",
      async (target) => {
        const inspectSi = live.checkSelfIntersections || cats.resolveSelfIntersections;
        const aBefore = await scene.analyze(target, {
          weldTolerance: options.weldTolerance,
          maxListed: MAX_LISTED,
          selfIntersection: inspectSi,
        });
        const beforeExtra = healerCountsOf(scene, target, aBefore);
        const reports = (await store.repair(target, ops)) as RepairReport[];
        const aAfter = await scene.analyze(target, {
          weldTolerance: options.weldTolerance,
          maxListed: MAX_LISTED,
          selfIntersection: inspectSi,
        });
        const afterExtra = healerCountsOf(scene, target, aAfter);
        const delta = formatHealerDelta(summarize(aBefore), summarize(aAfter), beforeExtra, afterExtra);
        const stageLines = ops.map((op, i) => describeReport(op.op, reports[i]!, units));
        const line = `Selective heal (${plural(ops.length, "stage")}, one undo step): ${delta}. ${stageLines.join("; ")}`;
        live.setSelfIntersects(aAfter.selfIntersects);
        setHealerDelta({ mesh: target, text: delta });
        showReport(target, line, false);
        void live.analyze(target);
      },
      (message) => `Selective heal failed: ${message}`,
      "repair:selective-heal",
    );
  };

  /** Copies the picked source into this mesh, bridges the picked loops and removes the source. */
  const join = async (args: {
    store: SceneStore;
    items: readonly Item[];
    summary: AnalysisSummary | null;
    picks: RepairLoopPicks;
  }) => {
    const { store, items, summary, picks } = args;
    const source = items.find((i) => i.id === picks.joinSource) ?? null;
    if (mesh === null || editor.runner.busy || source === null) {
      return;
    }
    const target = summary?.holes[Number(picks.joinLoopA)] ?? null;
    const from = picks.sourceSummary?.holes[Number(picks.joinLoopB)] ?? null;
    if (target === null || from === null) {
      return;
    }
    const targetName = items.find((i) => i.mesh === mesh)?.name ?? "mesh";
    const { loopMax } = cmd.state.getSnapshot();
    await runGuarded(
      "Join",
      async (into) => {
        const r = await joinMeshes(store, editor, into, source, {
          loopA: target.id,
          loopB: from.id,
          maxEdges: loopMax,
        });
        picks.setJoinSource("");
        const fate = store.isRestorable(source.mesh)
          ? "undo brings it back"
          : "for good: the join is too large for the undo memory";
        showReport(into, `${describeJoin(r)} — ${source.name} removed (${fate})`, false);
      },
      (message) => `Join ${source.name} into ${targetName} failed: ${message}`,
      "repair:join",
      [source.mesh],
    );
  };

  const busy = runnerSnap.busy ? (runnerSnap.activeLabel ?? "Running") : null;
  return {
    busy,
    report: repairSnap.report,
    healerDelta: repairSnap.healerDelta,
    noteTriangleChange,
    showReport,
    runGuarded,
    selectiveHeal,
    join,
  };
}

export type RepairRunner = ReturnType<typeof useRepairRunner>;
