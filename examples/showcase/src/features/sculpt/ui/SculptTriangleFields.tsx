// What strokes do to the triangles, in the sculpt panel.
import type { DyntopoMode } from "fast-mesh-wasm";
import { useToolPanel } from "../../../editor-core/react";
import { formatLength } from "../../../shared/ux/units";
import { DYNTOPO_MODE_OPTIONS, REMESH_TRI_LIMIT, remeshTooBig } from "../ux/sculpt-remesh";
import { type MeshMode, meshModeOf } from "../ux/sculpt-settings";
import { useSculpt } from "../ux/use-sculpt";

const MODES: readonly { readonly mode: MeshMode; readonly label: string }[] = [
  { mode: "vertex", label: "Vertex Only" },
  { mode: "split", label: "Edge Split" },
  { mode: "dyntopo", label: "Dyntopo" },
];

export function MeshModeField() {
  const { tool, settings } = useSculpt();
  const present = meshModeOf(settings);
  return (
    <div className="sculpt-control-block">
      <div className="sculpt-row-head">
        <span>Mesh Mode</span>
        <span className={`topo-badge is-${present}`}>{MODES.find(({ mode }) => mode === present)?.label}</span>
      </div>
      <div className="modes topo-segmented" role="group" aria-label="Sculpt mesh mode">
        {MODES.map(({ mode, label }) => (
          <button
            key={mode}
            type="button"
            data-action={`sculpt-topology-${mode}`}
            aria-pressed={mode === present}
            onClick={() => tool.setMeshMode(mode)}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="sculpt-ctrl-hint">Hold Ctrl and scroll to change radius</p>
    </div>
  );
}

/** What a stroke does to the triangles without Dyntopo. */
export function StrokeRemeshFields() {
  const { tool, settings, item } = useSculpt();
  const isTooBig = item !== null && remeshTooBig(item.triangles);
  return (
    <>
      <label
        className="check"
        title={
          isTooBig
            ? `Stands down past ${REMESH_TRI_LIMIT.toLocaleString("en")} triangles: a remesh would stall the worker`
            : "Remesh the stroked region when the stroke ends. Rewrites everything in the region, including what the stroke did not touch"
        }
      >
        <input
          type="checkbox"
          data-action="sculpt-remesh"
          checked={settings.evensOut}
          disabled={isTooBig}
          onChange={(e) => tool.set({ evensOut: e.currentTarget.checked })}
        />
        even out after stroke
      </label>
      <label
        className="check"
        title="Split triangles once the stroke stretches them past their limit. Everything else stays exactly as it is"
      >
        <input
          type="checkbox"
          data-action="sculpt-live-remesh"
          checked={settings.splitsLive}
          onChange={(e) => tool.set({ splitsLive: e.currentTarget.checked })}
        />
        split stretched triangles
      </label>
    </>
  );
}

export function DyntopoFields() {
  const { tool, meshRadius, units } = useSculpt();
  const { dyntopo, dyntopoMode, dyntopoDetail } = useToolPanel(tool);
  return (
    <div className="toolbox-section" role="group" aria-label="Dynamic topology">
      <button
        type="button"
        data-action="sculpt-dyntopo"
        aria-pressed={dyntopo}
        title="Dynamic Topology: live edge splitting, collapsing, and valence equalization during sculpt strokes"
        onClick={() => tool.set({ dyntopo: !dyntopo })}
      >
        Dyntopo
      </button>
      {dyntopo ? (
        <>
          <label className="field" title="Dynamic topology detail policy">
            mode
            <select
              data-action="sculpt-dyntopo-mode"
              value={dyntopoMode}
              onChange={(e) => tool.set({ dyntopoMode: e.currentTarget.value as DyntopoMode })}
            >
              {DYNTOPO_MODE_OPTIONS.map(({ value, label }) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="slider" title="Target detail size (fraction of brush or mesh radius)">
            detail{" "}
            <output>
              {dyntopoMode === "brush-relative"
                ? `${Math.round(dyntopoDetail * 100)}%`
                : formatLength(dyntopoDetail * meshRadius, units)}
            </output>
            <input
              type="range"
              data-action="sculpt-dyntopo-detail"
              min={0.04}
              max={0.8}
              step={0.01}
              value={Math.min(0.8, Math.max(0.04, dyntopoDetail))}
              onChange={(e) => tool.set({ dyntopoDetail: Number(e.currentTarget.value) })}
            />
          </label>
          <button
            type="button"
            data-action="sculpt-dyntopo-apply"
            disabled={!tool.commands.remeshRoi.canExecute()}
            title="Clean/subdivide the Dyntopo ROI around the mesh center"
            onClick={() => void tool.commands.remeshRoi.execute()}
          >
            Remesh ROI
          </button>
        </>
      ) : null}
    </div>
  );
}
