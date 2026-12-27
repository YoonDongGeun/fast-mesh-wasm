// Analysis details list, 3D repair overlay toggles, and health issue
// summary collection for the Repair panel.
import { useEditor, useView } from "../../../editor-core/react";
import { REPAIR_OVERLAY_KINDS, type RepairOverlayKind } from "../../../editor-core/state/types";
import { type AnalysisSummary, plural } from "../../../shared/domain/repair-metrics";
import { formatLength, type LengthUnit } from "../../../shared/ux/units";
import { overlayIssueCounts } from "../ux/repair-summary";
import { REPAIR_OVERLAY_COLORS } from "./repair-overlays";

/** The holes listed by size. */
const HOLES_SHOWN = 6;

/** Collects human-readable defect tags from the latest mesh analysis. */
export function collectHealthIssues(s: AnalysisSummary | null, selfIntersects: boolean | null): string[] {
  if (s === null) return [];
  const tags: string[] = [];
  if (s.holes.length > 0) tags.push(plural(s.holes.length, "Hole"));
  if (s.components.length > 1) tags.push(`${s.components.length} Components`);
  if (s.orientationConflicts > 0) tags.push(plural(s.orientationConflicts, "Orientation conflict"));
  const nm = s.nonManifoldEdges + s.nonManifoldVertices + s.pinchVertices;
  if (nm > 0) tags.push(`${nm} Non-manifold`);
  const deg = s.degenerate + s.duplicate;
  if (deg > 0) tags.push(`${deg} Degenerate`);
  if (selfIntersects === true) tags.push("Self-intersections");
  return tags;
}

export function RepairAnalysisDetails(props: {
  summary: AnalysisSummary | null;
  analyzing: boolean;
  selfIntersects: boolean | null;
  checkSelfIntersections: boolean;
  onToggleSelfIntersections: (checked: boolean) => void;
  unit: LengthUnit;
}) {
  const { summary: s, analyzing, selfIntersects, checkSelfIntersections, onToggleSelfIntersections, unit } = props;
  if (s === null) {
    return <p className="muted small">{analyzing ? "Analysing…" : "No analysis."}</p>;
  }
  return (
    <>
      <AnalysisList summary={s} selfIntersects={selfIntersects} stale={analyzing} unit={unit} />
      <label className="check" title="Include triangle self-intersection detection in live analysis">
        <input
          type="checkbox"
          data-check-self-intersections
          checked={checkSelfIntersections}
          onChange={(e) => onToggleSelfIntersections(e.currentTarget.checked)}
        />
        Check self-intersections
      </label>
    </>
  );
}

function AnalysisList(props: {
  summary: AnalysisSummary;
  selfIntersects: boolean | null;
  stale: boolean;
  unit: LengthUnit;
}) {
  const { summary: s, selfIntersects, stale, unit } = props;
  const bad = (n: number) => (n > 0 ? "warn" : undefined);
  return (
    <dl
      className={stale ? "analysis stale" : "analysis"}
      data-holes={s.holes.length}
      data-components={s.components.length}
      data-cavities={s.cavities}
    >
      <dt>Holes</dt>
      <dd className={bad(s.holes.length)}>
        {s.holes.length === 0 ? "none" : s.holes.length}
        {s.holes.length > 0 ? (
          <ul className="holes">
            {s.holes.slice(0, HOLES_SHOWN).map((h, k) => (
              <li key={k}>
                {plural(h.edges, "edge")} · perimeter {formatLength(h.perimeter, unit)}
              </li>
            ))}
            {s.holes.length > HOLES_SHOWN ? <li className="muted">and {s.holes.length - HOLES_SHOWN} more</li> : null}
          </ul>
        ) : null}
        {s.openChains > 0 ? <span className="muted"> ({plural(s.openChains, "open boundary chain")})</span> : null}
      </dd>
      <dt>Orientation</dt>
      <dd className={bad(s.orientationConflicts)}>
        {s.orientationConflicts === 0 ? "consistent" : `${plural(s.orientationConflicts, "conflicting edge")}`}
      </dd>
      <dt>Components</dt>
      <dd className={bad(s.components.length - 1)}>
        {s.components.length}
        <span className="muted">
          {" "}
          (
          {s.components
            .slice(0, 3)
            .map((c) => `${c.triangles.toLocaleString("en")}${c.closed ? "" : " open"}`)
            .join(", ")}
          {s.components.length > 3 ? ", …" : ""} tris)
          {s.cavities > 0 ? `, ${plural(s.cavities, "cavity", "cavities")}` : ""}
        </span>
      </dd>
      <dt>Non-manifold</dt>
      <dd className={bad(s.nonManifoldEdges + s.nonManifoldVertices + s.pinchVertices)}>
        {plural(s.nonManifoldEdges, "edge")}, {plural(s.nonManifoldVertices, "vertex", "vertices")}
        {s.pinchVertices > 0 ? `, ${plural(s.pinchVertices, "pinch", "pinches")}` : ""}
      </dd>
      <dt>Degenerate</dt>
      <dd className={bad(s.degenerate + s.duplicate)}>
        {plural(s.degenerate, "triangle")}
        {s.duplicate > 0 ? `, ${plural(s.duplicate, "duplicate")}` : ""}
      </dd>
      <dt>Self-intersections</dt>
      <dd className={selfIntersects ? "warn" : undefined}>
        {selfIntersects === null ? "not checked" : selfIntersects ? "detected" : "none"}
      </dd>
    </dl>
  );
}

/** The overlay toggles: which analysed issues draw on the mesh in 3D. */
const OVERLAY_LABELS: Record<RepairOverlayKind, string> = {
  holes: "Holes",
  nonManifold: "Non-manifold",
  degenerate: "Degenerate",
  components: "Small components",
};

export function RepairOverlayToggles(props: { summary: AnalysisSummary }) {
  const { summary: s } = props;
  const editor = useEditor();
  const kinds = useView((snap) => snap.repairOverlays);
  const counts = overlayIssueCounts(s);
  return (
    <fieldset className="overlays" data-overlays>
      <legend className="muted small">Show in 3D</legend>
      {REPAIR_OVERLAY_KINDS.map((kind) => (
        <label
          key={kind}
          className="check"
          title={`${OVERLAY_LABELS[kind]}: ${counts[kind] === 0 ? "none" : plural(counts[kind], "issue")} on the mesh`}
        >
          <input
            type="checkbox"
            data-overlay={kind}
            checked={kinds[kind]}
            onChange={(e) => editor.view.setRepairOverlay(kind, e.currentTarget.checked)}
          />
          <span
            aria-hidden="true"
            style={{
              display: "inline-block",
              width: "0.7em",
              height: "0.7em",
              borderRadius: "2px",
              background: `#${REPAIR_OVERLAY_COLORS[kind].toString(16).padStart(6, "0")}`,
            }}
          />{" "}
          {OVERLAY_LABELS[kind]} ({counts[kind]})
        </label>
      ))}
    </fieldset>
  );
}
