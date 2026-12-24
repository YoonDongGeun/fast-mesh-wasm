// The mesh editor's tools: the category tabs in the top bar, and under it the
// buttons of the category that shows, or of the few tools of simple mode. What
// there is to show is in the tool catalog.
import { useScene, useSelection } from "fast-mesh-wasm/react";
import { preloadTab } from "../../app/ux/feature-chunks";
import { useCommandRunner, useDocument, useEditor, useStoreSlice, useView } from "../../editor-core/react";
import type { WorkbenchTab } from "../../editor-core/state/types";
import {
  isPanelTool,
  type PanelToolId,
  SIMPLE_TOOLS,
  TOOL_CATALOG,
  toolEntry,
  type ToolTab,
  toolsOf,
} from "../../editor-core/tool-catalog";
import { createDialogOf } from "../../features/home/ux/create-dialog-state";
import { reliefDialogOf } from "../../features/mesh-edit/ux/relief-dialog-state";
import { textDialogOf } from "../../features/mesh-edit/ux/text-dialog-state";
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

/** The category to show: the tabs of the whole workspace have no tools of their own. */
const categoryOf = (tab: WorkbenchTab): ToolTab => (tab === "home" || tab === "volume" ? "select" : tab);

export function MeshTopTools({ editor }: EditorContextProps) {
  const current = useView((s) => categoryOf(s.activeTab));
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

  /** A category with one tool opens it. An open tool of another category gives way to the first of this one. */
  const pickCategory = (tab: ToolTab) => {
    preloadTab(tab);
    const tools = toolsOf(tab);
    const { tool } = editor.toolbox.getSnapshot();
    if (tools.length === 1 || (tool !== null && isPanelTool(tool) && !tools.includes(tool))) {
      editor.openTool(tools[0]);
    } else {
      editor.view.setActiveTab(tab);
    }
  };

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
          onClick={() => pickCategory(cat.id)}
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
  const store = useScene();
  const [selection] = useSelection();
  const items = useDocument((s) => s.items);
  const category = useView((s) => categoryOf(s.activeTab));
  const openTool = useStoreSlice(editor.toolbox, (s) => s.tool);
  const simpleMode = useView((s) => s.simpleMode);
  const { busy, activeId } = useCommandRunner();
  const tools = simpleMode ? SIMPLE_TOOLS : toolsOf(category);
  const targetMesh = selection ?? items[0]?.mesh ?? null;
  const cannotRepair = targetMesh === null || busy;

  const runQuickRepair = async (id: string, label: string, op: Parameters<typeof store.repair>[1]) => {
    if (targetMesh === null) return;
    const detail = editor.document.itemOf(targetMesh)?.name;
    const report = await editor.runner.run({ id, label, detail }, async () => store.repair(targetMesh, op));
    if (report !== undefined) {
      editor.view.showToast(`${label} applied (Ctrl+Z to undo)`, "success");
    }
  };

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
              onClick={() => createDialogOf(editor).open()}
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
          <div className="mesh-toolstrip-group" aria-label="One-click repair actions">
            <button
              type="button"
              className="mesh-tool-btn"
              data-action="quick-repair-auto"
              disabled={cannotRepair}
              title="One-click Auto Heal (degenerate, orient, manifold & fill holes)"
              onClick={() =>
                void runQuickRepair("quick-repair-auto", "Auto Heal", [
                  { op: "removeDegenerate" },
                  { op: "orient" },
                  { op: "makeManifold" },
                  { op: "fillHoles", fair: true, maxEdges: 1000 },
                ])
              }
            >
              <Icon name="wand" size={18} />
              <span>{activeId === "quick-repair-auto" ? "Healing…" : "Auto Heal"}</span>
            </button>
            <button
              type="button"
              className="mesh-tool-btn"
              data-action="quick-repair-holes"
              disabled={cannotRepair}
              title="Fill all open boundary holes on the selected mesh"
              onClick={() =>
                void runQuickRepair("quick-repair-holes", "Fill Holes", { op: "fillHoles", fair: true, maxEdges: 1000 })
              }
            >
              <Icon name="sparkles" size={18} />
              <span>{activeId === "quick-repair-holes" ? "Filling…" : "Fill Holes"}</span>
            </button>
            <button
              type="button"
              className="mesh-tool-btn"
              data-action="quick-repair-orient"
              disabled={cannotRepair}
              title="Fix inverted face normals & consistent winding"
              onClick={() => void runQuickRepair("quick-repair-orient", "Fix Normals", { op: "orient" })}
            >
              <Icon name="reset" size={18} />
              <span>{activeId === "quick-repair-orient" ? "Fixing…" : "Fix Normals"}</span>
            </button>
            <button
              type="button"
              className="mesh-tool-btn"
              data-action="quick-repair-manifold"
              disabled={cannotRepair}
              title="Remove non-manifold edges and vertices"
              onClick={() => void runQuickRepair("quick-repair-manifold", "Make Manifold", { op: "makeManifold" })}
            >
              <Icon name="check" size={18} />
              <span>{activeId === "quick-repair-manifold" ? "Cleaning…" : "Make Manifold"}</span>
            </button>
          </div>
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
              onClick={() => createDialogOf(editor).open()}
            >
              <Icon name="cube" size={18} />
              <span>Create Shape…</span>
            </button>
            <button
              type="button"
              className="mesh-tool-btn"
              data-action="text-tool"
              onClick={() => textDialogOf(editor).open()}
            >
              <Icon name="sparkles" size={18} />
              <span>Text…</span>
            </button>
            <button
              type="button"
              className="mesh-tool-btn"
              data-action="image-to-relief"
              onClick={() => reliefDialogOf(editor).open()}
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
