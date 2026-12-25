// The shape the Create dialog is about to make (#259), in the viewport.
import { useStoreSlice, useTool } from "../../../editor-core/react";
import { ShapePreviewModel } from "../../../viewport/ui/ShapePreviewModel";
import { CreateTool } from "../tools/create-tool";

export function CreatePreviewLayer() {
  return <ShapePreviewModel name="create-preview" preview={useStoreSlice(useTool(CreateTool), (s) => s.preview)} />;
}
