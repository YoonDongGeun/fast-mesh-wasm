// The export panel (issue #127): the selected mesh out to STL/OBJ/PLY/glTF,
// the inspect section's contours out to DXF/SVG, the collision summary
// out to CSV, and a height map of meshes out to a 16-bit PNG (#267,
// `HeightMapSection`): what the `ExportTool` saves, with its settings.
import { useDocument, useTool, useToolPanel } from "../../../editor-core/react";
import { exportFileName, type MeshExportFormat } from "../../../io/export";
import { ReportLine } from "../../../shared/ui/ReportLine";
import { ExportTool } from "../tools/export-tool";
import { HeightMapSection } from "./HeightMapSection";

const MESH_FORMATS: readonly { format: MeshExportFormat; label: string }[] = [
  { format: "stl", label: "STL" },
  { format: "obj", label: "OBJ" },
  { format: "ply", label: "PLY" },
  { format: "3mf", label: "3MF" },
  { format: "gltf", label: "glTF" },
  { format: "glb", label: "GLB" },
];

export function ExportPanel() {
  const tool = useTool(ExportTool);
  const { format, report } = useToolPanel(tool);
  const items = useDocument((s) => s.items);
  const { mesh, section, collisions } = tool.commands;
  const { item } = tool;
  const pick = (id: string) => tool.set({ picked: items.find((i) => String(i.id) === id)?.mesh ?? null });

  return (
    <section className="panel" aria-label="Export">
      <header className="panel-head">
        <h2>Export</h2>
      </header>
      <div className="row">
        <label className="picker">
          <span>Mesh</span>
          <select
            data-pick="export-mesh"
            value={item === null ? "" : String(item.id)}
            onChange={(e) => pick(e.currentTarget.value)}
          >
            {items.map((i) => (
              <option key={i.id} value={String(i.id)}>
                {i.name}
              </option>
            ))}
          </select>
        </label>
        <label className="picker">
          <span>Format</span>
          <select
            data-format="export-mesh"
            value={format}
            onChange={(e) => tool.set({ format: e.currentTarget.value as MeshExportFormat })}
          >
            {MESH_FORMATS.map((f) => (
              <option key={f.format} value={f.format}>
                {f.label}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          data-action="export-mesh"
          disabled={!mesh.canExecute()}
          onClick={() => void mesh.execute()}
          title={`Download the mesh as ${exportFileName("mesh", format)}`}
        >
          Export mesh
        </button>
      </div>
      <ReportLine report={report} of={[mesh]} />
      <div className="row">
        <button
          type="button"
          data-action="export-section-dxf"
          disabled={!section.canExecute("dxf")}
          onClick={() => void section.execute("dxf")}
          title="Download the section contours as DXF"
        >
          Section DXF
        </button>
        <button
          type="button"
          data-action="export-section-svg"
          disabled={!section.canExecute("svg")}
          onClick={() => void section.execute("svg")}
          title="Download the section contours as SVG"
        >
          Section SVG
        </button>
      </div>
      <ReportLine report={report} of={[section]} />
      <div className="row">
        <button
          type="button"
          data-action="export-report-csv"
          disabled={!collisions.canExecute()}
          onClick={() => void collisions.execute()}
          title="Download the collision summary as CSV"
        >
          Collision CSV
        </button>
      </div>
      <ReportLine report={report} of={[collisions]} />
      <HeightMapSection />
    </section>
  );
}
