// The command palette's Text entries (#260): one that opens the Text
// dialog, and two that arm Place Mesh with the current text to emboss or
// engrave it on a clicked surface.
import type { CommandPaletteItem, Editor } from "../../../editor-core";
import { textDialogOf } from "./text-dialog-state";
import { armTextStamp } from "./text-stamp-arm";

type TextCommandsTarget = Pick<Editor, "toolState" | "workspace">;

export function textCommands(target: TextCommandsTarget): CommandPaletteItem[] {
  const words = "text letters lettering label font word type 3d";
  const textNow = () => target.toolState.getSnapshot().wave6.printPrep.placeParams.text;
  return [
    {
      id: "action:create-text",
      title: "Create Text…",
      category: "Action",
      keywords: `${words} create add new mesh solid extrude`,
      run: () => textDialogOf(target).open(),
    },
    {
      id: "tool:text-emboss",
      title: "Text: Emboss on Surface",
      category: "Tool",
      keywords: `${words} emboss raise relief stamp place mesh surface`,
      run: () => armTextStamp(target, textNow(), "embedUnion"),
    },
    {
      id: "tool:text-engrave",
      title: "Text: Engrave on Surface",
      category: "Tool",
      keywords: `${words} engrave cut carve deboss stamp place mesh surface`,
      run: () => armTextStamp(target, textNow(), "engraveSubtract"),
    },
  ];
}
