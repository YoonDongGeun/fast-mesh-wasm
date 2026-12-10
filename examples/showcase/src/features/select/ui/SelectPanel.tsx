// Face Selection workbench panel (#233): interactive viewport tool selector,
// combine modes, region/brush parameters, selection by criteria (#258),
// selection modifiers (`grow`, `shrink`, `invert`, `fillSelectionHoles`,
// `smoothSelectionBoundary`, `selectSmallFaceIslands`, expand to components,
// mask conversion), and selection-driven mesh operations (`extract`, `split`, `delete`).
import type { SceneStore } from "fast-mesh-wasm/store";
import { type AppState, useViewState } from "../../../app/state/app-state";
import { Icon, type IconName } from "../../../shared/ui/Icons";
import {
  ADJACENCY_OPTIONS,
  COMBINE_OPTIONS,
  TOOL_OPTIONS,
  useFaceSelectionActions,
} from "../ux/use-face-selection-actions";
import { useSelectCriteria } from "../ux/use-select-criteria";
import { SelectCriteriaSection } from "./SelectCriteriaSection";

const TOOL_CARD_META: Record<string, { label: string; icon: IconName }> = {
  brush: { label: "Brush", icon: "brush" },
  box: { label: "Box", icon: "select" },
  lasso: { label: "Lasso", icon: "pencil" },
  shell: { label: "Shell", icon: "layers" },
  crease: { label: "By Angle", icon: "sparkles" },
};

export interface SelectPanelProps {
  app: AppState;
  store: SceneStore;
  inDrawer?: boolean;
}

/** Control panel for Wave 6 interactive face selection and face-set mesh editing. */
export function SelectPanel({ app, store, inDrawer = false }: SelectPanelProps) {
  const {
    select,
    items,
    busy,
    report,
    activeItem,
    liveTriCount,
    selectedCount,
    hasSelection,
    hasRepair,
    canConvertFromMask,
    patchSelect,
    runAction,
    onClear,
    onInvert,
    onGrow,
    onShrink,
    onFillSelectionHoles,
    onSmoothBoundary,
    onSelectIslands,
    onToMask,
    onFromMask,
    onExtract,
    onSplit,
    onDelete,
    onFillMeshHoles,
  } = useFaceSelectionActions(app, store);
  const criteria = useSelectCriteria(app, store, { activeItem, runAction });
  const units = useViewState(app.view, (s) => s.units);

  return (
    <section className="panel select-panel select-panel-modern" aria-label="Face Selection" data-panel="select">
      {!inDrawer ? (
        <header className="panel-head">
          <h2>Select</h2>
        </header>
      ) : null}

      <div
        className={`readout select-readout-card${hasSelection ? " has-selection" : ""}`}
        data-select-readout
        data-select-count={selectedCount}
        data-select-total={liveTriCount}
      >
        {activeItem
          ? `${selectedCount.toLocaleString("en")} / ${liveTriCount.toLocaleString("en")} triangles — ${activeItem.name}`
          : items.length === 0
            ? "No mesh loaded"
            : "No active mesh"}
      </div>

      {report && (
        <p
          className={report.error ? "report error" : "report"}
          data-select-report
          data-select-error={report.error ? "true" : "false"}
        >
          {report.text}
        </p>
      )}

      {/* Primary Visual Icon Cards for Selection Tool & Combine Mode (#296) */}
      <div className="op select-card">
        <div className="select-section-head">
          <span>Selection Tool</span>
          <button
            type="button"
            className="select-off-btn"
            disabled={busy || select.activeTool === null}
            data-select-tool="off"
            data-select-disarm="true"
            aria-pressed={select.activeTool === null}
            onClick={() => patchSelect({ activeTool: null })}
          >
            Off
          </button>
        </div>
        <div className="modes select-tool-icon-grid" role="group" aria-label="Selection tool">
          {TOOL_OPTIONS.map((opt) => {
            const meta = TOOL_CARD_META[opt.id] ?? { label: opt.label, icon: "select" as IconName };
            return (
              <button
                key={opt.id}
                type="button"
                className="visual-action-card select-tool-card"
                disabled={busy}
                data-select-tool={opt.id}
                aria-pressed={select.activeTool === opt.id}
                onClick={() => patchSelect({ activeTool: opt.id })}
              >
                <Icon name={meta.icon} size={15} />
                <span>{meta.label}</span>
              </button>
            );
          })}
        </div>

        <div className="select-section-head">
          <span>Combine Mode</span>
        </div>
        <div className="modes select-combine-grid" role="group" aria-label="Combine mode">
          {COMBINE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              disabled={busy}
              data-select-combine={opt.id}
              aria-pressed={select.combineMode === opt.id}
              onClick={() => patchSelect({ combineMode: opt.id })}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Prominent Mesh Actions right above the fold */}
      {activeItem ? (
        <div className="op select-card">
          <div className="select-section-head">
            <span>Mesh Actions</span>
          </div>
          <div className="select-action-grid">
            <button
              type="button"
              className="primary"
              disabled={busy || !hasRepair || !hasSelection}
              data-select-action="extract"
              onClick={onExtract}
            >
              Extract
            </button>
            <button
              type="button"
              disabled={busy || !hasRepair || !hasSelection}
              data-select-action="split"
              onClick={onSplit}
            >
              Split
            </button>
            <button
              type="button"
              className="danger"
              disabled={busy || !hasRepair || !hasSelection}
              data-select-action="delete"
              onClick={onDelete}
            >
              Delete
            </button>
            <button
              type="button"
              disabled={busy || !hasRepair || liveTriCount === 0}
              data-select-action="fill-holes"
              onClick={onFillMeshHoles}
            >
              Fill Mesh Holes
            </button>
          </div>
        </div>
      ) : (
        <p className="muted">Load or select a mesh to edit its face selection.</p>
      )}

      {/* Tool Options & Sliders */}
      <div className="op select-card">
        <div className="select-check-row">
          <label className="check">
            <input
              type="checkbox"
              checked={select.visibleOnly}
              disabled={busy}
              data-select-visible-only
              onChange={(e) => patchSelect({ visibleOnly: e.currentTarget.checked })}
            />
            <span>Visible only</span>
          </label>

          <label className="check">
            <input
              type="checkbox"
              checked={select.backfaceCull}
              disabled={busy}
              data-select-backface-cull
              onChange={(e) => patchSelect({ backfaceCull: e.currentTarget.checked })}
            />
            <span>Ignore backfaces</span>
          </label>
        </div>

        <div className="slider select-slider">
          <label htmlFor="select-brush-radius" className="select-slider-head">
            <span>Brush radius</span>
            <output className="select-slider-val">{select.brushRadius.toFixed(2)}</output>
          </label>
          <input
            id="select-brush-radius"
            type="range"
            min={0.01}
            max={5}
            step={0.01}
            value={select.brushRadius}
            disabled={busy}
            data-select-brush-radius
            onChange={(e) => patchSelect({ brushRadius: Number(e.currentTarget.value) })}
          />
        </div>

        <div className="slider select-slider">
          <label htmlFor="select-crease-angle" className="select-slider-head">
            <span>Crease angle</span>
            <output className="select-slider-val">{Math.round(select.creaseAngleDeg)}°</output>
          </label>
          <input
            id="select-crease-angle"
            type="range"
            min={1}
            max={180}
            step={1}
            value={select.creaseAngleDeg}
            disabled={busy}
            data-select-crease-angle
            onChange={(e) => patchSelect({ creaseAngleDeg: Number(e.currentTarget.value) })}
          />
        </div>

        <div className="slider select-slider">
          <label htmlFor="select-island-max-faces" className="select-slider-head">
            <span>Max island / hole tris</span>
            <output className="select-slider-val">{Math.round(select.islandMaxFaces)}</output>
          </label>
          <input
            id="select-island-max-faces"
            type="range"
            min={1}
            max={500}
            step={1}
            value={select.islandMaxFaces}
            disabled={busy}
            data-select-island-max-faces
            onChange={(e) => patchSelect({ islandMaxFaces: Number(e.currentTarget.value) })}
          />
        </div>

        <div className="select-section-head">
          <span>Adjacency</span>
          <div className="modes select-adjacency-modes" role="group" aria-label="Grow/shrink adjacency">
            {ADJACENCY_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                disabled={busy}
                data-select-adjacency={opt.id}
                aria-pressed={select.adjacency === opt.id}
                onClick={() => patchSelect({ adjacency: opt.id })}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {activeItem ? (
        <div className="inspect-accordions">
          <details className="inspect-accordion" open>
            <summary>Modify Selection</summary>
            <div className="select-modify-grid">
              <button
                type="button"
                disabled={busy || !hasSelection}
                data-select-action="clear"
                onClick={onClear}
              >
                Clear
              </button>
              <button
                type="button"
                disabled={busy || liveTriCount === 0}
                data-select-action="invert"
                onClick={onInvert}
              >
                Invert
              </button>
              <button
                type="button"
                disabled={busy || !hasRepair || !hasSelection}
                data-select-action="grow"
                onClick={onGrow}
              >
                Grow
              </button>
              <button
                type="button"
                disabled={busy || !hasRepair || !hasSelection}
                data-select-action="shrink"
                onClick={onShrink}
              >
                Shrink
              </button>
              <button
                type="button"
                disabled={busy || !hasRepair || !hasSelection}
                data-select-action="fill-selection-holes"
                onClick={onFillSelectionHoles}
              >
                Fill Holes
              </button>
              <button
                type="button"
                disabled={busy || !hasRepair || !hasSelection}
                data-select-action="smooth-boundary"
                onClick={onSmoothBoundary}
              >
                Smooth
              </button>
              <button
                type="button"
                disabled={busy || !hasRepair || liveTriCount === 0}
                data-select-action="select-islands"
                onClick={onSelectIslands}
              >
                Small Islands
              </button>
              <button
                type="button"
                disabled={busy || !hasSelection}
                data-select-action="expand-components"
                title="Grow the selection to the whole components it touches"
                onClick={criteria.onExpandToComponents}
              >
                Components
              </button>
              <button
                type="button"
                disabled={busy || !hasRepair || !hasSelection}
                data-select-action="to-mask"
                onClick={onToMask}
              >
                To Mask
              </button>
              <button
                type="button"
                disabled={busy || !hasRepair || !canConvertFromMask}
                data-select-action="from-mask"
                onClick={onFromMask}
              >
                From Mask
              </button>
            </div>
          </details>

          <details className="inspect-accordion">
            <summary>Select by Criteria</summary>
            <SelectCriteriaSection
              criterion={criteria.criterion}
              params={criteria.params}
              unit={units}
              disabled={busy || liveTriCount === 0}
              onCriterion={criteria.setCriterion}
              onParams={criteria.patchParams}
              onSelect={criteria.onSelectByCriterion}
            />
          </details>
        </div>
      ) : null}
    </section>
  );
}
