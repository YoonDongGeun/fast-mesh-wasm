// Clean dropdown popover triggered from the Scene Tree "+ Add" button:
// rendered via Portal into document.body with fixed viewport coordinates so
// it is never clipped by the narrow Scene Tree sidebar.
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useEditor, useView } from "../../editor-core/react";
import { createDialogOf } from "../../features/home/ux/create-dialog-state";
import { bigFileParams, useImportScaleDraft } from "../../features/home/ux/mesh-list";
import { useProjectFile } from "../../features/home/ux/use-project-file";
import { reliefDialogOf } from "../../features/mesh-edit/ux/relief-dialog-state";
import { textDialogOf } from "../../features/mesh-edit/ux/text-dialog-state";
import { formatTriangles } from "../../io/big-file";
import { PHANTOM_NAMES, type PhantomKind } from "../../io/phantom";
import { SAMPLE_NAMES, type SampleKind } from "../../io/vtkjs";
import { Icon } from "../../shared/ui/Icons";
import { IMPORT_UNITS } from "../../shared/ux/units";

export function AddMenuPopover(props: {
  open: boolean;
  anchorRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onPickFiles: () => void;
  onLoadDemo: () => void;
  onLoadSample: (kind: SampleKind) => void;
  onLoadPhantom: (kind: PhantomKind) => void;
}) {
  const { open, anchorRef, onClose, onPickFiles, onLoadDemo, onLoadSample, onLoadPhantom } = props;
  const editor = useEditor();
  const ref = useRef<HTMLDivElement>(null);
  const project = useProjectFile();
  const decimateOnLoad = useView((s) => s.decimateOnLoad);
  const { scale, draft, invalid, chooseUnits, typeFactor, endEdit } = useImportScaleDraft(editor.view);
  const [showImportOpts, setShowImportOpts] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; maxHeight: number }>({
    top: 88,
    left: 12,
    maxHeight: 520,
  });
  const big = bigFileParams();

  useLayoutEffect(() => {
    if (!open) return;
    const updatePosition = () => {
      const rect = anchorRef.current?.getBoundingClientRect();
      const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
      const vh = typeof window !== "undefined" ? window.innerHeight : 720;
      const width = 276;
      const top = rect ? Math.min(vh - 120, Math.max(8, rect.bottom + 6)) : 88;
      const left = rect ? Math.min(vw - width - 8, Math.max(8, rect.left)) : 12;
      const maxHeight = Math.max(160, vh - top - 12);
      setPos({ top, left, maxHeight });
    };
    updatePosition();
    window.addEventListener("resize", updatePosition);
    return () => window.removeEventListener("resize", updatePosition);
  }, [open, anchorRef]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (anchorRef.current && anchorRef.current.contains(target)) {
        return;
      }
      if (ref.current && !ref.current.contains(target)) {
        onClose();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, anchorRef, onClose]);

  if (!open) return null;

  const content = (
    <div
      ref={ref}
      className="add-popover"
      role="dialog"
      aria-label="Add or import"
      data-add-popover
      style={{ top: pos.top, left: pos.left, maxHeight: pos.maxHeight }}
    >
      <div className="add-popover-section">
        <span className="add-popover-label">Import &amp; Project</span>
        <div className="add-popover-grid">
          <button
            type="button"
            className="add-popover-item full primary"
            data-action="add-open-files"
            onClick={() => {
              onClose();
              onPickFiles();
            }}
          >
            <Icon name="upload" size={14} />
            Open Mesh or DICOM…
          </button>
          <button
            type="button"
            className="add-popover-item"
            data-action="project-open"
            onClick={() => {
              onClose();
              project.open();
            }}
          >
            <Icon name="folder" size={14} />
            Open Project
          </button>
          <button
            type="button"
            className="add-popover-item"
            data-action="project-save"
            onClick={() => {
              onClose();
              project.save();
            }}
          >
            <Icon name="download" size={14} />
            Save Project
          </button>
        </div>
      </div>

      <div className="add-popover-section">
        <span className="add-popover-label">Create Geometry</span>
        <div className="add-popover-grid">
          <button
            type="button"
            className="add-popover-item"
            onClick={() => {
              onClose();
              createDialogOf(editor).open();
            }}
          >
            <Icon name="cube" size={14} />
            Shape…
          </button>
          <button
            type="button"
            className="add-popover-item"
            onClick={() => {
              onClose();
              textDialogOf(editor).open();
            }}
          >
            <Icon name="sparkles" size={14} />
            3D Text…
          </button>
          <button
            type="button"
            className="add-popover-item full"
            onClick={() => {
              onClose();
              reliefDialogOf(editor).open();
            }}
          >
            <Icon name="layers" size={14} />
            Image to Relief…
          </button>
        </div>
      </div>

      <div className="add-popover-section">
        <span className="add-popover-label">Samples &amp; Medical CT</span>
        <div className="add-popover-model-grid">
          {(Object.keys(PHANTOM_NAMES) as PhantomKind[]).map((kind) => {
            const action = `dicom-demo-${kind}`;
            const label = PHANTOM_NAMES[kind];
            return (
              <button
                key={kind}
                type="button"
                className="add-popover-model-card model-card"
                data-action={action}
                title={`Mesh a procedural ${label.toLowerCase()} DICOM series`}
                onClick={() => {
                  onClose();
                  onLoadPhantom(kind);
                }}
              >
                <img
                  src={`${import.meta.env.BASE_URL}previews/${action}.webp`}
                  alt={`Preview of ${label}`}
                  width={40}
                  height={40}
                  decoding="async"
                />
                <span>{label} CT</span>
              </button>
            );
          })}
          {(Object.keys(SAMPLE_NAMES) as SampleKind[]).map((kind) => {
            const action = `sample-${kind}`;
            const label = SAMPLE_NAMES[kind];
            return (
              <button
                key={kind}
                type="button"
                className="add-popover-model-card model-card"
                data-action={action}
                title={`Mesh the bundled ${label.toLowerCase()} CT series`}
                onClick={() => {
                  onClose();
                  onLoadSample(kind);
                }}
              >
                <img
                  src={`${import.meta.env.BASE_URL}previews/${action}.webp`}
                  alt={`Preview of ${label}`}
                  width={40}
                  height={40}
                  decoding="async"
                />
                <span>{label}</span>
              </button>
            );
          })}
          <button
            type="button"
            className="add-popover-model-card model-card"
            data-action="demo-meshes"
            title="Generate the demo meshes A, B and C"
            onClick={() => {
              onClose();
              onLoadDemo();
            }}
          >
            <img
              src={`${import.meta.env.BASE_URL}previews/demo-meshes.webp`}
              alt="Preview of Demo A/B/C"
              width={40}
              height={40}
              decoding="async"
            />
            <span>Demo A/B/C</span>
          </button>
        </div>
      </div>

      <div className="add-popover-section">
        <button
          type="button"
          className="small"
          data-action="toggle-import-settings"
          onClick={() => setShowImportOpts((v) => !v)}
        >
          {showImportOpts ? "Hide Import Settings" : "Import Settings…"}
        </button>
        {showImportOpts ? (
          <div className="import-scale small">
            <label className="field">
              Assume unit
              <select
                data-control="import-units"
                value={scale.units ?? "custom"}
                onChange={(e) => chooseUnits(e.currentTarget.value)}
              >
                {IMPORT_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
                {scale.units === null ? <option value="custom">custom</option> : null}
              </select>
            </label>
            <label className="field">
              ×
              <input
                type="number"
                data-control="import-scale"
                min={0}
                step="any"
                aria-invalid={invalid}
                value={draft ?? scale.factor}
                onChange={(e) => typeFactor(e.currentTarget.value)}
                onBlur={endEdit}
              />
            </label>
            <label className="check small">
              <input
                type="checkbox"
                data-action="decimate-on-load"
                checked={decimateOnLoad}
                onChange={(e) => editor.view.setDecimateOnLoad(e.currentTarget.checked)}
              />
              Decimate past {formatTriangles(big.decimateTriangles)}
            </label>
          </div>
        ) : null}
      </div>
      {project.message !== null ? <p className="report error">{project.message}</p> : null}
    </div>
  );

  return typeof document !== "undefined" ? createPortal(content, document.body) : content;
}
