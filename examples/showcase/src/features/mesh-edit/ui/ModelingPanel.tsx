// The Modeling & Resampling panel (#195, #236): the sections of the tools that
// reshape a mesh, or make a new one of several. It shows the one whose tool is
// open, and all of them while none is.
import type { ComponentType } from "react";
import { useCommandRunner, useDocument, useUnlock, useView, useWorkItem } from "../../../editor-core/react";
import { LockedNote } from "../../../shared/ui/LockedNote";
import { BatchBooleanSection } from "./BatchBooleanSection";
import { ConvexHullSection } from "./ConvexHullSection";
import { ExtrudeSection } from "./ExtrudeSection";
import { IsotropicRemeshSection } from "./IsotropicRemeshSection";
import { LatticeSection } from "./LatticeSection";
import type { ModelingSectionProps } from "./modeling-section";
import { ModelingBooleanSection } from "./ModelingBooleanSection";
import { ModelingDrainSection } from "./ModelingDrainSection";
import { ModelingHollowSection } from "./ModelingHollowSection";
import { ModelingOffsetSection } from "./ModelingOffsetSection";
import { ModelingPlaneCutSection } from "./ModelingPlaneCutSection";
import { ModelingSimplifySection } from "./ModelingSimplifySection";
import { ModelingStampSection } from "./ModelingStampSection";

/** In the order they are shown. */
const SECTIONS = {
  boolean: ModelingBooleanSection,
  batchBoolean: BatchBooleanSection,
  planeCut: ModelingPlaneCutSection,
  offset: ModelingOffsetSection,
  extrude: ExtrudeSection,
  convexHull: ConvexHullSection,
  simplify: ModelingSimplifySection,
  remesh: IsotropicRemeshSection,
  hollow: ModelingHollowSection,
  lattice: LatticeSection,
  drain: ModelingDrainSection,
  stamp: ModelingStampSection,
} satisfies Record<string, ComponentType<ModelingSectionProps>>;

export type ModelingToolId = keyof typeof SECTIONS;

const TOOLS = Object.keys(SECTIONS) as ModelingToolId[];

/** What makes a new mesh, or says itself which of its meshes is locked. */
const LEAVES_ACTIVE: ReadonlySet<ModelingToolId | null> = new Set(["boolean", "batchBoolean", "convexHull"]);

export function ModelingPanel({ tool = null }: { tool?: ModelingToolId | null }) {
  const unlock = useUnlock();
  const { busy, activeLabel } = useCommandRunner();
  const hasMeshes = useDocument((s) => s.items.length > 0);
  const units = useView((s) => s.units);
  const activeItem = useWorkItem();
  const showHeading = tool === null;

  return (
    <section className="panel modeling-panel" aria-label="Modeling & Resampling" data-panel="modeling">
      {showHeading ? (
        <header className="panel-head">
          <h2>Modeling &amp; Resampling</h2>
        </header>
      ) : null}

      {hasMeshes ? (
        <>
          <LockedNote item={LEAVES_ACTIVE.has(tool) ? null : activeItem} onUnlock={unlock} />
          {TOOLS.filter((id) => tool === null || tool === id).map((id) => {
            const Section = SECTIONS[id];
            const disabled = busy || activeItem === null;
            return <Section key={id} activeItem={activeItem} units={units} disabled={disabled} showHeading={showHeading} />;
          })}
        </>
      ) : (
        <p className="muted">Load or duplicate a mesh to enable CSG, plane cut, offset, shell, and resampling.</p>
      )}

      {busy ? <p className="muted busy">{activeLabel ?? "Running"}...</p> : null}
    </section>
  );
}
