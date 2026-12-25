// What the viewport's context menu shows while a brush is on: the brushes and
// sizes needed most, what strokes do to the triangles, and the way out.
import type { ReactNode } from "react";
import { useEditor } from "../../../editor-core/react";
import type { Item } from "../../../editor-core/document/types";
import type { BrushId } from "../../../shared/domain/sculpt-types";
import { Icon } from "../../../shared/ui/Icons";
import { isAbout, MESH_MODE_NAMES, type MeshMode, meshModeOf, SIZE_PRESETS } from "../ux/sculpt-settings";
import { useSculpt } from "../ux/use-sculpt";

const QUICK_BRUSHES: readonly BrushId[] = ["inflate", "deflate", "smooth", "grab", "flatten"];

export function SculptMenu(props: {
  onFocus: (items: readonly Item[]) => void;
  onResetView: () => void;
  /** Closes the menu: after everything that is picked. */
  onClose: () => void;
}) {
  const { onFocus, onResetView, onClose } = props;
  const editor = useEditor();
  const { tool, settings, on, item } = useSculpt();
  const present = meshModeOf(settings);
  const pick = (run: () => void) => () => {
    run();
    onClose();
  };
  return (
    <div className="ctx-sculpt-block" data-ctx-sculpt-block>
      <div className="scene-context-head">
        <Icon name="brush" size={13} />
        <span className="scene-context-head-name">Sculpt · {item?.name ?? "Active Mesh"}</span>
      </div>

      <div className="ctx-section-label">Brush</div>
      <div className="ctx-sculpt-brush-grid" role="group" aria-label="Quick sculpt brushes">
        {QUICK_BRUSHES.map((id) => (
          <Pill
            key={id}
            action={`brush-${id}`}
            isActive={on === id}
            onPick={pick(() => editor.openTool("sculpt", id))}
          >
            {tool.brush(id).label}
          </Pill>
        ))}
      </div>

      <div className="ctx-section-label">Brush Size</div>
      <div className="ctx-pill-row ctx-pill-row-4" role="group" aria-label="Quick brush radius">
        {SIZE_PRESETS.map(({ name, size }) => (
          <Pill
            key={name}
            action={`radius-${name.toLowerCase()}`}
            isActive={isAbout(settings.size, size)}
            onPick={pick(() => tool.setSize(size))}
          >
            {name}
          </Pill>
        ))}
      </div>

      <div className="ctx-section-label">Topology</div>
      <div className="ctx-pill-row" role="group" aria-label="Sculpt topology mode">
        {(Object.keys(MESH_MODE_NAMES) as MeshMode[]).map((mode) => (
          <Pill
            key={mode}
            action={`topo-${mode}`}
            isActive={mode === present}
            onPick={pick(() => tool.setMeshMode(mode))}
          >
            {MESH_MODE_NAMES[mode]}
          </Pill>
        ))}
      </div>

      <div className="scene-context-sep" />
      {item === null ? null : (
        <button
          type="button"
          className="scene-context-item"
          role="menuitem"
          data-action="vp-ctx-focus"
          onClick={pick(() => onFocus([item]))}
        >
          <Icon name="target" size={13} />
          <span>Focus Mesh</span>
          <kbd className="ctx-kbd">F</kbd>
        </button>
      )}
      <button
        type="button"
        className="scene-context-item"
        role="menuitem"
        data-action="vp-ctx-reset-view"
        onClick={pick(onResetView)}
      >
        <Icon name="reset" size={13} />
        <span>Reset View</span>
      </button>
      <button
        type="button"
        className="scene-context-item"
        role="menuitem"
        data-action="vp-ctx-sculpt-exit"
        onClick={pick(() => {
          editor.toolbox.back();
          editor.view.showToast("Exited Sculpt mode", "info");
        })}
      >
        <Icon name="close" size={13} />
        <span>Exit Sculpt</span>
        <kbd className="ctx-kbd">Esc</kbd>
      </button>
    </div>
  );
}

function Pill(props: { action: string; isActive: boolean; onPick: () => void; children: ReactNode }) {
  const { action, isActive, onPick, children } = props;
  return (
    <button
      type="button"
      className={`ctx-pill-btn${isActive ? " is-active" : ""}`}
      data-action={`vp-ctx-sculpt-${action}`}
      onClick={onPick}
    >
      {children}
    </button>
  );
}
