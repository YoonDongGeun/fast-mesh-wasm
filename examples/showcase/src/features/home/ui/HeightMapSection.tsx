// The export panel's Height Map section (#267): which meshes, the view they
// are seen from, the resolution and the heights shown, and the export (a
// 16-bit PNG and a JSON with its scale and place) with its progress.
import { useRef } from "react";
import { useDocument, useRegisterCommands, useTool, useToolPanel, useView } from "../../../editor-core/react";
import { LengthInput } from "../../../shared/ui/LengthInput";
import { ReportLine } from "../../../shared/ui/ReportLine";
import { ExportTool, HEIGHT_MAP, type HeightMapSource } from "../tools/export-tool";
import {
  HEIGHT_MAP_VIEWS,
  heightMapProblem,
  type HeightMapView,
  MAX_RESOLUTION,
  MIN_RESOLUTION,
} from "../ux/height-map-export";
import "./height-map.css";

export function HeightMapSection() {
  const tool = useTool(ExportTool);
  const { heightMap: params, source, progress, report } = useToolPanel(tool);
  const units = useView((s) => s.units);
  const hasMesh = useDocument((s) => s.items.length > 0);
  const busy = progress !== null;
  const problem = heightMapProblem(params);
  const exportBtnRef = useRef<HTMLButtonElement>(null);
  useRegisterCommands({
    "action:export-height-map": () => {
      exportBtnRef.current?.scrollIntoView({ block: "nearest" });
      exportBtnRef.current?.focus();
    },
  });
  return (
    <div className="op height-map-section" data-height-map-section>
      <h3>Height map</h3>
      <div className="op-row">
        <label className="field">
          meshes
          <select
            data-height-map="source"
            value={source}
            disabled={busy}
            onChange={(e) => tool.set({ source: e.currentTarget.value as HeightMapSource })}
          >
            <option value="mesh">{tool.item?.name ?? "The mesh above"}</option>
            <option value="visible">All visible meshes</option>
          </select>
        </label>
        <label className="field">
          from
          <select
            data-height-map="view"
            value={params.view}
            disabled={busy}
            onChange={(e) => tool.setHeightMap({ view: e.currentTarget.value as HeightMapView })}
          >
            {HEIGHT_MAP_VIEWS.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          longer side (px)
          <input
            type="number"
            data-height-map="resolution"
            min={MIN_RESOLUTION}
            max={MAX_RESOLUTION}
            step={1}
            value={params.resolution}
            disabled={busy}
            onChange={(e) => tool.setHeightMap({ resolution: Number(e.currentTarget.value) })}
          />
        </label>
      </div>
      <div className="op-row">
        <label className="check">
          <input
            type="checkbox"
            data-height-map="custom-range"
            checked={params.range !== null}
            disabled={busy}
            onChange={(e) => void tool.setOwnRange(e.currentTarget.checked)}
          />
          Own height range
        </label>
        {params.range === null ? null : (
          <>
            <label className="field">
              lowest ({units})
              <LengthInput
                data-height-map="low"
                title="The coordinate along the view that is height 0; surfaces below it are not seen"
                mm={params.range[0]}
                unit={units}
                disabled={busy}
                onMm={(mm) => tool.setHeightMap({ range: [mm, params.range?.[1] ?? mm] })}
              />
            </label>
            <label className="field">
              highest ({units})
              <LengthInput
                data-height-map="high"
                title="The coordinate along the view that is white; surfaces above it are not seen"
                mm={params.range[1]}
                unit={units}
                disabled={busy}
                onMm={(mm) => tool.setHeightMap({ range: [params.range?.[0] ?? mm, mm] })}
              />
            </label>
          </>
        )}
      </div>
      <div className="op-row">
        <button
          ref={exportBtnRef}
          type="button"
          data-action="export-height-map"
          disabled={problem !== null || !hasMesh || busy}
          onClick={() => void tool.saveHeightMap()}
          title="Download an orthographic depth image as a 16-bit PNG, with its scale and origin as JSON"
        >
          {progress === null ? "Export height map" : `Sampling… ${Math.round(100 * progress)} %`}
        </button>
        {busy ? (
          <button type="button" data-action="cancel-height-map" onClick={() => tool.cancelHeightMap()}>
            Cancel
          </button>
        ) : null}
      </div>
      {problem === null ? (
        <ReportLine report={report} of={[HEIGHT_MAP]} />
      ) : (
        <p className="error small" data-height-map-problem role="status">
          {problem}
        </p>
      )}
    </div>
  );
}
