// Images dropped on the page (#267) open the Image to Relief dialog, with a
// height map's JSON if one is dropped along; every other file loads as before.
import { useCallback } from "react";
import { type Editor, openToolWith } from "../../../editor-core";
import type { ReliefTool } from "../tools/relief-tool";
import { splitReliefFiles } from "./relief-files";

export function useReliefDrop(
  editor: Editor,
  load: (files: Iterable<File>) => void,
): (files: Iterable<File>) => void {
  return useCallback(
    (files: Iterable<File>) => {
      const { relief, rest } = splitReliefFiles(files);
      if (relief !== null) {
        openToolWith<ReliefTool>(editor, "relief", (tool) => tool.take(relief));
      }
      if (rest.length > 0) {
        load(rest);
      }
    },
    [editor, load],
  );
}
