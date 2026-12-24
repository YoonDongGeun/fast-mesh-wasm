// The features' tools, for tests that need them in the editor without the page
// that loads their code.
import type { Editor, ShowcaseToolClass } from "../../src/editor-core";
import { tools as meshEdit } from "../../src/features/mesh-edit/tools";

export const ALL_TOOLS: readonly ShowcaseToolClass[] = [...meshEdit];

export function addTools(editor: Editor, ...types: readonly ShowcaseToolClass[]): void {
  for (const Tool of types) {
    editor.toolbox.add(new Tool(editor));
  }
}
