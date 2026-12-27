// The align panel: ICP, coarse + ICP and landmark pairs move one mesh onto another,
// and below them is the symmetry plane of one.
import { useDocument, useTool, useToolPanel, useUnlock } from "../../../editor-core/react";
import { LockedNote } from "../../../shared/ui/LockedNote";
import { AlignTool } from "../tools/align-tool";
import { IcpAlignSection } from "./IcpAlignSection";
import { LandmarkAlignSection } from "./LandmarkAlignSection";
import { MultistageAlignSection } from "./MultistageAlignSection";
import { SymmetryPlaneSection } from "./SymmetryPlaneSection";

export function AlignPanel() {
  const tool = useTool(AlignTool);
  useToolPanel(tool);
  const unlock = useUnlock();
  const isEmpty = useDocument((s) => s.items.length === 0);

  return (
    <section className="panel align-panel" aria-label="Registration" data-panel="align">
      <header className="panel-head">
        <h2>Align</h2>
      </header>

      {tool.pair === null ? (
        <p className="muted">Load at least two meshes to run rigid ICP registration.</p>
      ) : (
        <>
          <LockedNote item={tool.pair.item} onUnlock={unlock} />
          <IcpAlignSection />
          <MultistageAlignSection />
          <LandmarkAlignSection />
        </>
      )}

      {isEmpty ? null : <SymmetryPlaneSection />}
    </section>
  );
}
