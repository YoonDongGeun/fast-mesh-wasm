// The Face Selection panel (#233): the ways of picking faces, how they join
// those already selected, and what can be done with these. Selecting by a
// criterion (#258) is a part of it.
import { useMemo, useRef } from "react";
import {
  useCommandRunner,
  useDocument,
  useEditor,
  useRegisterCommands,
  useStoreSlice,
  useSubTool,
  useTool,
  useToolPanel,
  useUnlock,
} from "../../../editor-core/react";
import type { EditorCommand } from "../../../editor-core";
import type { SubToolOf } from "../../../editor-core/tool-catalog";
import { trianglesOf } from "../../../engine/ops/live-triangles";
import { Icon, type IconName } from "../../../shared/ui/Icons";
import { unfold } from "../../../shared/ux/unfold";
import { LockedNote } from "../../../shared/ui/LockedNote";
import { ReportLine } from "../../../shared/ui/ReportLine";
import { FaceSelectTool } from "../tools/face-select-tool";
import { useSceneRevision } from "../ux/use-scene-revision";
import { useSelectedFaces, useSelectItem } from "../ux/use-selected-faces";
import { SelectCriteriaSection } from "./SelectCriteriaSection";

const WAYS: readonly { id: SubToolOf<"faceSelect">; label: string; icon: IconName }[] = [
  { id: "box", label: "Box", icon: "select" },
  { id: "lasso", label: "Lasso", icon: "pencil" },
  { id: "brush", label: "Brush", icon: "brush" },
  { id: "crease", label: "By Angle", icon: "sparkles" },
  { id: "shell", label: "Shell", icon: "layers" },
];

const COMBINE_MODES = [
  ["replace", "Replace"],
  ["add", "Add"],
  ["subtract", "Subtract"],
  ["intersect", "Intersect"],
] as const;

const ADJACENCIES = [
  ["edge", "Edge"],
  ["vertex", "Vertex"],
] as const;

function RangeField(props: {
  /** The input's id, and with `data-` in front its mark. */
  id: string;
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  shown: string;
  disabled: boolean;
  onValue: (value: number) => void;
}) {
  const { id, label, shown, onValue, ...range } = props;
  return (
    <div className="slider select-slider">
      <label htmlFor={id} className="select-slider-head">
        <span>{label}</span>
        <output className="select-slider-val">{shown}</output>
      </label>
      <input
        id={id}
        type="range"
        {...range}
        {...{ [`data-${id}`]: "" }}
        onChange={(e) => onValue(Number(e.currentTarget.value))}
      />
    </div>
  );
}

function ActionButton(props: {
  id: string;
  label: string;
  command: EditorCommand<[], unknown>;
  /** There is nothing for it to do, as the panel has counted. */
  isIdle?: boolean;
  className?: string;
  title?: string;
}) {
  const { id, label, command, isIdle = false, ...button } = props;
  return (
    <button
      type="button"
      data-select-action={id}
      disabled={isIdle || !command.canExecute()}
      onClick={() => void command.execute()}
      {...button}
    >
      {label}
    </button>
  );
}

export function SelectPanel() {
  const editor = useEditor();
  const unlock = useUnlock();
  const tool = useTool(FaceSelectTool);
  const { report, ...settings } = useToolPanel(tool);
  const { commands } = tool;
  const { radius } = useStoreSlice(tool.brush, (s) => s);
  const { angleDeg } = useStoreSlice(tool.crease, (s) => s);
  const way = useSubTool("faceSelect");
  const { busy } = useCommandRunner();
  const empty = useDocument((s) => s.items.length === 0);

  const item = useSelectItem();
  const revision = useSceneRevision(editor.store);
  const total = useMemo(
    () => (item === null ? 0 : trianglesOf(editor.store.scene, item.mesh)),
    [editor, item, revision],
  );
  const count = useSelectedFaces(item).length;
  const criteriaRef = useRef<HTMLDetailsElement>(null);
  useRegisterCommands({ "select:criteria": () => unfold(criteriaRef.current) });

  const noFaces = count === 0;
  const noMesh = total === 0;

  return (
    <section className="panel select-panel select-panel-modern" aria-label="Face Selection" data-panel="select">
      <div
        className={`readout select-readout-card${count > 0 ? " has-selection" : ""}`}
        data-select-readout
        data-select-count={count}
        data-select-total={total}
      >
        {item !== null
          ? `${count.toLocaleString("en")} / ${total.toLocaleString("en")} triangles — ${item.name}`
          : empty
            ? "No mesh loaded"
            : "No active mesh"}
      </div>

      <LockedNote item={item} onUnlock={unlock} />
      <ReportLine report={report} />

      <div className="op select-card">
        <div className="select-section-head">
          <span>Selection Tool</span>
          <button
            type="button"
            className="select-off-btn"
            disabled={busy || way === null}
            data-select-tool="off"
            data-select-disarm="true"
            aria-pressed={way === null}
            onClick={() => editor.openTool("faceSelect", null)}
          >
            Off
          </button>
        </div>
        <div className="modes select-tool-icon-grid" role="group" aria-label="Selection tool">
          {WAYS.map(({ id, label, icon }) => (
            <button
              key={id}
              type="button"
              className="visual-action-card select-tool-card"
              disabled={busy}
              data-select-tool={id}
              aria-pressed={way === id}
              onClick={() => editor.openTool("faceSelect", id)}
            >
              <Icon name={icon} size={15} />
              <span>{label}</span>
            </button>
          ))}
        </div>

        <div className="select-section-head">
          <span>Combine Mode</span>
        </div>
        <div className="modes select-combine-grid" role="group" aria-label="Combine mode">
          {COMBINE_MODES.map(([combineMode, label]) => (
            <button
              key={combineMode}
              type="button"
              disabled={busy}
              data-select-combine={combineMode}
              aria-pressed={settings.combineMode === combineMode}
              onClick={() => tool.set({ combineMode })}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {item !== null ? (
        <div className="op select-card">
          <div className="select-section-head">
            <span>Mesh Actions</span>
          </div>
          <div className="select-action-grid">
            <ActionButton
              id="extract"
              label="Extract"
              className="primary"
              command={commands.extract}
              isIdle={noFaces}
            />
            <ActionButton id="split" label="Split" command={commands.detach} isIdle={noFaces} />
            <ActionButton
              id="delete"
              label="Delete"
              className="danger"
              command={commands.delete}
              isIdle={noFaces}
            />
            <ActionButton id="fill-holes" label="Fill Mesh Holes" command={commands.fillHoles} isIdle={noMesh} />
          </div>
        </div>
      ) : (
        <p className="muted">Load or select a mesh to edit its face selection.</p>
      )}

      <div className="op select-card">
        <div className="select-check-row">
          <label className="check">
            <input
              type="checkbox"
              checked={settings.visibleOnly}
              disabled={busy}
              data-select-visible-only
              onChange={(e) => tool.set({ visibleOnly: e.currentTarget.checked })}
            />
            <span>Visible only</span>
          </label>

          <label className="check">
            <input
              type="checkbox"
              checked={settings.backfaceCull}
              disabled={busy}
              data-select-backface-cull
              onChange={(e) => tool.set({ backfaceCull: e.currentTarget.checked })}
            />
            <span>Ignore backfaces</span>
          </label>
        </div>

        <RangeField
          id="select-brush-radius"
          label="Brush radius"
          min={0.01}
          max={5}
          step={0.01}
          value={radius}
          shown={radius.toFixed(2)}
          disabled={busy}
          onValue={(value) => tool.brush.setRadius(value)}
        />
        <RangeField
          id="select-crease-angle"
          label="Crease angle"
          min={1}
          max={180}
          step={1}
          value={angleDeg}
          shown={`${angleDeg}°`}
          disabled={busy}
          onValue={(value) => tool.crease.setAngle(value)}
        />
        <RangeField
          id="select-island-max-faces"
          label="Max island / hole tris"
          min={1}
          max={500}
          step={1}
          value={settings.islandMaxFaces}
          shown={String(settings.islandMaxFaces)}
          disabled={busy}
          onValue={(islandMaxFaces) => tool.set({ islandMaxFaces })}
        />

        <div className="select-section-head">
          <span>Adjacency</span>
          <div className="modes select-adjacency-modes" role="group" aria-label="Grow/shrink adjacency">
            {ADJACENCIES.map(([adjacency, label]) => (
              <button
                key={adjacency}
                type="button"
                disabled={busy}
                data-select-adjacency={adjacency}
                aria-pressed={settings.adjacency === adjacency}
                onClick={() => tool.set({ adjacency })}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {item !== null ? (
        <div className="inspect-accordions">
          <details className="inspect-accordion" open>
            <summary>Modify Selection</summary>
            <div className="select-modify-grid">
              <button
                type="button"
                data-select-action="clear"
                disabled={busy || noFaces}
                onClick={() => tool.clear()}
              >
                Clear
              </button>
              <ActionButton id="invert" label="Invert" command={commands.invert} isIdle={noMesh} />
              <ActionButton id="grow" label="Grow" command={commands.grow} isIdle={noFaces} />
              <ActionButton id="shrink" label="Shrink" command={commands.shrink} isIdle={noFaces} />
              <ActionButton
                id="fill-selection-holes"
                label="Fill Holes"
                command={commands.fillSelection}
                isIdle={noFaces}
              />
              <ActionButton id="smooth-boundary" label="Smooth" command={commands.smooth} isIdle={noFaces} />
              <ActionButton id="select-islands" label="Small Islands" command={commands.islands} isIdle={noMesh} />
              <ActionButton
                id="expand-components"
                label="Components"
                title="Grow the selection to the whole components it touches"
                command={commands.expand}
                isIdle={noFaces}
              />
              <ActionButton id="to-mask" label="To Mask" command={commands.toMask} isIdle={noFaces} />
              <ActionButton id="from-mask" label="From Mask" command={commands.fromMask} />
            </div>
          </details>

          <details ref={criteriaRef} className="inspect-accordion">
            <summary>Select by Criteria</summary>
            <SelectCriteriaSection disabled={busy || noMesh} />
          </details>
        </div>
      ) : null}
    </section>
  );
}
