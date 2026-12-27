// The features' tools, for tests that need them in the editor without the page
// that loads their code.
import type { ReactNode } from "react";
import type { Editor, EditorToolClass } from "../../src/editor-core";
import { useEditor, useStoreSlice } from "../../src/editor-core/react";
import type { ToolId } from "../../src/editor-core/tool-catalog";
import { tools as buildPlate } from "../../src/features/build-plate/tools";
import { tools as collision } from "../../src/features/collision/tools";
import { tools as home } from "../../src/features/home/tools";
import { tools as inspect } from "../../src/features/inspect/tools";
import { tools as meshEdit } from "../../src/features/mesh-edit/tools";
import { tools as repair } from "../../src/features/mesh-repair/tools";
import { tools as points } from "../../src/features/points/tools";
import { tools as polylines } from "../../src/features/polylines/tools";
import { tools as sculpt } from "../../src/features/sculpt/tools";
import { tools as select } from "../../src/features/select/tools";
import { tools as transform } from "../../src/features/transform/tools";

export const ALL_TOOLS: readonly EditorToolClass[] = [
  ...buildPlate,
  ...collision,
  ...home,
  ...inspect,
  ...meshEdit,
  ...points,
  ...polylines,
  ...repair,
  ...sculpt,
  ...select,
  ...transform,
];

export function addTools(editor: Editor, ...types: readonly EditorToolClass[]): void {
  for (const Tool of types) {
    editor.toolbox.add(new Tool(editor));
  }
}

/** Shows a panel or a dialog as the page does: while its tool is open. */
export function WhileOpen(props: { tool: ToolId; children?: ReactNode }): ReactNode {
  const { toolbox } = useEditor();
  return useStoreSlice(toolbox, (s) => s.tool === props.tool) ? props.children : null;
}
