// A repair between two analyses of its mesh: what of the defects is left.
import type { AnalyzeOptions, MeshHandle, Scene } from "fast-mesh-wasm";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { type AnalysisSummary, MAX_LISTED, summarize } from "../../../shared/domain/repair-metrics";
import { formatHealerDelta, healerCountsOf } from "./healer-metrics";

/** What an analysis found, as far as it was to look. */
interface Finding {
  readonly summary: AnalysisSummary;
  /** `null` if it was not to look for them. */
  readonly selfIntersects: boolean | null;
}

export interface BeforeAndAfter<TReport> {
  /** What the repair itself says. */
  readonly report: TReport;
  readonly before: Finding;
  readonly after: Finding;
  /** The counts of each kind of defect, before and after. */
  readonly delta: string;
}

export async function beforeAndAfter<TReport>(
  scene: Scene | WorkerScene,
  mesh: MeshHandle,
  options: Pick<AnalyzeOptions, "weldTolerance" | "selfIntersection">,
  repair: () => Promise<TReport>,
): Promise<BeforeAndAfter<TReport>> {
  const look = async () => {
    const found = await scene.analyze(mesh, { ...options, maxListed: MAX_LISTED });
    // Counted at once: the repair changes the buffers.
    const counts = healerCountsOf(scene, mesh, found);
    return { summary: summarize(found), selfIntersects: found.selfIntersects, counts };
  };
  const before = await look();
  const report = await repair();
  const after = await look();
  return { report, before, after, delta: formatHealerDelta(before.summary, after.summary, before.counts, after.counts) };
}
