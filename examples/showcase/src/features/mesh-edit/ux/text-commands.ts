// The command palette's Text entries (#260): one that opens the Text dialog, and
// two that go on to a click on a surface, to emboss or engrave the same text there.
import { type CommandPaletteItem, type Editor, openToolWith } from "../../../editor-core";
import type { StampTool, TextStampMode } from "../tools/stamp-tool";

export function textCommands(editor: Editor): CommandPaletteItem[] {
  const words = "text letters lettering label font word type 3d";
  const stamp = (mode: TextStampMode) => openToolWith<StampTool>(editor, "stamp", (tool) => tool.placeText(mode));
  return [
    {
      id: "action:create-text",
      title: "Create Text…",
      category: "Action",
      keywords: `${words} create add new mesh solid extrude`,
      run: () => editor.openTool("text"),
    },
    {
      id: "tool:text-emboss",
      title: "Text: Emboss on Surface",
      category: "Tool",
      keywords: `${words} emboss raise relief stamp place mesh surface`,
      run: () => stamp("embedUnion"),
    },
    {
      id: "tool:text-engrave",
      title: "Text: Engrave on Surface",
      category: "Tool",
      keywords: `${words} engrave cut carve deboss stamp place mesh surface`,
      run: () => stamp("engraveSubtract"),
    },
  ];
}
