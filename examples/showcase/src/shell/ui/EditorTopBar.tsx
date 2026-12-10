// Sleek 44px top editor header:
// - Left: Brand + Editor Switcher segmented control (driven by EditorRegistry)
// - Center: Active editor's contextual TopTools
// - Right: Undo/Redo, Command Search (Ctrl+K), Units, Theme, Help
import { useViewState, useWorkspaceState } from "../../app/state/app-state";
import { useUndoRedo } from "../../app/ux/use-undo-redo";
import { Icon } from "../../shared/ui/Icons";
import { getEditor, useEditors, type EditorContextProps } from "../editors/registry";

export function EditorTopBar(props: EditorContextProps) {
  const { app, onOpenHelp } = props;
  const { canUndo, canRedo, undo: onUndo, redo: onRedo } = useUndoRedo();
  const editors = useEditors();
  const activeEditorId = useWorkspaceState(app.workspace, (s) => s.activeEditor);
  const simpleMode = useViewState(app.view, (s) => s.simpleMode);
  const units = useViewState(app.view, (s) => s.units);
  const theme = useViewState(app.view, (s) => s.theme);
  const activeEditor = getEditor(activeEditorId) ?? editors[0];
  const TopTools = activeEditor?.TopTools;

  return (
    <header className="editor-topbar" aria-label="Editor header">
      <div className="topbar-left">
        <div className="brand-mark" title="Fast-Mesh Studio">
          <span className="brand-dot" aria-hidden="true" />
          <span className="brand-name">FastMesh</span>
        </div>

        <nav className="editor-switcher" role="tablist" aria-label="Editor switcher">
          {editors.map((ed) => {
            const selected = ed.id === activeEditorId;
            const badge = ed.badgeCount ? ed.badgeCount(app) : 0;
            return (
              <button
                key={ed.id}
                type="button"
                role="tab"
                data-editor-switch={ed.id}
                aria-selected={selected}
                title={ed.description}
                onClick={() => app.setActiveEditor(ed.id)}
              >
                <Icon name={ed.icon} size={14} />
                <span>{ed.shortLabel}</span>
                {badge > 0 ? <span className="editor-badge">{badge}</span> : null}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="topbar-center">
        {TopTools ? <TopTools {...props} /> : null}
      </div>

      <div className="topbar-right">
        {activeEditorId === "mesh" ? (
          <button
            type="button"
            className={`topbar-mode-btn${simpleMode ? " is-simple" : ""}`}
            data-action="toggle-simple-mode"
            aria-pressed={simpleMode}
            onClick={() => app.toggleSimpleMode()}
            title={
              simpleMode
                ? "Simple Mode active — click for Full Mode with all tool categories"
                : "Switch to Simple Mode (essential tools in one compact strip)"
            }
          >
            <Icon name="wand" size={13} />
            <span>{simpleMode ? "Simple" : "Full"}</span>
          </button>
        ) : null}

        <div className="topbar-icon-group">
          <button
            type="button"
            className="topbar-icon-btn"
            data-action="undo"
            disabled={!canUndo}
            onClick={onUndo}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
          >
            <Icon name="undo" size={15} />
          </button>
          <button
            type="button"
            className="topbar-icon-btn"
            data-action="redo"
            disabled={!canRedo}
            onClick={onRedo}
            title="Redo (Ctrl+Shift+Z)"
            aria-label="Redo"
          >
            <Icon name="redo" size={15} />
          </button>
        </div>

        <button
          type="button"
          className="topbar-search-btn"
          data-action="command-palette"
          onClick={() => app.setCommandPaletteOpen(true)}
          title="Search commands & tools (Ctrl+K)"
        >
          <Icon name="search" size={13} />
          <span>Search</span>
          <kbd>Ctrl+K</kbd>
        </button>

        <button
          type="button"
          className="topbar-pill-btn"
          data-action="ribbon-units"
          onClick={() => app.setUnits(units === "mm" ? "in" : "mm")}
          title="Switch display unit (mm / in)"
        >
          {units}
        </button>

        <button
          type="button"
          className="topbar-icon-btn"
          data-action="topbar-theme"
          onClick={() => app.setTheme(theme === "dark" ? "light" : "dark")}
          title={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          aria-label="Toggle theme"
        >
          <Icon name={theme === "dark" ? "sun" : "moon"} size={15} />
        </button>

        <button
          type="button"
          className="topbar-icon-btn"
          data-action="help"
          onClick={onOpenHelp}
          title="Keyboard shortcuts (?)"
          aria-label="Help"
        >
          <Icon name="help" size={15} />
        </button>
      </div>
    </header>
  );
}
