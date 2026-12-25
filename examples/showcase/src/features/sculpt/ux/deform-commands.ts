// The command palette's deformation entries (#193): each opens the tool on its method.
import type { CommandPaletteItem, Editor } from "../../../editor-core";
import { openToolWith } from "../../../editor-core/showcase-tool";
import type { DeformTool } from "../tools/deform-tool";
import type { DeformMethod } from "./deform-settings";

export function deformCommands(editor: Editor): CommandPaletteItem[] {
  const entry = (method: DeformMethod, title: string, keywords: string): CommandPaletteItem => ({
    id: `tool:deform-${method}`,
    title: `Deform: ${title}`,
    category: "Tool",
    keywords: `deform ${keywords}`,
    run: () => openToolWith<DeformTool>(editor, "deform", (tool) => tool.setMethod(method)),
  });
  return [
    entry("ffd", "FFD Lattice", "ffd freeform lattice cage control points"),
    entry("arap", "ARAP Surface", "arap rigid anchor handle protect"),
    entry("kelvinlet", "Kelvinlets", "kelvinlet grab pinch twist scale elastic"),
    entry("xpbd", "XPBD Elastic / Cloth", "xpbd cloth elastic self collision gravity"),
  ];
}
