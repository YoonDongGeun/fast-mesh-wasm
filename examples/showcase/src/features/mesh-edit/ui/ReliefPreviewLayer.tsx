// The relief the Image to Relief dialog is about to make (#267), coarser than
// it will be, in the viewport.
import { useStoreSlice, useTool } from "../../../editor-core/react";
import { ShapePreviewModel } from "../../../viewport/ui/ShapePreviewModel";
import { ReliefTool } from "../tools/relief-tool";

export function ReliefPreviewLayer() {
  return <ShapePreviewModel name="relief-preview" preview={useStoreSlice(useTool(ReliefTool), (s) => s.preview)} />;
}
