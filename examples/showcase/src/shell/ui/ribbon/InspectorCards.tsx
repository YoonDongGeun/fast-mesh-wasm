import type { AppState, WorkbenchTab } from "../../../app/state/app-state";
import { triggerClick } from "../../ux/panel-triggers";
import { workbenchTabLabel } from "../../ux/workbench-tabs";

export function InspectorHeader(props: { app: AppState; activeTab: WorkbenchTab }) {
  const { app, activeTab } = props;
  return (
    <div className="inspector-header" data-inspector-header={activeTab}>
      <span className="inspector-tab-title">{workbenchTabLabel(activeTab)}</span>
      <div className="inspector-header-actions">
        {activeTab !== "home" ? (
          <button type="button" data-action="inspector-home" onClick={() => app.setActiveTab("home")}>
            Home
          </button>
        ) : null}
        <button
          type="button"
          data-action="inspector-search"
          title="Open command search palette (Ctrl+K)"
          onClick={() => app.setCommandPaletteOpen(true)}
        >
          Search
        </button>
      </div>
    </div>
  );
}

export function HomeOverviewCard(props: { app: AppState; itemCount: number; onResetView: () => void }) {
  const { app, itemCount, onResetView } = props;
  return (
    <section className="panel home-overview-panel" aria-label="Workspace Home" data-panel="home-overview">
      <header className="panel-head">
        <h2>Workbench</h2>
        <span className="muted">{itemCount} object{itemCount === 1 ? "" : "s"}</span>
      </header>
      <p className="muted">
        Choose a ribbon tab above or press <kbd>Ctrl+K</kbd> to jump directly to any repair, sculpt, edit, align, volume,
        or inspection tool.
      </p>
      <div className="home-quick-grid">
        <button type="button" onClick={() => app.setActiveTab("repair")}>
          Mesh Repair
        </button>
        <button type="button" onClick={() => app.setActiveTab("sculpt")}>
          Sculpt &amp; Deform
        </button>
        <button type="button" onClick={() => app.setActiveTab("edit")}>
          Mesh Edit
        </button>
        <button type="button" onClick={() => app.setActiveTab("inspect")}>
          Inspect
        </button>
        <button type="button" onClick={onResetView}>
          Reset View
        </button>
      </div>
    </section>
  );
}

export function VolumeFallbackCard(props: { app: AppState }) {
  const { app } = props;
  return (
    <section className="panel volume-fallback-panel" aria-label="Volume Workbench" data-panel="volume-fallback">
      <header className="panel-head">
        <h2>Voxel / CT Volume</h2>
      </header>
      <p className="muted">Load or select a DICOM/CT volume to edit window/level, transfer presets, and MPR slices.</p>
      <div className="op-row">
        <button type="button" onClick={() => triggerClick('[data-action="dicom-demo-head"]')}>
          Load Head CT
        </button>
        <button type="button" onClick={() => app.setActiveTab("home")}>
          Back to Home
        </button>
      </div>
    </section>
  );
}
