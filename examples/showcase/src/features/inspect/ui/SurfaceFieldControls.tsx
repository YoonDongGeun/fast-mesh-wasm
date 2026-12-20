// Surface field analysis controls (curvature, thickness, distance) for the Inspect panel.
// Binds directly to `EditorDocument` and `editor.commands.inspect`.
import type { MeshHandle } from "fast-mesh-wasm";
import { useState } from "react";
import { COLORMAPS, SURFACE_FIELD_MODES } from "../../../editor-core/commands/inspect";
import type { Item } from "../../../editor-core/document/editor-document";
import { useCommandRunner, useDocument, useEditor } from "../../../editor-core/react";
import type { SurfaceColormap, SurfaceFieldMode, SurfaceFieldState } from "../../../editor-core/state/types";
import { LengthInput } from "../../../shared/ui/LengthInput";
import type { LengthUnit } from "../../../shared/ux/units";
import { FieldLegend } from "./FieldLegend";

export function SurfaceFieldControls(props: {
  items: readonly Item[];
  selection: MeshHandle | null;
  unit: LengthUnit;
}) {
  const { items, selection, unit } = props;
  const editor = useEditor();
  const runner = useCommandRunner(editor);
  const sf = useDocument((s) => s.surfaceField);
  const summary = useDocument((s) => s.lastFieldSummary);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const inspectedMesh =
    (sf.mesh !== null && items.some((i) => i.mesh === sf.mesh) ? sf.mesh : null) ??
    (selection !== null && items.some((i) => i.mesh === selection) ? selection : null) ??
    items[0]?.mesh ??
    null;
  const targetMesh =
    (sf.target !== null && items.some((i) => i.mesh === sf.target) && sf.target !== inspectedMesh ? sf.target : null) ??
    items.find((i) => i.mesh !== inspectedMesh)?.mesh ??
    null;

  const computeAndApply = async (nextState: SurfaceFieldState, autoRange: boolean) => {
    setError(null);
    if (nextState.mode === "none" || nextState.mesh === null) {
      editor.commands.inspect.clearSurfaceField.execute();
      return;
    }
    setBusy(true);
    const prevError = editor.runner.getSnapshot().lastError;
    try {
      const applied = await editor.commands.inspect.applySurfaceField.execute({
        mesh: nextState.mesh,
        mode: nextState.mode,
        target: nextState.target,
        map: nextState.map,
        min: nextState.min,
        max: nextState.max,
        maxDistance: nextState.maxDistance,
        autoRange,
      });
      if (applied === undefined) {
        const nextError = editor.runner.getSnapshot().lastError;
        if (nextError !== null && nextError !== prevError && nextError.id === "inspect:apply-surface-field") {
          setError(nextError.message);
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const switchMode = (mode: SurfaceFieldMode) => {
    const nextState: SurfaceFieldState = { ...sf, mode, mesh: inspectedMesh, target: targetMesh };
    editor.document.setSurfaceField(nextState);
    void computeAndApply(nextState, true);
  };

  const chooseMesh = (index: number) => {
    const nextMesh = items[index]?.mesh ?? null;
    const nextTarget = targetMesh === nextMesh ? (items.find((i) => i.mesh !== nextMesh)?.mesh ?? null) : targetMesh;
    const nextState: SurfaceFieldState = { ...sf, mesh: nextMesh, target: nextTarget };
    editor.document.setSurfaceField(nextState);
    void computeAndApply(nextState, true);
  };

  const chooseTarget = (index: number) => {
    const nextTarget = items[index]?.mesh ?? null;
    const nextState: SurfaceFieldState = { ...sf, mesh: inspectedMesh, target: nextTarget };
    editor.document.setSurfaceField(nextState);
    void computeAndApply(nextState, true);
  };

  const setLimit = (mm: number) => {
    const nextMax = Math.max(0.01, mm);
    const nextState: SurfaceFieldState = { ...sf, mesh: inspectedMesh, target: targetMesh, maxDistance: nextMax };
    editor.document.setSurfaceField({ maxDistance: nextMax });
    void computeAndApply(nextState, false);
  };

  const updateAppearance = (patch: { map?: SurfaceColormap; min?: number; max?: number }) => {
    editor.commands.inspect.updateSurfaceFieldAppearance({
      ...patch,
      mesh: inspectedMesh,
      target: targetMesh,
    });
  };

  const setRangeEnd = (end: "min" | "max", v: number) => {
    if (Number.isFinite(v)) updateAppearance(end === "min" ? { min: v } : { max: v });
  };

  const autoRange = () => {
    if (summary === null) return;
    const lo = summary.min;
    const hi = summary.max > summary.min ? summary.max : summary.min + 1;
    updateAppearance({ min: lo, max: hi });
  };

  const mapMeta = COLORMAPS.find((c) => c.id === sf.map) ?? COLORMAPS[0];
  const anyBusy = busy || runner.busy;

  return (
    <div className="op surface-field-panel">
      <h3>Surface Field Analysis</h3>
      <div className="modes inspect-mode-grid" role="group" aria-label="Surface field mode">
        {SURFACE_FIELD_MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            data-inspect-field-mode={m.id}
            aria-pressed={sf.mode === m.id}
            title={m.title}
            disabled={anyBusy || (m.id !== "none" && items.length === 0) || (m.id === "distance" && items.length < 2)}
            onClick={() => switchMode(m.id)}
          >
            {m.label}
          </button>
        ))}
      </div>

      {sf.mode !== "none" && items.length > 0 ? (
        <div className="inspect-subcard">
          <div className="picker">
            <span>On</span>
            <select
              aria-label="Field source mesh"
              data-inspect-field-mesh
              value={inspectedMesh === null ? "" : String(items.findIndex((i) => i.mesh === inspectedMesh))}
              disabled={anyBusy}
              onChange={(e) => chooseMesh(Number(e.currentTarget.value))}
            >
              {items.map((it, idx) => (
                <option key={it.id} value={String(idx)}>
                  {it.name}
                </option>
              ))}
            </select>
          </div>

          {sf.mode === "distance" ? (
            <div className="picker">
              <span>To</span>
              <select
                aria-label="Distance target mesh"
                data-inspect-field-target
                value={targetMesh === null ? "" : String(items.findIndex((i) => i.mesh === targetMesh))}
                disabled={anyBusy}
                onChange={(e) => chooseTarget(Number(e.currentTarget.value))}
              >
                {items
                  .filter((it) => it.mesh !== inspectedMesh)
                  .map((it) => {
                    const idx = items.indexOf(it);
                    return (
                      <option key={it.id} value={String(idx)}>
                        {it.name}
                      </option>
                    );
                  })}
              </select>
            </div>
          ) : null}

          <div className="op-row">
            <label className="field">
              colormap
              <select
                aria-label="Field colormap"
                data-inspect-field-map
                value={sf.map}
                onChange={(e) => updateAppearance({ map: e.currentTarget.value as SurfaceColormap })}
              >
                {COLORMAPS.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            {sf.mode === "distance" || sf.mode === "thickness" ? (
              <label className="field">
                limit ({unit})
                <LengthInput
                  aria-label="Field max distance"
                  data-inspect-field-maxdist
                  min={0.01}
                  mm={sf.maxDistance}
                  unit={unit}
                  onMm={(mm) => setLimit(mm)}
                />
              </label>
            ) : null}
          </div>

          <div className="op-row">
            <label className="field">
              min
              <input
                type="number"
                step="any"
                aria-label="Field range minimum"
                data-inspect-field-min
                value={Number(sf.min.toFixed(4))}
                onChange={(e) => setRangeEnd("min", Number(e.currentTarget.value))}
              />
            </label>
            <label className="field">
              max
              <input
                type="number"
                step="any"
                aria-label="Field range maximum"
                data-inspect-field-max
                value={Number(sf.max.toFixed(4))}
                onChange={(e) => setRangeEnd("max", Number(e.currentTarget.value))}
              />
            </label>
            <button
              type="button"
              data-inspect-field-auto
              disabled={summary === null}
              onClick={autoRange}
            >
              Auto
            </button>
          </div>

          <FieldLegend map={mapMeta.id} lo={sf.min.toPrecision(3)} hi={sf.max.toPrecision(3)} />

          {summary !== null ? (
            <p className="muted" data-inspect-field-stats>
              min {summary.min.toPrecision(3)} · mean {summary.mean.toPrecision(3)} · max {summary.max.toPrecision(3)}
            </p>
          ) : null}
        </div>
      ) : null}

      {anyBusy ? <p className="muted busy">Computing surface field...</p> : null}
      {error !== null ? <p className="report error">{error}</p> : null}
    </div>
  );
}
