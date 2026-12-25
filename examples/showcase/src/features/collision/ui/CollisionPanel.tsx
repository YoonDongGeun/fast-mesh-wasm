// The collision panel: the contact heatmap of meshes coloured by their
// signed distance to each other (`contactHeatmap`). The heatmap controls are
// shared by two modes: a pair, each mesh coloured against the other, with
// readouts of the deepest penetration, the gap, whether they intersect and
// the triangles in contact; and a contact group (`store.setContactGroup`),
// several meshes each coloured by its nearest partner, with readouts per pair.
import type { MeshHandle, Scene } from "fast-mesh-wasm";
import { useMeshDisplay } from "fast-mesh-wasm/react";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { useRef } from "react";
import type { Readouts } from "../../../editor-core/state/readouts";
import type { CollisionPair, Item } from "../../../editor-core/document/types";
import {
  useCommandRunner,
  useDocument,
  useEditor,
  useRegisterCommands,
  useStoreSlice,
  useUnlock,
} from "../../../editor-core/react";
import { LockedNote } from "../../../shared/ui/LockedNote";
import { formatLength, formatLengthValue, fromDisplayLength, type LengthUnit, rangeToDisplay, toDisplayLength } from "../../../shared/ux/units";
import {
  type CollisionControllerState,
  useCollisionControllerState,
  useOptionalCollisionController,
} from "../ux/collision-controller";
import { formatDistance } from "../ux/collision-math";
import { collisionRulesOf, NUDGE } from "../ux/collision-rules";
import {
  CUT_BACKEND_OPTIONS,
  CUT_TRIGGER_OPTIONS,
  DISTANCE_BACKEND_OPTIONS,
  MEMORY_OPTIONS,
  MODE_OPTIONS,
  ROLE_OPTIONS,
  SOFT_SOLVER_OPTIONS,
} from "../ux/rule-options";
import type { PairContactState } from "../ux/use-pair-contact";
import { GroupMode } from "./GroupMode";

export function CollisionPanel(props: { scene: Scene | WorkerScene }) {
  const controller = useOptionalCollisionController();
  if (controller !== null) {
    return <CollisionPanelView scene={props.scene} controller={controller} />;
  }
  return <StandaloneCollisionPanel scene={props.scene} />;
}

function StandaloneCollisionPanel(props: { scene: Scene | WorkerScene }) {
  const controller = useCollisionControllerState(props.scene);
  return <CollisionPanelView scene={props.scene} controller={controller} />;
}

function CollisionPanelView(props: {
  scene: Scene | WorkerScene;
  controller: CollisionControllerState;
}) {
  const { scene, controller } = props;
  const { document, view } = useEditor();
  const { items, pair, mode, group, units, heatmap, pairContact, groupContact } = controller;
  const { scale, step, depth, gap, tolerance, toleranceMax: tolMax, fast, softness, heat, set } = heatmap;

  return (
    <section className="panel" aria-label="Collision" data-tour="collision">
      <h2>Collision</h2>
      <div className="modes" role="group" aria-label="Collision mode">
        <button
          type="button"
          data-mode="pair"
          aria-pressed={mode === "pair"}
          onClick={() => document.setCollisionMode("pair")}
        >
          Pair
        </button>
        <button
          type="button"
          data-mode="group"
          aria-pressed={mode === "group"}
          onClick={() => document.setCollisionMode("group")}
        >
          Group
        </button>
      </div>
      <p className="muted small">
        {mode === "pair"
          ? "Each mesh coloured by its distance to the other"
          : "Each mesh coloured by its distance to the nearest of its partners"}
        : penetration in reds, contact white, the gap green to blue.
      </p>
      <Slider
        label={`Penetration depth (${units})`}
        unit={units}
        name="depth"
        min={step}
        max={scale}
        step={step}
        value={depth}
        onChange={(v) => set({ depth: v })}
        title="The penetration shown darkest; deeper clamps to it"
      />
      <Slider
        label={`Colour from (${units})`}
        unit={units}
        name="gap"
        min={0}
        max={scale}
        step={step}
        value={gap}
        onChange={(v) => set({ gap: v })}
        title="The gap shown blue; farther shows the mesh colour. 0 colours penetration only"
      />
      <Slider
        label={`Contact tolerance (${units})`}
        unit={units}
        name="tolerance"
        min={0}
        max={tolMax}
        step={step}
        value={tolerance}
        onChange={(v) => set({ tolerance: v })}
        title="Within ± this distance counts as contact (white), and for the contact count"
      />
      <Slider
        label={`Boundary softness (${units})`}
        unit={units}
        name="softness"
        min={0}
        max={scale / 10}
        step={step}
        value={Math.min(softness, scale / 10)}
        onChange={(v) => view.setEdgeSoftness(v)}
        title="The width of the blend where colours meet: the coloured area's edge and the contact band's. 0 is a hard edge"
      />
      <Legend depth={depth} gap={gap} tolerance={tolerance} unit={units} />
      <label
        className="check"
        title="Bound the fields at twice max(depth, colour from): much faster on large meshes, but deeper penetration shows the mesh colour"
      >
        <input
          type="checkbox"
          data-control="fast"
          checked={fast}
          onChange={(e) => view.setHeatmapFast(e.currentTarget.checked)}
        />
        Fast mode (large meshes)
      </label>
      {mode === "pair" ? (
        <PairMode items={items} pair={pair} pairContact={pairContact} bound={heat.maxDistance} unit={units} />
      ) : (
        <GroupMode scene={scene} items={items} group={group} heat={heat} groupContact={groupContact} />
      )}
      <InterObjectRulesSection items={items} pair={pair} unit={units} />
    </section>
  );
}

function RuleSelect<T extends string>(props: {
  label: string;
  control: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (value: T) => void;
}) {
  const dataAttr = { [`data-collision-${props.control}`]: "" } as Record<string, string>;
  return (
    <label className="field">
      <span>{props.label}</span>
      <select {...dataAttr} value={props.value} onChange={(e) => props.onChange(e.currentTarget.value as T)}>
        {props.options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function RuleRange(props: {
  label: string;
  control: string;
  min: number;
  max: number;
  step: number;
  value: number;
  displayValue: string;
  onChange: (value: number) => void;
}) {
  const dataAttr = { [`data-collision-${props.control}`]: "" } as Record<string, string>;
  return (
    <label className="slider">
      <span className="slider-head">
        <span>{props.label}</span>
        <output>{props.displayValue}</output>
      </span>
      <input
        type="range"
        {...dataAttr}
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        onChange={(e) => props.onChange(Number(e.currentTarget.value))}
      />
    </label>
  );
}

/** How meshes answer when one is moved into another: for all, for the picked pair, and a step to try it. */
function InterObjectRulesSection(props: { items: readonly Item[]; pair: CollisionPair; unit: LengthUnit }) {
  const { items, pair, unit } = props;
  const editor = useEditor();
  const unlock = useUnlock();
  const { document } = editor;
  const { busy, activeLabel } = useCommandRunner();
  const rule = useDocument((s) => s.collisionRule);
  const rules = collisionRulesOf(editor);
  const { nudged, groups, pairs } = useStoreSlice(rules, (s) => s);
  const modes = [rule.mode, ...Object.values(groups), ...Object.values(pairs)];
  const spares = items.some((i) => i.locked) && modes.some((mode) => mode === "cut" || mode === "softDeform");
  const a = items.find((i) => i.mesh === pair.a);
  const b = items.find((i) => i.mesh === pair.b);
  const picked = a !== undefined && b !== undefined && a !== b ? ([a, b] as const) : null;
  const pairMode = picked === null ? undefined : rules.pairMode(...picked);
  const margin = rangeToDisplay({ min: 0, max: 10, step: 0.05, value: rule.contactMargin }, unit);
  const ref = useRef<HTMLDivElement>(null);
  useRegisterCommands({ "collision:rules": () => ref.current?.scrollIntoView({ block: "start" }) });

  return (
    <div ref={ref} className="ops" data-collision-rules>
      <div className="panel-head">
        <h3>Inter-Object Response Rules</h3>
      </div>

      <RuleSelect
        label="Default Response"
        control="default-mode"
        value={rule.mode}
        options={MODE_OPTIONS}
        onChange={(mode) => document.setCollisionRule({ mode })}
      />
      {spares ? (
        <p className="muted small" data-collision-locked>
          Locked meshes stay whole: they are neither cut nor pressed.
        </p>
      ) : null}

      {picked !== null ? (
        <div className="ops">
          <RuleSelect
            label="Pair A↔B Rule"
            control="pair-mode"
            value={pairMode ?? "default"}
            options={[{ value: "default", label: `Use Default (${rule.mode})` }, ...MODE_OPTIONS]}
            onChange={(mode) => rules.setPairMode(...picked, mode === "default" ? null : mode)}
          />
          <button
            type="button"
            data-collision-pair-clear
            disabled={pairMode === undefined}
            onClick={() => rules.setPairMode(...picked, null)}
          >
            Clear Override
          </button>
        </div>
      ) : (
        <p className="muted small">Pick A and B above to configure a pair override rule.</p>
      )}

      <details className="inspect-accordion">
        <summary>Advanced</summary>
        <RuleSelect
          label="Role"
          control="role"
          value={rule.role}
          options={ROLE_OPTIONS}
          onChange={(role) => document.setCollisionRule({ role })}
        />
        <RuleSelect
          label="Distance Backend"
          control="distance-backend"
          value={rule.distanceBackend}
          options={DISTANCE_BACKEND_OPTIONS}
          onChange={(distanceBackend) => document.setCollisionRule({ distanceBackend })}
        />
        <RuleSelect
          label="Cut Method"
          control="cut-backend"
          value={rule.cutMethod}
          options={CUT_BACKEND_OPTIONS}
          onChange={(cutMethod) => document.setCollisionRule({ cutMethod })}
        />
        <RuleSelect
          label="Cut Trigger"
          control="cut-trigger"
          value={rule.cutTrigger}
          options={CUT_TRIGGER_OPTIONS}
          onChange={(cutTrigger) => document.setCollisionRule({ cutTrigger })}
        />
        <RuleSelect
          label="Soft Solver"
          control="soft-solver"
          value={rule.softSolver}
          options={SOFT_SOLVER_OPTIONS}
          onChange={(softSolver) => document.setCollisionRule({ softSolver })}
        />
        <RuleSelect
          label="Material Memory"
          control="memory"
          value={rule.materialMemory}
          options={MEMORY_OPTIONS}
          onChange={(materialMemory) => document.setCollisionRule({ materialMemory })}
        />

        <RuleRange
          label="Compliance"
          control="compliance"
          min={0}
          max={1}
          step={0.01}
          value={rule.compliance}
          displayValue={formatDistance(rule.compliance)}
          onChange={(compliance) => document.setCollisionRule({ compliance })}
        />
        <RuleRange
          label="Soft Stiffness"
          control="stiffness"
          min={0}
          max={2}
          step={0.05}
          value={rule.stiffness}
          displayValue={formatDistance(rule.stiffness)}
          onChange={(stiffness) => document.setCollisionRule({ stiffness })}
        />
        <RuleRange
          label="Elastic Recovery"
          control="recovery"
          min={0}
          max={1}
          step={0.05}
          value={rule.recoveryRate}
          displayValue={formatDistance(rule.recoveryRate)}
          onChange={(recoveryRate) => document.setCollisionRule({ recoveryRate })}
        />
        <RuleRange
          label="Contact Margin"
          control="margin"
          min={margin.min}
          max={margin.max}
          step={margin.step}
          value={toDisplayLength(rule.contactMargin, unit)}
          displayValue={formatLength(rule.contactMargin, unit)}
          onChange={(shown) => document.setCollisionRule({ contactMargin: fromDisplayLength(shown, unit) })}
        />

        <label className="check">
          <input
            type="checkbox"
            data-collision-rigid-slide
            checked={rule.rigidSlide}
            onChange={(e) => document.setCollisionRule({ rigidSlide: e.currentTarget.checked })}
          />
          Rigid slide along contact
        </label>

        <label className="check">
          <input
            type="checkbox"
            data-collision-self-guard
            checked={rule.selfCollisionGuard}
            onChange={(e) => document.setCollisionRule({ selfCollisionGuard: e.currentTarget.checked })}
          />
          Prevent self-intersection
        </label>
      </details>

      {picked !== null ? (
        <div className="ops">
          <LockedNote item={picked[1]} onUnlock={unlock} />
          <button
            type="button"
            data-collision-nudge
            disabled={busy || picked[1].locked}
            onClick={() => void rules.nudge(...picked)}
          >
            {activeLabel === NUDGE ? "Nudging..." : NUDGE}
          </button>
        </div>
      ) : null}
      {nudged === null ? null : nudged.failed ? (
        <p className="warn small">{nudged.text}</p>
      ) : (
        <p className="report small" data-collision-report>
          {nudged.text}
        </p>
      )}
    </div>
  );
}

/** Two picked meshes, each coloured against the other, and their readouts. */
function PairMode(props: {
  items: readonly Item[];
  pair: CollisionPair;
  pairContact: PairContactState;
  bound: number;
  unit: LengthUnit;
}) {
  const { items, pair, pairContact, bound, unit } = props;
  const { a, b } = pair;
  const { active, readouts, warnings } = pairContact;

  return (
    <div className="pair">
      <Picker label="A" side="a" items={items} value={a} />
      <Picker label="B" side="b" items={items} value={b} />
      {active === null ? (
        <p className="muted small">
          {a !== null && a === b ? "Pick two different meshes." : "Pick two meshes to colour."}
        </p>
      ) : (
        <>
          <PairStatus a={active[0]} b={active[1]} />
          <ReadoutList readouts={readouts} bound={bound} unit={unit} />
          {warnings.map((w) => (
            <p key={w} className="warn small" data-warning>
              {w}
            </p>
          ))}
        </>
      )}
    </div>
  );
}

function Picker(props: {
  label: string;
  side: keyof CollisionPair;
  items: readonly Item[];
  value: MeshHandle | null;
}) {
  const { document } = useEditor();
  const { label, side, items, value } = props;
  const id = items.find((i) => i.mesh === value)?.id;
  return (
    <label className="picker">
      <span>{label}</span>
      <select
        data-pick={side}
        value={id === undefined ? "" : String(id)}
        onChange={(e) => {
          const v = e.currentTarget.value;
          document.pick(side, items.find((i) => String(i.id) === v)?.mesh ?? null);
        }}
      >
        <option value="">—</option>
        {items.map((i) => (
          <option key={i.id} value={String(i.id)}>
            {i.name}
          </option>
        ))}
      </select>
    </label>
  );
}

/** "Colouring…" while either mesh's colouring is being computed. */
function PairStatus(props: { a: MeshHandle; b: MeshHandle }) {
  const [sa] = useMeshDisplay(props.a);
  const [sb] = useMeshDisplay(props.b);
  if (sa.status === "computing" || sb.status === "computing") {
    return (
      <p className="busy small" data-collision="computing">
        Colouring… <span className="progress" aria-hidden="true" />
      </p>
    );
  }
  return null;
}

function ReadoutList(props: { readouts: Readouts | null; bound: number; unit: LengthUnit }) {
  const { readouts: r, bound, unit } = props;
  const dash = "—";
  const pen = r?.penetration ?? null;
  // A bounded field (fast mode) measures within its bound only; a readout
  // keeps the bound it was measured with.
  const within = r === null ? bound : r.bound;
  return (
    <>
      <dl className="readouts" data-readouts={r === null ? "none" : "ready"}>
        <dt>Max penetration</dt>
        <dd>
          {pen === null
            ? dash
            : pen.atLeast
              ? `≥ ${formatLength(Math.max(pen.depth, within), unit)}`
              : formatLength(pen.depth, unit)}
          {pen !== null && Number.isFinite(within) ? (
            <span className="muted"> (measured within {formatLength(within, unit)})</span>
          ) : null}
        </dd>
        <dt>Min gap</dt>
        <dd>{r === null || r.gap === null ? dash : formatLength(r.gap, unit)}</dd>
        <dt>Intersecting</dt>
        <dd>{r === null ? dash : r.intersects ? "yes" : "no"}</dd>
        <dt title="Triangles of each mesh within the contact tolerance of the other">In contact</dt>
        <dd>
          {r === null ? dash : `${r.contacts.a.toLocaleString("en")} · ${r.contacts.b.toLocaleString("en")} triangles`}
        </dd>
      </dl>
      {Number.isFinite(bound) ? (
        <p className="muted small">
          Fast mode: distances are measured within {formatLength(bound, unit)}; deeper penetration shows the mesh colour.
        </p>
      ) : null}
    </>
  );
}

/** The heatmap's colours from −depth to the gap, as `contactHeatmap` maps them by default. */
function Legend(props: { depth: number; gap: number; tolerance: number; unit: LengthUnit }) {
  const { depth, gap, tolerance, unit } = props;
  const top = gap > 0 ? gap : tolerance;
  const at = (v: number) => `${(((v + depth) / (depth + top)) * 100).toFixed(2)}%`;
  const stops =
    gap > 0
      ? `#7f0000 0%, #ff6b6b ${at(-tolerance)}, #ffffff ${at(-tolerance)}, #ffffff ${at(tolerance)}, #4caf50 ${at(tolerance)}, #1e3a8a 100%`
      : `#7f0000 0%, #ff6b6b ${at(-tolerance)}, #ffffff ${at(-tolerance)}, #ffffff 100%`;
  return (
    <div className="legend" aria-hidden="true">
      <div className="legend-bar" style={{ background: `linear-gradient(to right, ${stops})` }} />
      <div className="legend-labels">
        <span>−{formatLength(depth, unit)}</span>
        {gap > 0 ? (
          <span className="legend-zero" style={{ left: at(0) }}>
            0
          </span>
        ) : null}
        <span>{gap > 0 ? formatLength(gap, unit) : `${formatLength(tolerance, unit)}, then the mesh colour`}</span>
      </div>
    </div>
  );
}

/** A length slider: holds mm, and its input runs in the display unit, converting both ways. */
function Slider(props: {
  label: string;
  unit: LengthUnit;
  name: string;
  min: number;
  max: number;
  step: number;
  value: number;
  title: string;
  onChange: (v: number) => void;
}) {
  const { label, unit, name, min, max, step, value, title, onChange } = props;
  const shown = rangeToDisplay({ min, max, step, value }, unit);
  return (
    <label className="slider" title={title}>
      <span className="slider-head">
        <span>{label}</span>
        <output>{formatLengthValue(value, unit)}</output>
      </span>
      <input
        type="range"
        data-control={name}
        min={shown.min}
        max={shown.max}
        step={shown.step}
        value={shown.value}
        disabled={max <= min}
        onChange={(e) => onChange(fromDisplayLength(Number(e.currentTarget.value), unit))}
      />
    </label>
  );
}
