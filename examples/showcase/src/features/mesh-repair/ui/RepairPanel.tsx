// The repair panel for the selected mesh: its analysis (holes and their
// sizes, orientation, components, non-manifold and degenerate elements),
// refreshed whenever its triangles change (a repair, its undo), the 3D
// overlays drawing those issues on the mesh, and the library's repair ops,
// each one undo step through `store.repair` (denoise and Delaunay flips
// through the engine bridge). The analysis refresh, the op
// parameters, the loop picks and the op sequences live in `ux/`.
import type { Scene } from "fast-mesh-wasm";
import { useScene, useSelection } from "fast-mesh-wasm/react";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { type AppState, useSceneState, useToolState, useViewState } from "../../../app/state/app-state";
import { useEditor } from "../../../editor-core/react";
import { repairActions } from "../ux/repair-actions";
import { useRepairAnalysis } from "../ux/use-repair-analysis";
import { holeTargetsOf, useRepairLoopPicks } from "../ux/use-repair-loop-picks";
import { useRepairOptions } from "../ux/use-repair-options";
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

export function RepairPanel(props: { app: AppState; scene: Scene | WorkerScene; inDrawer?: boolean }) {
  const { app, scene, inDrawer = false } = props;
  const editor = useEditor();
  const store = useScene();
  const [selection] = useSelection();
  const items = useSceneState(app.scene, (s) => s.items);
  const item = items.find((i) => i.mesh === selection) ?? null;
  const mesh = item?.mesh ?? null;
  const units = useViewState(app.view, (s) => s.units);
  const repairAnalysis = useToolState(app.tools, (snap) => snap.repairAnalysis);

  const options = useRepairOptions();
  const runner = useRepairRunner(mesh);
  const live = useRepairAnalysis({
    app,
    scene,
    store,
    mesh,
    weldTolerance: options.weldTolerance,
    onTriangleChange: runner.noteTriangleChange,
  });
  const picks = useRepairLoopPicks({ app, scene, mesh, items, analysis: live.analysis });
  const cleanup = useSurfaceCleanup({ app, store, item, units, runner, live });

  const s = live.analysis?.mesh === mesh ? live.analysis.summary : null;
  const rawLoops = repairAnalysis?.mesh === mesh ? repairAnalysis.analysis.loops : [];
  const holeTargets = holeTargetsOf(s, rawLoops);
  const actions = repairActions({
    editor,
    app,
    scene,
    store,
    mesh,
    items,
    units,
    options,
    runner,
    live,
    picks,
    summary: s,
    holeTargets,
  });

  if (item === null) {
    return (
      <section className="panel repair-panel-modern" aria-label="Repair" data-tour="repair">
        {!inDrawer ? <h2>Repair</h2> : null}
        <p className="muted">Select a mesh to analyse and repair it.</p>
      </section>
    );
  }

  const disabled = runner.busy !== null;
  const issueTags = collectHealthIssues(s, live.selfIntersects);
  const hasIssues = issueTags.length > 0;

  return (
    <section className="panel repair-panel-modern" aria-label="Repair" data-repair={item.name} data-tour="repair">
      {!inDrawer ? (
        <header className="panel-head">
          <h2>Repair</h2>
        </header>
      ) : null}

      <RepairHealthBanner
        app={app}
        item={item}
        summary={s}
        issueCount={issueTags.length}
        analyzing={live.analyzing}
        selfIntersects={live.selfIntersects}
        checkSelfIntersections={live.checkSelfIntersections}
        onAnalyze={() => void live.analyze(item.mesh)}
        onToggleSelfIntersections={live.toggleSelfIntersections}
      />

      <RepairQuickActionsSection
        summary={s}
        options={options}
        actions={actions}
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
            <RepairOverlayToggles app={app} summary={s} />
            {mesh !== null ? (
              <MeshHealerSection
                app={app}
                scene={scene}
                mesh={mesh}
                rawAnalysis={repairAnalysis?.mesh === mesh ? repairAnalysis.analysis : null}
                summary={s}
                disabled={disabled}
                deltaLine={runner.healerDelta?.mesh === mesh ? runner.healerDelta.text : null}
                onRunSelective={actions.selectiveHeal}
              />
            ) : null}
          </details>
        ) : null}

        <details className="inspect-accordion">
          <summary>Individual Operations</summary>
          <RepairOperationsSection
            units={units}
            options={options}
            picks={picks}
            holeTargets={holeTargets}
            actions={actions}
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
            options={options}
            picks={picks}
            actions={actions}
            disabled={disabled}
          />
        </details>

        <details className="inspect-accordion">
          <summary>Wrap Envelope</summary>
          <div className="ops">
            <WrapSection app={app} store={store} items={items} activeItem={item} units={units} disabled={disabled} />
          </div>
        </details>
      </div>
    </section>
  );
}
