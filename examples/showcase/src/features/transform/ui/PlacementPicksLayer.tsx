// The points clicked for a placement so far (#256), each in the colour of what
// it is for (3-2-1's plane, line and origin). It only draws: `PlacementPickTool`
// takes the clicks.
import { useDocument, useStoreSlice, useTool } from "../../../editor-core/react";
import { MeshPin, pickedPointRadius } from "../../../viewport/ui/MeshPin";
import type { PlacementPickTool } from "../tools/placement-pick-tool";
import { PlacementTool } from "../tools/placement-tool";
import { usePlacementPick } from "./PlacementHelpers";

const GROUP_COLORS = [0x38bdf8, 0xf59e0b, 0xe879f9];

export function PlacementPicksLayer() {
  const { picks } = useTool(PlacementTool);
  const pick = usePlacementPick();
  return pick === null ? null : <Spots tool={picks[pick]} />;
}

function Spots({ tool }: { tool: PlacementPickTool }) {
  const { mesh, spots } = useStoreSlice(tool, (s) => s);
  const radius = useDocument((s) => s.items.find((item) => item.mesh === mesh)?.radius ?? 1);
  if (mesh === null) {
    return null;
  }
  return spots.map(({ point }, k) => (
    <MeshPin
      key={k}
      mesh={mesh}
      at={point}
      radius={pickedPointRadius(radius)}
      color={GROUP_COLORS[tool.way.groups[k]]}
    />
  ));
}
