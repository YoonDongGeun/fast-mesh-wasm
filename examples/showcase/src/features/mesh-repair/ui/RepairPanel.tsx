// The repair panel for the selected mesh: its analysis (holes and their
// sizes, orientation, components, non-manifold and degenerate elements),
// refreshed whenever its triangles change (a repair, its undo), the 3D
// overlays drawing those issues on the mesh, and sections bound directly to
// `editor.commands.repair`.
import type { Scene } from "fast-mesh-wasm";
import { useScene, useSelection } from "fast-mesh-wasm/react";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { useRef } from "react";
import {
  useDocument,
  useEditor,
  useRegisterCommands,
  useStoreSlice,
  useUnlock,
  useView,
} from "../../../editor-core/react";
import { unfold } from "../../../shared/ux/unfold";
import { LockedNote } from "../../../shared/ui/LockedNote";
import { useRepairAnalysis } from "../ux/use-repair-analysis";
import { holeTargetsOf, useRepairLoopPicks } from "../ux/use-repair-loop-picks";
import { useRepairRunner } from "../ux/use-repair-runner";
import { useSurfaceCleanup } from "../ux/use-surface-cleanup";
import { MeshHealerSection } from "./MeshHealerSection";
import {
  collectHealthIssues,
  RepairAnalysisDetails,
  RepairOverlayToggles,
} from "./RepairAnalysisSection";
import { RepairBridgeJoinSection } from "./RepairBridgeJoinSection";
import { RepairHealthBanner } from "./RepairHealthBanner";
import { RepairOperationsSection } from "./RepairOperationsSection";
import { RepairQuickActionsSection } from "./RepairQuickActionsSection";
import { SurfaceCleanupSection } from "./SurfaceCleanupSection";
import { WrapSection } from "./WrapSection";

export function RepairPanel(props: { scene: Scene | WorkerScene; inDrawer?: boolean }) {
  const { scene, inDrawer = false } = props;
  const editor = useEditor();
  const unlock = useUnlock();
  const store = useScene();
  const [selection] = useSelection();
  const items = useDocument((s) => s.items);
  const item = items.find((i) => i.mesh === selection) ?? null;
  const mesh = item?.mesh ?? null;
  const units = useView((s) => s.units);
  const repairAnalysis = useDocument((s) => s.repairAnalysis);
  const weldTolerance = useStoreSlice(editor.commands.repair.state, (s) => s.weldTolerance);

  const runner = useRepairRunner(mesh);
  const live = useRepairAnalysis({
    scene,
    store,
    mesh,
    weldTolerance,
    onTriangleChange: runner.noteTriangleChange,
  });
  const picks = useRepairLoopPicks({ scene, mesh, items, analysis: live.analysis });
  const cleanup = useSurfaceCleanup({ store, item, units, runner, live });
  const wrapRef = useRef<HTMLDetailsElement>(null);
  useRegisterCommands({ "repair:wrap": () => unfold(wrapRef.current) });

  const s = live.analysis?.mesh === mesh ? live.analysis.summary : null;
  const rawLoops = repairAnalysis?.mesh === mesh ? repairAnalysis.analysis.loops : [];
  const holeTargets = holeTargetsOf(s, rawLoops);

  if (item === null || mesh === null) {
    return (
      <section className="panel repair-panel-modern" aria-label="Repair" data-tour="repair">
        {!inDrawer ? <h2>Repair</h2> : null}
        <p className="muted">Select a mesh to analyse and repair it.</p>
      </section>
    );
  }

  const disabled = runner.busy !== null || item.locked;
  const issueTags = collectHealthIssues(s, live.selfIntersects);
  const hasIssues = issueTags.length > 0;
  const refreshAnalysis = () => {
    void live.analyze(mesh);
  };

  return (
    <section className="panel repair-panel-modern" aria-label="Repair" data-repair={item.name} data-tour="repair">
      {!inDrawer ? (
        <header className="panel-head">
          <h2>Repair</h2>
        </header>
      ) : null}

      <LockedNote item={item} onUnlock={unlock} />
      <RepairHealthBanner
        item={item}
        summary={s}
        issueCount={issueTags.length}
        analyzing={live.analyzing}
        selfIntersects={live.selfIntersects}
        checkSelfIntersections={live.checkSelfIntersections}
        onAnalyze={refreshAnalysis}
        onToggleSelfIntersections={live.toggleSelfIntersections}
      />

      <RepairQuickActionsSection
        mesh={mesh}
        summary={s}
        checkSelfIntersections={live.checkSelfIntersections}
        onAfterAutoRepair={refreshAnalysis}
        disabled={disabled}
      />

      {runner.busy !== null ? (
        <p className="busy small" data-repair-busy={runner.busy}>
          {runner.busy}: computing… <span className="progress" aria-hidden="true" />
        </p>
      ) : runner.report !== null && runner.report.mesh === mesh ? (
        <p className={runner.report.failed ? "report error small" : "report small"} data-repair-report>
          {runner.report.line} <span className="muted">(undo with Ctrl+Z)</span>
        </p>
      ) : null}

      <div className="inspect-accordions repair-accordions">
        <details className="inspect-accordion" open={hasIssues}>
          <summary>Analysis Details</summary>
          <RepairAnalysisDetails
            summary={s}
            analyzing={live.analyzing}
            selfIntersects={live.selfIntersects}
            checkSelfIntersections={live.checkSelfIntersections}
            onToggleSelfIntersections={live.toggleSelfIntersections}
            unit={units}
          />
        </details>

        {s !== null ? (
          <details className="inspect-accordion">
            <summary>3D Overlays &amp; Selective Heal</summary>
            <RepairOverlayToggles summary={s} />
            <MeshHealerSection
              scene={scene}
              mesh={mesh}
              rawAnalysis={repairAnalysis?.mesh === mesh ? repairAnalysis.analysis : null}
              summary={s}
              disabled={disabled}
              deltaLine={runner.healerDelta?.mesh === mesh ? runner.healerDelta.text : null}
              onRunSelective={(cats) => runner.selectiveHeal({ scene, store, units, live, cats })}
            />
          </details>
        ) : null}

        <details className="inspect-accordion">
          <summary>Individual Operations</summary>
          <RepairOperationsSection
            mesh={mesh}
            units={units}
            picks={picks}
            holeTargets={holeTargets}
            onAfterFillContinuity={refreshAnalysis}
            disabled={disabled}
          />
        </details>

        <details className="inspect-accordion">
          <summary>Surface Cleanup (Denoise &amp; Delaunay)</summary>
          <SurfaceCleanupSection cleanup={cleanup} disabled={disabled} />
        </details>

        <details className="inspect-accordion" open={picks.queue.some((q) => q !== null)}>
          <summary>Bridge &amp; Join Loops</summary>
          <RepairBridgeJoinSection
            item={item}
            items={items}
            summary={s}
            holeTargets={holeTargets}
            picks={picks}
            onAfterBridgePartialArcs={refreshAnalysis}
            onJoin={() => void runner.join({ store, items, summary: s, picks })}
            disabled={disabled}
          />
        </details>

        <details ref={wrapRef} className="inspect-accordion">
          <summary>Wrap Envelope</summary>
          <div className="ops">
            {/* The envelope is a mesh of its own. */}
            <WrapSection
              store={store}
              items={items}
              activeItem={item}
              units={units}
              disabled={runner.busy !== null}
            />
          </div>
        </details>
      </div>
    </section>
  );
}
