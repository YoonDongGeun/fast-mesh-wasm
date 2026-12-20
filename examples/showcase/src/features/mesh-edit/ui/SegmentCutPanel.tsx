// 2-Point Segment & Cut Panel (#294):
// - Mode 1: 2-Point Screen-Line Plane Cut (click Point A & B -> live slicing plane ->
//   Split into 2 Meshes, Keep Side A, or Keep Side B in 1 atomic Undo step).
// - Mode 2: Multi-Point Smart Seed Segmentation (click 2, 3, 4+ seed points on the mesh ->
//   curvature/concavity-aware watershed or WASM geodesic Voronoi -> live color preview ->
//   1-click Split into N Segments in 1 atomic Undo step).
import type { Scene } from "fast-mesh-wasm";
import { useScene, useSelection } from "fast-mesh-wasm/react";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { useEffect, useMemo, useState } from "react";
import { useDocument, useEditor, useToolState } from "../../../editor-core/react";
import { Icon } from "../../../shared/ui/Icons";
import {
  computeScreenLineCutPlane,
  executeLineCut,
  executeSeedSplit,
  type LineCutMode,
  type SegmentAlgorithm,
  segmentColorFor,
  type SegmentCutPort,
  segmentMeshByCurvature,
  segmentMeshByGeodesic,
} from "../ux/segment-cut";

export function SegmentCutPanel(props: { scene: Scene | WorkerScene }) {
  const { scene } = props;
  const editor = useEditor();
  const store = useScene();
  const [selection] = useSelection();
  const items = useDocument((s) => s.items);
  const seg = useToolState((s) => s.segmentCut);
  const [busy, setBusy] = useState<string | null>(null);
  const [report, setReport] = useState<{ text: string; error?: boolean } | null>(null);

  const segmentCutPort: SegmentCutPort = useMemo(
    () => ({
      adoptSceneMesh: (s, m, n) => editor.document.adoptSceneMesh(s, m, n),
      setItemColor: (m, c) => editor.document.setItemColor(m, c),
      getSnapshot: () => editor.document.getSnapshot(),
      removeMesh: (s, it, opts) => editor.document.removeMesh(s, it, opts),
      pushHistoryStep: (l, d) => editor.workspace.pushHistoryStep(l, d),
    }),
    [editor],
  );

  const activeItem = useMemo(
    () => (selection !== null ? items.find((i) => i.mesh === selection) : undefined) ?? items[0] ?? null,
    [items, selection],
  );

  // Auto-arm on mount for the active mesh, and disarm on unmount.
  useEffect(() => {
    if (activeItem === null) return;
    const cur = editor.toolState.getSnapshot().segmentCut;
    const meshChanged = cur.mesh !== null && cur.mesh !== activeItem.mesh;
    editor.toolState.patchSegmentCut({
      armed: true,
      mesh: activeItem.mesh,
      ...(meshChanged
        ? {
            linePoints: [],
            lineViewDir: null,
            seeds: [],
            previewLabels: null,
            previewCounts: [],
          }
        : {}),
    });
  }, [editor, activeItem]);

  useEffect(() => {
    return () => {
      editor.toolState.patchSegmentCut({ armed: false });
    };
  }, [editor]);

  // Recompute live seed segmentation preview whenever seeds or parameters change.
  useEffect(() => {
    if (seg.mode !== "seeds" || activeItem === null || seg.seeds.length < 2) {
      if (seg.previewLabels !== null || seg.previewCounts.length > 0) {
        editor.toolState.patchSegmentCut({ previewLabels: null, previewCounts: [] });
      }
      return;
    }

    let cancelled = false;
    const run = async () => {
      try {
        const views = store.scene.views(activeItem.mesh);
        const pos = views.positions();
        const idx = views.indices();
        const res =
          seg.algorithm === "geodesic"
            ? await segmentMeshByGeodesic(scene, activeItem.mesh, pos, idx, seg.seeds, {
                smoothBoundary: seg.smoothBoundary,
              })
            : segmentMeshByCurvature(pos, idx, seg.seeds, {
                curvatureSensitivity: seg.curvatureSensitivity,
                smoothBoundary: seg.smoothBoundary,
              });
        if (!cancelled) {
          editor.toolState.patchSegmentCut({
            previewLabels: res.labels,
            previewCounts: res.counts,
          });
        }
      } catch (err) {
        if (!cancelled) {
          setReport({
            text: `Preview failed: ${err instanceof Error ? err.message : String(err)}`,
            error: true,
          });
        }
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [
    editor,
    activeItem,
    scene,
    store,
    seg.mode,
    seg.seeds,
    seg.algorithm,
    seg.curvatureSensitivity,
    seg.smoothBoundary,
  ]);

  const linePlane = useMemo(() => {
    if (seg.mode !== "line" || seg.linePoints.length < 2 || seg.lineViewDir === null) {
      return null;
    }
    return computeScreenLineCutPlane(seg.linePoints[0], seg.linePoints[1], seg.lineViewDir);
  }, [seg.mode, seg.linePoints, seg.lineViewDir]);

  const totalPreviewTris = useMemo(
    () => seg.previewCounts.reduce((acc, n) => acc + n, 0),
    [seg.previewCounts],
  );
  const nonEmptySegments = useMemo(
    () => seg.previewCounts.filter((c) => c > 0).length,
    [seg.previewCounts],
  );

  const handleLineCut = async (mode: LineCutMode) => {
    if (!activeItem || !linePlane || busy !== null) return;
    setBusy(mode);
    setReport(null);
    try {
      const { report: cutReport, addedItem } = await executeLineCut({
        store,
        app: segmentCutPort,
        item: activeItem,
        plane: linePlane,
        mode,
        cap: seg.lineCap,
      });
      editor.toolState.patchSegmentCut({ linePoints: [], lineViewDir: null });
      const msg =
        mode === "split"
          ? `Split into 2 meshes (${cutReport.keptTriangles.toLocaleString()} + ${cutReport.removedTriangles.toLocaleString()} tris${addedItem ? ` · "${addedItem.name}"` : ""})`
          : `Kept ${cutReport.keptTriangles.toLocaleString()} tris (removed ${cutReport.removedTriangles.toLocaleString()})`;
      setReport({ text: msg });
      editor.workspace.showToast(`${msg} (Ctrl+Z to undo)`, "success");
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setReport({ text: `Cut failed: ${message}`, error: true });
      editor.workspace.showToast(`Cut failed: ${message}`, "warn");
    } finally {
      setBusy(null);
    }
  };

  const handleSeedSplit = async () => {
    if (!activeItem || !seg.previewLabels || nonEmptySegments < 2 || busy !== null) return;
    setBusy("split-seeds");
    setReport(null);
    try {
      const created = await executeSeedSplit({
        store,
        app: segmentCutPort,
        item: activeItem,
        seeds: seg.seeds,
        labels: seg.previewLabels,
        keepOriginal: seg.keepOriginal,
      });
      editor.toolState.patchSegmentCut({
        seeds: [],
        previewLabels: null,
        previewCounts: [],
      });
      const msg = `Split into ${created.length} segments`;
      setReport({ text: `${msg} (${created.map((c) => c.name).join(", ")})` });
      editor.workspace.showToast(`${msg} (Ctrl+Z to undo)`, "success");
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setReport({ text: `Segment split failed: ${message}`, error: true });
      editor.workspace.showToast(`Segment split failed: ${message}`, "warn");
    } finally {
      setBusy(null);
    }
  };

  const selectSegmentFaces = (seedIdx: number) => {
    if (!activeItem || !seg.previewLabels) return;
    const tris: number[] = [];
    for (let t = 0; t < seg.previewLabels.length; t++) {
      if (seg.previewLabels[t] === seedIdx) {
        tris.push(t);
      }
    }
    const selected = Uint32Array.from(tris);
    editor.toolState.updateWave6((prev) => ({
      ...prev,
      select: {
        ...prev.select,
        selectedByMesh: { ...prev.select.selectedByMesh, [activeItem.id]: selected },
      },
    }));
    editor.workspace.showToast(`Selected ${tris.length.toLocaleString()} faces from Segment ${seedIdx + 1}`, "info");
  };

  const removeSeed = (seedId: number) => {
    const remaining = seg.seeds
      .filter((s) => s.id !== seedId)
      .map((s, idx) => {
        const col = segmentColorFor(idx);
        return {
          ...s,
          colorHex: col.hex,
          colorCss: col.css,
          label: `Segment ${idx + 1}`,
        };
      });
    editor.toolState.patchSegmentCut({
      seeds: remaining,
      ...(remaining.length < 2 ? { previewLabels: null, previewCounts: [] } : {}),
    });
  };

  return (
    <section className="panel segment-cut-panel" aria-label="Segment and Cut" data-panel="segment-cut">
      {activeItem === null ? (
        <p className="muted">Load or select a mesh to use 2-Point Line Cut or Smart Seed Segmentation.</p>
      ) : (
        <>
          {/* Mode Switcher */}
          <div className="op modeling-card">
            <div className="modes segment-mode-tabs" role="group" aria-label="Segment and Cut mode">
              <button
                type="button"
                className="segment-mode-card"
                data-segment-mode="line"
                aria-pressed={seg.mode === "line"}
                onClick={() => editor.toolState.patchSegmentCut({ mode: "line", armed: true })}
              >
                <Icon name="scissors" size={16} />
                <span>2-Point Line Cut</span>
              </button>
              <button
                type="button"
                className="segment-mode-card"
                data-segment-mode="seeds"
                aria-pressed={seg.mode === "seeds"}
                onClick={() => editor.toolState.patchSegmentCut({ mode: "seeds", armed: true })}
              >
                <Icon name="sparkles" size={16} />
                <span>Smart Segment (2+ Pts)</span>
              </button>
            </div>

            <div className="segment-pick-row">
              <span className="muted small">
                Target: <strong>{activeItem.name}</strong>
              </span>
              <button
                type="button"
                className={`small${seg.armed ? " primary" : ""}`}
                data-segment-arm
                aria-pressed={seg.armed}
                onClick={() => editor.toolState.patchSegmentCut({ armed: !seg.armed, mesh: activeItem.mesh })}
              >
                {seg.armed ? "Picking Active" : "Resume Picking"}
              </button>
            </div>
          </div>

          {/* Mode 1: 2-Point Screen-Line Cut */}
          {seg.mode === "line" ? (
            <div className="op modeling-card" data-segment-line-section>
              <p className="muted small">
                Click <strong>Point A</strong> and <strong>Point B</strong> in the 3D viewport to slice{" "}
                {activeItem.name} along the camera-aligned cut plane.
              </p>

              <div className="segment-point-pills">
                <div
                  className={`segment-point-pill${seg.linePoints.length >= 1 ? " is-set" : ""}`}
                  data-segment-point="A"
                >
                  <span className="segment-dot" style={{ background: "#3b82f6" }} />
                  <span>{seg.linePoints.length >= 1 ? "Point A set" : "1. Click Point A"}</span>
                </div>
                <div
                  className={`segment-point-pill${seg.linePoints.length >= 2 ? " is-set" : ""}`}
                  data-segment-point="B"
                >
                  <span className="segment-dot" style={{ background: "#f59e0b" }} />
                  <span>{seg.linePoints.length >= 2 ? "Point B set" : "2. Click Point B"}</span>
                </div>
              </div>

              <label className="check">
                <input
                  type="checkbox"
                  data-segment-line-cap
                  checked={seg.lineCap}
                  disabled={busy !== null}
                  onChange={(e) => editor.toolState.patchSegmentCut({ lineCap: e.currentTarget.checked })}
                />
                <span>Fill caps on cut boundary</span>
              </label>

              <button
                type="button"
                className="primary modeling-primary-cta"
                data-segment-line-action="split"
                disabled={busy !== null || linePlane === null}
                onClick={() => void handleLineCut("split")}
              >
                {busy === "split" ? "Splitting…" : "Split into 2 Meshes"}
              </button>

              <div className="segment-side-grid">
                <button
                  type="button"
                  data-segment-line-action="keepA"
                  disabled={busy !== null || linePlane === null}
                  onClick={() => void handleLineCut("keepA")}
                >
                  Keep Side A
                </button>
                <button
                  type="button"
                  data-segment-line-action="keepB"
                  disabled={busy !== null || linePlane === null}
                  onClick={() => void handleLineCut("keepB")}
                >
                  Keep Side B
                </button>
              </div>

              <button
                type="button"
                className="small"
                data-segment-line-clear
                disabled={busy !== null || seg.linePoints.length === 0}
                onClick={() => editor.toolState.patchSegmentCut({ linePoints: [], lineViewDir: null })}
              >
                Clear Points
              </button>
            </div>
          ) : (
            /* Mode 2: Multi-Point Curvature-Aware & Geodesic Seed Segmentation */
            <div className="modeling-card-stack" data-segment-seeds-section>
              <div className="op modeling-card">
                <p className="muted small">
                  Click <strong>2 or more points</strong> on the mesh surface — add as many seeds as needed to
                  partition regions automatically along natural creases &amp; curvature boundaries.
                </p>

                <div className="modes" role="group" aria-label="Segmentation algorithm">
                  {(
                    [
                      ["curvature", "Curvature (Smart)"],
                      ["geodesic", "Geodesic Voronoi"],
                    ] as readonly [SegmentAlgorithm, string][]
                  ).map(([alg, label]) => (
                    <button
                      key={alg}
                      type="button"
                      data-segment-algorithm={alg}
                      aria-pressed={seg.algorithm === alg}
                      disabled={busy !== null}
                      onClick={() => editor.toolState.patchSegmentCut({ algorithm: alg })}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {seg.algorithm === "curvature" ? (
                  <div className="slider select-slider">
                    <label htmlFor="segment-curvature-sens" className="select-slider-head">
                      <span>Curvature / Crease Weight</span>
                      <output className="select-slider-val">{seg.curvatureSensitivity.toFixed(1)}</output>
                    </label>
                    <input
                      id="segment-curvature-sens"
                      type="range"
                      min={0}
                      max={16}
                      step={0.5}
                      data-segment-curvature-sensitivity
                      value={seg.curvatureSensitivity}
                      disabled={busy !== null}
                      onChange={(e) =>
                        editor.toolState.patchSegmentCut({ curvatureSensitivity: Number(e.currentTarget.value) })
                      }
                    />
                  </div>
                ) : null}

                <div className="select-check-row">
                  <label className="check">
                    <input
                      type="checkbox"
                      data-segment-smooth-boundary
                      checked={seg.smoothBoundary}
                      disabled={busy !== null}
                      onChange={(e) => editor.toolState.patchSegmentCut({ smoothBoundary: e.currentTarget.checked })}
                    />
                    <span>Smooth seam</span>
                  </label>
                  <label className="check">
                    <input
                      type="checkbox"
                      data-segment-keep-original
                      checked={seg.keepOriginal}
                      disabled={busy !== null}
                      onChange={(e) => editor.toolState.patchSegmentCut({ keepOriginal: e.currentTarget.checked })}
                    />
                    <span>Keep original</span>
                  </label>
                </div>
              </div>

              <div className="op modeling-card">
                <div className="modeling-card-head">
                  <span className="modeling-subhead">
                    Seeds ({seg.seeds.length})
                  </span>
                  <div className="segment-seed-controls">
                    <button
                      type="button"
                      className="small"
                      data-segment-seed-undo
                      disabled={busy !== null || seg.seeds.length === 0}
                      onClick={() => {
                        const next = seg.seeds.slice(0, -1);
                        editor.toolState.patchSegmentCut({
                          seeds: next,
                          ...(next.length < 2 ? { previewLabels: null, previewCounts: [] } : {}),
                        });
                      }}
                    >
                      Undo Pt
                    </button>
                    <button
                      type="button"
                      className="small"
                      data-segment-seed-clear
                      disabled={busy !== null || seg.seeds.length === 0}
                      onClick={() =>
                        editor.toolState.patchSegmentCut({ seeds: [], previewLabels: null, previewCounts: [] })
                      }
                    >
                      Clear
                    </button>
                  </div>
                </div>

                {seg.seeds.length === 0 ? (
                  <p className="muted small" data-segment-seed-empty>
                    Click on {activeItem.name} to place Seed 1, then Seed 2 (and optional Seeds 3, 4…).
                  </p>
                ) : (
                  <ul className="segment-seed-list" data-segment-seed-list>
                    {seg.seeds.map((seed, idx) => {
                      const count = seg.previewCounts[idx] ?? 0;
                      const pct =
                        totalPreviewTris > 0 ? Math.round((count / totalPreviewTris) * 100) : 0;
                      return (
                        <li key={seed.id} className="segment-seed-item" data-segment-seed={idx}>
                          <span className="segment-dot" style={{ background: seed.colorCss }} />
                          <span className="segment-seed-name">{seed.label}</span>
                          {seg.seeds.length >= 2 ? (
                            <span className="segment-seed-count">
                              {count.toLocaleString()} ({pct}%)
                            </span>
                          ) : (
                            <span className="segment-seed-count muted">Add 1+ more</span>
                          )}
                          {seg.previewLabels !== null && count > 0 ? (
                            <button
                              type="button"
                              className="small"
                              data-segment-select-faces={idx}
                              title="Select this segment's faces"
                              onClick={() => selectSegmentFaces(idx)}
                            >
                              Select
                            </button>
                          ) : null}
                          <button
                            type="button"
                            className="icon small"
                            aria-label={`Remove ${seed.label}`}
                            data-segment-seed-remove={idx}
                            onClick={() => removeSeed(seed.id)}
                          >
                            ×
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}

                <button
                  type="button"
                  className="primary modeling-primary-cta"
                  data-segment-seeds-split
                  disabled={busy !== null || nonEmptySegments < 2}
                  onClick={() => void handleSeedSplit()}
                >
                  {busy === "split-seeds"
                    ? "Splitting…"
                    : nonEmptySegments >= 2
                      ? `Split into ${nonEmptySegments} Segments`
                      : "Place 2+ Seeds to Split"}
                </button>
              </div>
            </div>
          )}

          {report ? (
            <p
              className={report.error ? "report error small" : "report small"}
              data-segment-report
            >
              {report.text}
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}
