// Two holes of the mesh stitched together, all around or along a part of each,
// and another mesh joined to it by a hole of each.
import { useTool, useToolPanel } from "../../../editor-core/react";
import type { Item } from "../../../editor-core/document/types";
import type { AnalysisSummary } from "../../../shared/domain/repair-metrics";
import { RepairTool } from "../tools/repair-tool";
import { wholeAtLeast, wholeNumber } from "../ux/repair-options";
import type { HoleTarget } from "../ux/repair-summary";
import type { RepairLoopPicks } from "../ux/use-repair-loop-picks";

/** What is picked of a list by its index, which is empty before. */
const picked = <T,>(list: readonly T[] | undefined, index: string): T | null =>
  index === "" ? null : (list?.[Number(index)] ?? null);

export function RepairBridgeJoinSection(props: {
  item: Item;
  items: readonly Item[];
  summary: AnalysisSummary | null;
  holeTargets: readonly HoleTarget[];
  picks: RepairLoopPicks;
  /** Bridge arc is done, or did nothing. */
  onDone: () => void;
}) {
  const { item, items, summary: s, holeTargets, picks, onDone } = props;
  const tool = useTool(RepairTool);
  const options = useToolPanel(tool);
  const { bridgeLoops, bridgeArcs, join } = tool.commands;

  const loopA = picked(s?.holes, picks.bridgeA);
  const loopB = picked(s?.holes, picks.bridgeB);
  const canBridge = loopA !== null && loopB !== null && loopA !== loopB && bridgeLoops.canExecute(loopA.id, loopB.id);

  const edgeA = picked(holeTargets, picks.partialA);
  const edgeB = picked(holeTargets, picks.partialB);
  const canBridgeArcs = edgeA !== null && edgeB !== null && bridgeArcs.canExecute(edgeA, edgeB);

  const source = items.find((i) => i.id === picks.joinSource);
  const into = picked(s?.holes, picks.joinLoopA);
  const from = picked(picks.sourceSummary?.holes, picks.joinLoopB);
  const joined = source && into && from ? ([source.mesh, into.id, from.id] as const) : null;
  const canJoin = joined !== null && join.canExecute(...joined);

  return (
    <div className="ops">
      <div className="op">
        <span className="op-label">Bridge</span>
        <label className="field" title="First loop (holes of this mesh, largest first)">
          loop A
          <select
            data-bridge-loop="a"
            value={picks.bridgeA}
            onChange={(e) => picks.setBridgeA(e.currentTarget.value)}
          >
            <option value="">—</option>
            {(s?.holes ?? []).map((h, n) => (
              <option key={n} value={n}>
                #{n + 1} · {h.edges} edges
              </option>
            ))}
          </select>
        </label>
        <label className="field" title="Second loop">
          loop B
          <select
            data-bridge-loop="b"
            value={picks.bridgeB}
            onChange={(e) => picks.setBridgeB(e.currentTarget.value)}
          >
            <option value="">—</option>
            {(s?.holes ?? []).map((h, n) => (
              <option key={n} value={n}>
                #{n + 1} · {h.edges} edges
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          data-repair-op="bridgeLoops"
          disabled={!canBridge}
          title={s === null || s.holes.length < 2 ? "Needs two holes" : "Stitch the two loops with a tube"}
          onClick={() => void bridgeLoops.execute(loopA!.id, loopB!.id)}
        >
          Bridge
        </button>
        <label className="field" title="Maximum vertices per loop">
          max
          <input
            type="number"
            min={0}
            step={1}
            value={options.loopMax}
            onChange={(e) => tool.set({ loopMax: wholeAtLeast(e.currentTarget.value, 0) })}
          />
        </label>
      </div>
      <div className="op" data-partial-bridge="true">
        <span className="op-label">Arc bridge</span>
        <label className="field" title="First boundary loop">
          loop A
          <select
            data-partial-bridge-loop="a"
            value={picks.partialA}
            onChange={(e) => picks.setPartialA(e.currentTarget.value)}
          >
            <option value="">—</option>
            {holeTargets.map((h) => (
              <option key={h.displayIndex} value={h.displayIndex}>
                #{h.displayIndex + 1} · {h.edges} edges
              </option>
            ))}
          </select>
        </label>
        <label className="field" title="Start..end vertex indices along loop A">
          arc A
          <input
            type="number"
            data-partial-arc="a-start"
            min={0}
            step={1}
            value={options.arcAStart}
            onChange={(e) => tool.set({ arcAStart: wholeAtLeast(e.currentTarget.value, 0) })}
          />
          <span>-</span>
          <input
            type="number"
            data-partial-arc="a-end"
            min={0}
            step={1}
            value={options.arcAEnd}
            onChange={(e) => tool.set({ arcAEnd: wholeAtLeast(e.currentTarget.value, 0) })}
          />
        </label>
        <label className="field" title="Second boundary loop (may match loop A to split a hole)">
          loop B
          <select
            data-partial-bridge-loop="b"
            value={picks.partialB}
            onChange={(e) => picks.setPartialB(e.currentTarget.value)}
          >
            <option value="">—</option>
            {holeTargets.map((h) => (
              <option key={h.displayIndex} value={h.displayIndex}>
                #{h.displayIndex + 1} · {h.edges} edges
              </option>
            ))}
          </select>
        </label>
        <label className="field" title="Start..end vertex indices along loop B">
          arc B
          <input
            type="number"
            data-partial-arc="b-start"
            min={0}
            step={1}
            value={options.arcBStart}
            onChange={(e) => tool.set({ arcBStart: wholeAtLeast(e.currentTarget.value, 0) })}
          />
          <span>-</span>
          <input
            type="number"
            data-partial-arc="b-end"
            min={0}
            step={1}
            value={options.arcBEnd}
            onChange={(e) => tool.set({ arcBEnd: wholeAtLeast(e.currentTarget.value, 0) })}
          />
        </label>
        <label className="field" title="Cyclic offset along arc B">
          twist
          <input
            type="number"
            data-partial-twist="true"
            step={1}
            value={options.partialTwist}
            onChange={(e) => tool.set({ partialTwist: wholeNumber(e.currentTarget.value) })}
          />
        </label>
        <label className="field" title="Interior bridge subdivisions">
          subdiv
          <input
            type="number"
            data-partial-subdiv="true"
            min={0}
            step={1}
            value={options.partialSubdiv}
            onChange={(e) => tool.set({ partialSubdiv: wholeAtLeast(e.currentTarget.value, 0) })}
          />
        </label>
        <button
          type="button"
          data-repair-op="bridgePartialArcs"
          disabled={!canBridgeArcs}
          title="Bridge two partial boundary arcs with undo (#210)"
          onClick={() => void bridgeArcs.execute(edgeA!, edgeB!).then(onDone)}
        >
          Bridge arc
        </button>
      </div>
      <div className="op">
        <span className="op-label">Join</span>
        <label className="field" title="The mesh copied into this one (and removed)">
          source
          <select
            data-join-source="true"
            value={picks.joinSource}
            onChange={(e) => picks.setJoinSource(e.currentTarget.value === "" ? "" : Number(e.currentTarget.value))}
          >
            <option value="">—</option>
            {items
              .filter((i) => i.mesh !== item.mesh)
              .map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name}
                </option>
              ))}
          </select>
        </label>
        <label className="field" title="This mesh's loop">
          loop A
          <select
            data-join-loop="a"
            value={picks.joinLoopA}
            onChange={(e) => picks.setJoinLoopA(e.currentTarget.value)}
          >
            <option value="">—</option>
            {(s?.holes ?? []).map((h, n) => (
              <option key={n} value={n}>
                #{n + 1} · {h.edges} edges
              </option>
            ))}
          </select>
        </label>
        <label className="field" title="The source's loop">
          loop B
          <select
            data-join-loop="b"
            value={picks.joinLoopB}
            onChange={(e) => picks.setJoinLoopB(e.currentTarget.value)}
          >
            <option value="">—</option>
            {(picks.sourceSummary?.holes ?? []).map((h, n) => (
              <option key={n} value={n}>
                #{n + 1} · {h.edges} edges
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          data-action="join"
          disabled={!canJoin}
          title="Copy the source into this mesh, bridge the loops, remove the source"
          onClick={() => void join.execute(...joined!)}
        >
          Join
        </button>
      </div>
      {picks.queue.some((q) => q !== null) ? (
        <p className="muted small" data-join-queue>
          Shift-selected join into {item.name}, in order:{" "}
          {picks.queue
            .filter((q) => q !== null)
            .map((q) => q.name)
            .join(", then ")}
          .
        </p>
      ) : null}
      <p className="muted small">Bridge stitches two holes of this mesh; Join merges another mesh into it (the source is removed).</p>
    </div>
  );
}
