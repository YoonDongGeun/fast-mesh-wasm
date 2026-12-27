// The repairs of the toolbar: each is one click, and leaves the panel closed.
// So what came of it is said over the viewport.
import { useCommandRunner, useEditor, useTool, useWorkItem } from "../../../editor-core/react";
import { Icon, type IconName } from "../../../shared/ui/Icons";
import { RepairTool } from "../tools/repair-tool";

interface QuickRepair {
  readonly action: string;
  readonly command: "quickHeal" | "quickFillHoles" | "quickOrient" | "quickMakeManifold";
  readonly icon: IconName;
  readonly title: string;
  /** What the button says while it runs. */
  readonly running: string;
}

const QUICK_REPAIRS: readonly QuickRepair[] = [
  {
    action: "quick-repair-auto",
    command: "quickHeal",
    icon: "wand",
    title: "One-click Auto Heal (degenerate, orient, manifold & fill holes)",
    running: "Healing…",
  },
  {
    action: "quick-repair-holes",
    command: "quickFillHoles",
    icon: "sparkles",
    title: "Fill all open boundary holes on the selected mesh",
    running: "Filling…",
  },
  {
    action: "quick-repair-orient",
    command: "quickOrient",
    icon: "reset",
    title: "Fix inverted face normals & consistent winding",
    running: "Fixing…",
  },
  {
    action: "quick-repair-manifold",
    command: "quickMakeManifold",
    icon: "check",
    title: "Remove non-manifold edges and vertices",
    running: "Cleaning…",
  },
];

export function QuickRepairButtons() {
  const { view } = useEditor();
  const { commands } = useTool(RepairTool);
  const { busy, activeId } = useCommandRunner();
  const item = useWorkItem();

  const run = async ({ execute, label }: (typeof commands)[QuickRepair["command"]]) => {
    if ((await execute()) !== undefined) {
      view.showToast(`${label} applied (Ctrl+Z to undo)`, "success");
    }
  };

  return (
    <div className="mesh-toolstrip-group" aria-label="One-click repair actions">
      {QUICK_REPAIRS.map(({ action, command: name, icon, title, running }) => {
        const command = commands[name];
        return (
          <button
            key={action}
            type="button"
            className="mesh-tool-btn"
            data-action={action}
            disabled={item === null || busy}
            title={title}
            onClick={() => void run(command)}
          >
            <Icon name={icon} size={18} />
            <span>{activeId === command.id ? running : command.label}</span>
          </button>
        );
      })}
    </div>
  );
}
