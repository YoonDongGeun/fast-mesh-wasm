// The mesh editor's tools: the category tabs in the top bar, and under it the
// buttons of the category that shows, or of the few tools of simple mode. What
// there is to show is in the tool catalog.
import { QuickRepairButtons } from "../../app/ui/feature-parts";
import { preloadTab } from "../../app/ux/feature-chunks";
import { useEditor, useStoreSlice, useView } from "../../editor-core/react";
import {
  type PanelToolId,
  SIMPLE_TOOLS,
  TOOL_CATALOG,
  toolEntry,
  type ToolTab,
  toolsOf,
} from "../../editor-core/tool-catalog";
import type { EditorContextProps } from "../../shell/editors/registry";
import { Icon, type IconName } from "../../shared/ui/Icons";

const MESH_CATEGORIES: readonly { id: ToolTab; label: string; icon: IconName }[] = [
  { id: "select", label: "Select", icon: "select" },
  { id: "repair", label: "Repair", icon: "wrench" },
  { id: "edit", label: "Edit", icon: "scissors" },
  { id: "sculpt", label: "Sculpt", icon: "brush" },
  { id: "align", label: "Align", icon: "target" },
  { id: "inspect", label: "Inspect", icon: "ruler" },
  { id: "print", label: "Print", icon: "grid" },
];

export function MeshTopTools({ editor }: EditorContextProps) {
  const current = useView((s) => s.activeTab);
  const simpleMode = useView((s) => s.simpleMode);

  if (simpleMode) {
    return (
      <div className="top-simple-banner" data-simple-banner>
        <Icon name="wand" size={13} />
        <span>Simple Mode — essential mesh tools</span>
        <button
          type="button"
          className="top-simple-link"
          onClick={() => editor.view.setSimpleMode(false)}
        >
          Show all categories
        </button>
      </div>
    );
  }

  return (
    <nav className="top-tools-group" role="tablist" aria-label="Mesh tool categories">
      {MESH_CATEGORIES.map((cat) => (
        <button
          key={cat.id}
          type="button"
          role="tab"
          data-ribbon-tab={cat.id}
          aria-selected={current === cat.id}
          onPointerEnter={() => preloadTab(cat.id)}
          onClick={() => editor.openTab(cat.id)}
        >
          <Icon name={cat.icon} size={14} />
          <span>{cat.label}</span>
        </button>
      ))}
    </nav>
  );
}

export function MeshToolStrip() {
  const editor = useEditor();
  const category = useView((s) => s.activeTab);
  const openTool = useStoreSlice(editor.toolbox, (s) => s.tool);
  const simpleMode = useView((s) => s.simpleMode);
  const tools = simpleMode ? SIMPLE_TOOLS : toolsOf(category);

  return (
    <div
      className="mesh-toolstrip"
      role="toolbar"
      aria-label={simpleMode ? "Essential mesh tools" : `${category} tools`}
      data-mesh-toolstrip={simpleMode ? "simple" : category}
    >
      <div className="mesh-toolstrip-group">
        {tools.map((tool) => (
          <ToolButton key={tool} tool={tool} simple={simpleMode} open={openTool === tool} />
        ))}
      </div>

      {simpleMode ? (
        <>
          <span className="mesh-toolstrip-divider" aria-hidden="true" />
          <div className="mesh-toolstrip-group">
            <button
              type="button"
              className="mesh-tool-btn"
              data-action="create-primitive"
              title="Add a parametric box, sphere, cylinder or torus"
              onClick={() => editor.openTool("create")}
            >
              <Icon name="cube" size={18} />
              <span>Add Shape…</span>
            </button>
          </div>
        </>
      ) : null}

      {!simpleMode && category === "repair" ? (
        <>
          <span className="mesh-toolstrip-divider" aria-hidden="true" />
          <QuickRepairButtons />
        </>
      ) : null}

      {!simpleMode && category === "edit" ? (
        <>
          <span className="mesh-toolstrip-divider" aria-hidden="true" />
          <div className="mesh-toolstrip-group">
            <button
              type="button"
              className="mesh-tool-btn"
              data-action="create-primitive"
              onClick={() => editor.openTool("create")}
            >
              <Icon name="cube" size={18} />
              <span>Create Shape…</span>
            </button>
            <button
              type="button"
              className="mesh-tool-btn"
              data-action="text-tool"
              onClick={() => editor.openTool("text")}
            >
              <Icon name="sparkles" size={18} />
              <span>Text…</span>
            </button>
            <button
              type="button"
              className="mesh-tool-btn"
              data-action="image-to-relief"
              onClick={() => editor.openTool("relief")}
            >
              <Icon name="layers" size={18} />
              <span>Image Relief…</span>
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}

function ToolButton({ tool, simple, open }: { tool: PanelToolId; simple: boolean; open: boolean }) {
  const editor = useEditor();
  const entry = toolEntry(tool);
  const words = (simple ? entry.simple : undefined) ?? entry;
  const preload = () => preloadTab(TOOL_CATALOG[tool].tab);
  return (
    <button
      type="button"
      className="mesh-tool-btn"
      data-tool-btn={tool}
      aria-pressed={open}
      title={words.help}
      onPointerEnter={preload}
      onClick={() => {
        preload();
        editor.toggleTool(tool);
      }}
    >
      <Icon name={entry.icon} size={18} />
      <span>{words.label}</span>
    </button>
  );
}
