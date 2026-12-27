// The repair panel for the selected mesh: its analysis (holes and their
// sizes, orientation, components, non-manifold and degenerate elements),
// refreshed whenever its triangles change (a repair, its undo), the 3D
// overlays drawing those issues on the mesh, and what the tool can do about them.
import type { Scene } from "fast-mesh-wasm";
import { useScene } from "fast-mesh-wasm/react";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { useRef } from "react";
import {
  useCommandRunner,
  useDocument,
  useRegisterCommands,
  useSelectedItem,
  useTool,
  useToolPanel,
  useUnlock,
  useView,
} from "../../../editor-core/react";
import { unfold } from "../../../shared/ux/unfold";
import { LockedNote } from "../../../shared/ui/LockedNote";
import { ReportLine } from "../../../shared/ui/ReportLine";
import { RepairTool } from "../tools/repair-tool";
import { holeTargetsOf } from "../ux/repair-summary";
import { useRepairAnalysis } from "../ux/use-repair-analysis";
import { useRepairLoopPicks } from "../ux/use-repair-loop-picks";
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
  const store = useScene();
  const unlock = useUnlock();
  const tool = useTool(RepairTool);
  const { report, checkSelfIntersections } = useToolPanel(tool);
  const runner = useCommandRunner();
  const items = useDocument((s) => s.items);
  const item = useSelectedItem();
  const mesh = item?.mesh ?? null;
  const units = useView((s) => s.units);
  const repairAnalysis = useDocument((s) => s.repairAnalysis);

  const live = useRepairAnalysis({ scene, store, mesh, tool });
  const picks = useRepairLoopPicks({ scene, mesh, items, analysis: live.analysis });
  const wrapRef = useRef<HTMLDetailsElement>(null);
  useRegisterCommands({ "repair:wrap": () => unfold(wrapRef.current) });

  if (item === null || mesh === null) {
    return (
      <section className="panel repair-panel-modern" aria-label="Repair" data-tour="repair">
        {!inDrawer ? <h2>Repair</h2> : null}
        <p className="muted">Select a mesh to analyse and repair it.</p>
      </section>
    );
  }

  const s = live.analysis?.mesh === mesh ? live.analysis.summary : null;
  const rawAnalysis = repairAnalysis?.mesh === mesh ? repairAnalysis.analysis : null;
  const holeTargets = holeTargetsOf(s, rawAnalysis?.loops ?? []);
  const busy = runner.busy ? (runner.activeLabel ?? "Running") : null;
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
        checkSelfIntersections={checkSelfIntersections}
        onAnalyze={refreshAnalysis}
        onToggleSelfIntersections={live.toggleSelfIntersections}
      />

      <RepairQuickActionsSection summary={s} onDone={refreshAnalysis} />

      {busy !== null ? (
        <p className="busy small" data-repair-busy={busy}>
          {busy}: computing… <span className="progress" aria-hidden="true" />
        </p>
      ) : (
        <div className="small">
          <ReportLine report={report?.mesh === mesh ? report : null} />
        </div>
      )}

      <div className="inspect-accordions repair-accordions">
        <details className="inspect-accordion" open={hasIssues}>
          <summary>Analysis Details</summary>
          <RepairAnalysisDetails
            summary={s}
            analyzing={live.analyzing}
            selfIntersects={live.selfIntersects}
            checkSelfIntersections={checkSelfIntersections}
            onToggleSelfIntersections={live.toggleSelfIntersections}
            unit={units}
          />
        </details>

        {s !== null ? (
          <details className="inspect-accordion">
            <summary>3D Overlays &amp; Selective Heal</summary>
            <RepairOverlayToggles summary={s} />
            <MeshHealerSection scene={scene} mesh={mesh} rawAnalysis={rawAnalysis} onDone={refreshAnalysis} />
          </details>
        ) : null}

        <details className="inspect-accordion">
          <summary>Individual Operations</summary>
          <RepairOperationsSection units={units} picks={picks} holeTargets={holeTargets} onDone={refreshAnalysis} />
        </details>

        <details className="inspect-accordion">
          <summary>Surface Cleanup (Denoise &amp; Delaunay)</summary>
          <SurfaceCleanupSection item={item} onDone={refreshAnalysis} />
        </details>

        <details className="inspect-accordion" open={picks.queue.some((q) => q !== null)}>
          <summary>Bridge &amp; Join Loops</summary>
          <RepairBridgeJoinSection
            item={item}
            items={items}
            summary={s}
            holeTargets={holeTargets}
            picks={picks}
            onDone={refreshAnalysis}
          />
        </details>

        <details ref={wrapRef} className="inspect-accordion">
          <summary>Wrap Envelope</summary>
          <div className="ops">
            <WrapSection />
          </div>
        </details>
      </div>
    </section>
  );
}
