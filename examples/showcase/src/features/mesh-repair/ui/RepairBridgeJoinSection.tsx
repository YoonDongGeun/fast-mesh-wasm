// Bridge loops, partial arc bridge, and multi-mesh Join controls for the
// Repair panel.
import type { Item } from "../../../app/state/app-state";
import type { repairActions } from "../ux/repair-actions";
import type { AnalysisSummary } from "../ux/repair-summary";
import type { HoleTarget, RepairLoopPicks } from "../ux/use-repair-loop-picks";
import { type RepairOptions, wholeAtLeast, wholeNumber } from "../ux/use-repair-options";

export function RepairBridgeJoinSection(props: {
  item: Item;
  items: readonly Item[];
  summary: AnalysisSummary | null;
  holeTargets: readonly HoleTarget[];
  options: RepairOptions;
  picks: RepairLoopPicks;
  actions: ReturnType<typeof repairActions>;
  disabled: boolean;
}) {
  const { item, items, summary: s, holeTargets, options, picks, actions, disabled } = props;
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
          disabled={disabled || picks.bridgeA === "" || picks.bridgeB === "" || picks.bridgeA === picks.bridgeB}
          title={s === null || s.holes.length < 2 ? "Needs two holes" : "Stitch the two loops with a tube"}
          onClick={() => actions.bridgeLoops()}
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
            onChange={(e) => options.setLoopMax(wholeAtLeast(e.currentTarget.value, 0))}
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
            onChange={(e) => options.setArcAStart(wholeAtLeast(e.currentTarget.value, 0))}
          />
          <span>-</span>
          <input
            type="number"
            data-partial-arc="a-end"
            min={0}
            step={1}
            value={options.arcAEnd}
            onChange={(e) => options.setArcAEnd(wholeAtLeast(e.currentTarget.value, 0))}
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
            onChange={(e) => options.setArcBStart(wholeAtLeast(e.currentTarget.value, 0))}
          />
          <span>-</span>
          <input
            type="number"
            data-partial-arc="b-end"
            min={0}
            step={1}
            value={options.arcBEnd}
            onChange={(e) => options.setArcBEnd(wholeAtLeast(e.currentTarget.value, 0))}
          />
        </label>
        <label className="field" title="Cyclic offset along arc B">
          twist
          <input
            type="number"
            data-partial-twist="true"
            step={1}
            value={options.partialTwist}
            onChange={(e) => options.setPartialTwist(wholeNumber(e.currentTarget.value))}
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
            onChange={(e) => options.setPartialSubdiv(wholeAtLeast(e.currentTarget.value, 0))}
          />
        </label>
        <button
          type="button"
          data-repair-op="bridgePartialArcs"
          disabled={disabled || picks.partialA === "" || picks.partialB === ""}
          title="Bridge two partial boundary arcs with undo (#210)"
          onClick={() => void actions.bridgePartialArcs()}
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
          disabled={disabled || picks.joinSource === "" || picks.joinLoopA === "" || picks.joinLoopB === ""}
          title="Copy the source into this mesh, bridge the loops, remove the source"
          onClick={() => actions.join()}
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
