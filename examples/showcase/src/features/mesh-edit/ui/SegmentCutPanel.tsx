// The Segment & Cut panel (#294): how to cut, what has been clicked so far, and
// the buttons that cut. `SegmentCutTool` and its two sub-tools do the work.
import {
  useCommandRunner,
  useDocument,
  useEditor,
  useStoreSlice,
  useSubTool,
  useTool,
  useUnlock,
} from "../../../editor-core/react";
import type { Item } from "../../../editor-core/state/types";
import { Icon, type IconName } from "../../../shared/ui/Icons";
import { LockedNote } from "../../../shared/ui/LockedNote";
import { partCount } from "../tools/seed-split-tool";
import { type SegmentCutMode, SegmentCutTool } from "../tools/segment-cut-tool";
import {
  LINE_CUT_LABELS,
  type SegmentAlgorithm,
  segmentColorFor,
  seedSplitLabel,
  type SegmentSeed,
} from "../ux/segment-cut";

const MODES: readonly { mode: SegmentCutMode; icon: IconName; label: string }[] = [
  { mode: "line", icon: "scissors", label: "2-Point Line Cut" },
  { mode: "seeds", icon: "sparkles", label: "Smart Segment (2+ Pts)" },
];

export function SegmentCutPanel() {
  const editor = useEditor();
  const unlock = useUnlock();
  const { mode, mesh, report } = useStoreSlice(useTool(SegmentCutTool), (s) => s);
  const item = useDocument((s) => s.items.find((i) => i.mesh === mesh));
  const picking = useSubTool("segmentCut") !== null;
  return (
    <section className="panel segment-cut-panel" aria-label="Segment and Cut" data-panel="segment-cut">
      {item === undefined ? (
        <p className="muted">Load or select a mesh to use 2-Point Line Cut or Smart Seed Segmentation.</p>
      ) : (
        <>
          <LockedNote item={item} onUnlock={unlock} />
          <div className="op modeling-card">
            <div className="modes segment-mode-tabs" role="group" aria-label="Segment and Cut mode">
              {MODES.map(({ mode: id, icon, label }) => (
                <button
                  key={id}
                  type="button"
                  className="segment-mode-card"
                  data-segment-mode={id}
                  aria-pressed={mode === id}
                  onClick={() => editor.openTool("segmentCut", id)}
                >
                  <Icon name={icon} size={16} />
                  <span>{label}</span>
                </button>
              ))}
            </div>

            <div className="segment-pick-row">
              <span className="muted small">
                Target: <strong>{item.name}</strong>
              </span>
              <button
                type="button"
                className={`small${picking ? " primary" : ""}`}
                data-segment-arm
                aria-pressed={picking}
                onClick={() => editor.openTool("segmentCut", picking ? null : mode)}
              >
                {picking ? "Picking Active" : "Resume Picking"}
              </button>
            </div>
          </div>

          {mode === "line" ? <LineCutSection item={item} /> : <SeedSplitSection item={item} />}

          {report ? (
            <p className={report.error ? "report error small" : "report small"} data-segment-report>
              {report.text}
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}

const POINTS = [
  { name: "A", color: "#3b82f6" },
  { name: "B", color: "#f59e0b" },
];

function LineCutSection({ item }: { item: Item }) {
  const { line } = useTool(SegmentCutTool);
  const { points, plane, cap } = useStoreSlice(line, (s) => s);
  const { busy, activeLabel } = useCommandRunner();
  const cannotCut = busy || plane === null || item.locked;
  return (
    <div className="op modeling-card" data-segment-line-section>
      <p className="muted small">
        Click <strong>Point A</strong> and <strong>Point B</strong> in the 3D viewport to slice {item.name} along the
        camera-aligned cut plane.
      </p>

      <div className="segment-point-pills">
        {POINTS.map(({ name, color }, k) => (
          <div
            key={name}
            className={`segment-point-pill${points.length > k ? " is-set" : ""}`}
            data-segment-point={name}
          >
            <span className="segment-dot" style={{ background: color }} />
            <span>{points.length > k ? `Point ${name} set` : `${k + 1}. Click Point ${name}`}</span>
          </div>
        ))}
      </div>

      <label className="check">
        <input
          type="checkbox"
          data-segment-line-cap
          checked={cap}
          disabled={busy}
          onChange={(e) => line.setCap(e.currentTarget.checked)}
        />
        <span>Fill caps on cut boundary</span>
      </label>

      <button
        type="button"
        className="primary modeling-primary-cta"
        data-segment-line-action="split"
        disabled={cannotCut}
        onClick={() => void line.cut("split")}
      >
        {activeLabel === LINE_CUT_LABELS.split ? "Splitting…" : "Split into 2 Meshes"}
      </button>

      <div className="segment-side-grid">
        <button
          type="button"
          data-segment-line-action="keepA"
          disabled={cannotCut}
          onClick={() => void line.cut("keepA")}
        >
          Keep Side A
        </button>
        <button
          type="button"
          data-segment-line-action="keepB"
          disabled={cannotCut}
          onClick={() => void line.cut("keepB")}
        >
          Keep Side B
        </button>
      </div>

      <button
        type="button"
        className="small"
        data-segment-line-clear
        disabled={busy || points.length === 0}
        onClick={() => line.clear()}
      >
        Clear Points
      </button>
    </div>
  );
}

const ALGORITHMS: readonly { id: SegmentAlgorithm; label: string }[] = [
  { id: "curvature", label: "Curvature (Smart)" },
  { id: "geodesic", label: "Geodesic Voronoi" },
];

function SeedSplitSection({ item }: { item: Item }) {
  const { seeds: tool } = useTool(SegmentCutTool);
  const state = useStoreSlice(tool, (s) => s);
  const { seeds, parts } = state;
  const { busy, activeLabel } = useCommandRunner();
  const count = partCount(parts);
  return (
    <div className="modeling-card-stack" data-segment-seeds-section>
      <div className="op modeling-card">
        <p className="muted small">
          Click <strong>2 or more points</strong> on the mesh surface — add as many seeds as needed to partition regions
          automatically along natural creases &amp; curvature boundaries.
        </p>

        <div className="modes" role="group" aria-label="Segmentation algorithm">
          {ALGORITHMS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              data-segment-algorithm={id}
              aria-pressed={state.algorithm === id}
              disabled={busy}
              onClick={() => tool.change({ algorithm: id })}
            >
              {label}
            </button>
          ))}
        </div>

        {state.algorithm === "curvature" ? (
          <div className="slider select-slider">
            <label htmlFor="segment-curvature-sens" className="select-slider-head">
              <span>Curvature / Crease Weight</span>
              <output className="select-slider-val">{state.curvatureSensitivity.toFixed(1)}</output>
            </label>
            <input
              id="segment-curvature-sens"
              type="range"
              min={0}
              max={16}
              step={0.5}
              data-segment-curvature-sensitivity
              value={state.curvatureSensitivity}
              disabled={busy}
              onChange={(e) => tool.change({ curvatureSensitivity: Number(e.currentTarget.value) })}
            />
          </div>
        ) : null}

        <div className="select-check-row">
          <label className="check">
            <input
              type="checkbox"
              data-segment-smooth-boundary
              checked={state.smoothBoundary}
              disabled={busy}
              onChange={(e) => tool.change({ smoothBoundary: e.currentTarget.checked })}
            />
            <span>Smooth seam</span>
          </label>
          <label className="check">
            <input
              type="checkbox"
              data-segment-keep-original
              checked={state.keepOriginal}
              disabled={busy}
              onChange={(e) => tool.change({ keepOriginal: e.currentTarget.checked })}
            />
            <span>Keep original</span>
          </label>
        </div>
      </div>

      <div className="op modeling-card">
        <div className="modeling-card-head">
          <span className="modeling-subhead">Seeds ({seeds.length})</span>
          <div className="segment-seed-controls">
            <button
              type="button"
              className="small"
              data-segment-seed-undo
              disabled={busy || seeds.length === 0}
              onClick={() => tool.undoSeed()}
            >
              Undo Pt
            </button>
            <button
              type="button"
              className="small"
              data-segment-seed-clear
              disabled={busy || seeds.length === 0}
              onClick={() => tool.clear()}
            >
              Clear
            </button>
          </div>
        </div>

        {seeds.length === 0 ? (
          <p className="muted small" data-segment-seed-empty>
            Click on {item.name} to place Seed 1, then Seed 2 (and optional Seeds 3, 4…).
          </p>
        ) : (
          <ul className="segment-seed-list" data-segment-seed-list>
            {seeds.map((seed, k) => (
              <SeedRow key={seed.id} seed={seed} index={k} />
            ))}
          </ul>
        )}

        <button
          type="button"
          className="primary modeling-primary-cta"
          data-segment-seeds-split
          disabled={busy || count < 2 || (item.locked && !state.keepOriginal)}
          onClick={() => void tool.split()}
        >
          {activeLabel === seedSplitLabel(count)
            ? "Splitting…"
            : count >= 2
              ? `Split into ${count} Segments`
              : "Place 2+ Seeds to Split"}
        </button>
      </div>
    </div>
  );
}

/** A seed, and how much of the mesh is its part. */
function SeedRow({ seed, index }: { seed: SegmentSeed; index: number }) {
  const { seeds: tool } = useTool(SegmentCutTool);
  const { seeds, parts } = useStoreSlice(tool, (s) => s);
  const triangles = parts?.counts[parts.seeds.indexOf(seed)] ?? 0;
  const total = parts?.counts.reduce((sum, n) => sum + n, 0) ?? 0;
  return (
    <li className="segment-seed-item" data-segment-seed={index}>
      <span className="segment-dot" style={{ background: segmentColorFor(index).css }} />
      <span className="segment-seed-name">Segment {index + 1}</span>
      {seeds.length >= 2 ? (
        <span className="segment-seed-count">
          {triangles.toLocaleString()} ({total > 0 ? Math.round((triangles / total) * 100) : 0}%)
        </span>
      ) : (
        <span className="segment-seed-count muted">Add 1+ more</span>
      )}
      {triangles > 0 ? (
        <button
          type="button"
          className="small"
          data-segment-select-faces={index}
          title="Select this segment's faces"
          onClick={() => tool.selectFaces(seed.id)}
        >
          Select
        </button>
      ) : null}
      <button
        type="button"
        className="icon small"
        aria-label={`Remove Segment ${index + 1}`}
        data-segment-seed-remove={index}
        onClick={() => tool.removeSeed(seed.id)}
      >
        ×
      </button>
    </li>
  );
}
