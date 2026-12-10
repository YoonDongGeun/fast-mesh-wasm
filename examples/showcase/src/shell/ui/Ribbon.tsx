/**
 * The 2-tier Workspace Ribbon (#228):
 * - Tier 1 (`.toolbar`): Quick-Access header + 8 Workspace Ribbon Tabs.
 * - Tier 2 (`.ribbon-shelf`): Contextual tool actions for the active tab, plus
 *   the always-mounted `<SculptToolbox>` (CSS-hidden outside `Sculpt & Deform`
 *   so E2E controls and sliders stay live and queryable).
 */
import type { MeshHandle } from "fast-mesh-wasm";
import type { AppState } from "../../app/state/app-state";
import { preloadTab } from "../../app/ux/feature-chunks";
import type { GizmoMode } from "../../viewport/ui/Viewport";
import { openFilePicker } from "../ux/panel-triggers";
import { useRibbon } from "../ux/use-ribbon";
import { WORKBENCH_TABS, workbenchTabLabel } from "../ux/workbench-tabs";
import { AlignTab } from "./ribbon/AlignTab";
import { EditTab } from "./ribbon/EditTab";
import { HomeTab } from "./ribbon/HomeTab";
import { InspectTab } from "./ribbon/InspectTab";
import { RepairTab } from "./ribbon/RepairTab";
import { SculptTab } from "./ribbon/SculptTab";
import { SelectTab } from "./ribbon/SelectTab";
import { VolumeTab } from "./ribbon/VolumeTab";

export { HomeOverviewCard, InspectorHeader, VolumeFallbackCard } from "./ribbon/InspectorCards";
export { SculptInspectorCard } from "./ribbon/SculptInspectorCard";

export interface WorkbenchRibbonProps {
  app: AppState;
  mode: GizmoMode;
  canUndo: boolean;
  canRedo: boolean;
  wireframe: boolean;
  selection: MeshHandle | null;
  hasItems: boolean;
  hasVolume: boolean;
  onSetMode: (mode: GizmoMode) => void;
  onResetView: () => void;
  onFocusSelection: () => void;
  onClearSelection: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onOpenHelp: () => void;
}

export function WorkbenchRibbon(props: WorkbenchRibbonProps) {
  const {
    app,
    mode,
    canUndo,
    canRedo,
    wireframe,
    selection,
    hasItems,
    hasVolume,
    onSetMode,
    onResetView,
    onFocusSelection,
    onClearSelection,
    onUndo,
    onRedo,
    onOpenHelp,
  } = props;

  const {
    activeTab,
    units,
    shadingMode,
    ortho,
    inspectTool,
    collisionMode,
    healerOverlays,
    faceSelectTool,
    deformAlgo,
    deformTool,
    plateShown,
    pickMode,
    toggleFaceSelectTool,
    chooseDeformAlgorithm,
    toggleShading,
    toggleInspectTool,
    toggleHealerOverlay,
    toggleUnits,
  } = useRibbon(app, onSetMode);

  return (
    <header className="workbench-ribbon" aria-label="Workspace ribbon">
      {/* Tier 1: Quick-Access Header + Workspace Ribbon Tabs */}
      <div className="toolbar" role="toolbar" aria-label="Viewport tools" data-tour="gizmo">
        <div className="group">
          <button
            type="button"
            data-action="ribbon-open"
            onClick={openFilePicker}
            title="Open mesh or DICOM file"
          >
            Open
          </button>
          <button
            type="button"
            aria-pressed={mode === "translate"}
            onClick={() => pickMode("translate")}
            title="Move (T)"
          >
            Move <kbd>T</kbd>
          </button>
          <button
            type="button"
            aria-pressed={mode === "rotate"}
            onClick={() => pickMode("rotate")}
            title="Rotate (R)"
          >
            Rotate <kbd>R</kbd>
          </button>
          <button
            type="button"
            data-action="mode-scale"
            aria-pressed={mode === "scale"}
            onClick={() => pickMode("scale")}
            title="Scale (S)"
          >
            Scale <kbd>S</kbd>
          </button>
          <button type="button" data-action="view-reset" onClick={onResetView} title="Reset the camera">
            Reset view
          </button>
        </div>

        <div className="group">
          <button type="button" data-action="undo" disabled={!canUndo} onClick={onUndo} title="Undo (Ctrl+Z)">
            Undo
          </button>
          <button type="button" data-action="redo" disabled={!canRedo} onClick={onRedo} title="Redo (Ctrl+Shift+Z)">
            Redo
          </button>
          <button
            type="button"
            data-action="wire"
            aria-pressed={wireframe}
            onClick={() => app.setWireframe(!wireframe)}
            title="Draw every mesh wireframed (W)"
          >
            Wire
          </button>
          <button
            type="button"
            data-action="ribbon-units"
            onClick={toggleUnits}
            title="Switch display length unit (mm / in)"
          >
            {units}
          </button>
          <button
            type="button"
            data-action="command-palette"
            onClick={() => app.setCommandPaletteOpen(true)}
            title="Command Search Palette (Ctrl+K or /)"
          >
            Search <kbd>Ctrl+K</kbd>
          </button>
          <button type="button" data-action="help" onClick={onOpenHelp} title="Keyboard shortcuts (?)">
            Help <kbd>?</kbd>
          </button>
        </div>

        <nav className="group ribbon-tabs" role="tablist" aria-label="Workspace tabs">
          {WORKBENCH_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              data-ribbon-tab={tab.id}
              aria-selected={activeTab === tab.id}
              title={tab.title}
              onPointerEnter={() => preloadTab(tab.id)}
              onFocus={() => preloadTab(tab.id)}
              onClick={() => app.setActiveTab(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </nav>
      </div>

      {/* Tier 2: Contextual Tool Shelf */}
      <div className="ribbon-shelf" data-ribbon-shelf={activeTab} aria-label={`${workbenchTabLabel(activeTab)} tools`}>
        <SculptTab
          app={app}
          active={activeTab === "sculpt"}
          deformAlgo={deformAlgo}
          deformTool={deformTool}
          onChooseDeformAlgorithm={chooseDeformAlgorithm}
        />

        {activeTab === "home" ? (
          <HomeTab
            app={app}
            selection={selection}
            plateShown={plateShown}
            shadingMode={shadingMode}
            onResetView={onResetView}
            onFocusSelection={onFocusSelection}
          />
        ) : null}

        {activeTab === "select" ? (
          <SelectTab
            app={app}
            mode={mode}
            selection={selection}
            hasItems={hasItems}
            ortho={ortho}
            faceSelectTool={faceSelectTool}
            shadingMode={shadingMode}
            onPickMode={pickMode}
            onFocusSelection={onFocusSelection}
            onClearSelection={onClearSelection}
            onToggleFaceSelectTool={toggleFaceSelectTool}
          />
        ) : null}

        {activeTab === "repair" ? (
          <RepairTab
            hasItems={hasItems}
            healerOverlays={healerOverlays}
            onToggleHealerOverlay={toggleHealerOverlay}
          />
        ) : null}

        {activeTab === "edit" ? (
          <EditTab app={app} shadingMode={shadingMode} onToggleShading={toggleShading} />
        ) : null}

        {activeTab === "align" ? <AlignTab app={app} collisionMode={collisionMode} /> : null}

        {activeTab === "volume" ? <VolumeTab app={app} hasVolume={hasVolume} ortho={ortho} /> : null}

        {activeTab === "inspect" ? (
          <InspectTab
            inspectTool={inspectTool}
            shadingMode={shadingMode}
            onToggleInspectTool={toggleInspectTool}
            onToggleShading={toggleShading}
          />
        ) : null}
      </div>
    </header>
  );
}
