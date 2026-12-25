// The text the Text dialog is about to make (#260), in the viewport.
import { useStoreSlice, useTool } from "../../../editor-core/react";
import { ShapePreviewModel } from "../../../viewport/ui/ShapePreviewModel";
import { TextTool } from "../tools/text-tool";

export function TextPreviewLayer() {
  return <ShapePreviewModel name="text-preview" preview={useStoreSlice(useTool(TextTool), (s) => s.preview)} />;
}
