// Registration / Alignment panel shell composing four focused sections:
// ICP registration, Coarse + ICP multistage, Landmark pairs, and Symmetry Plane.
import { useSelection } from "fast-mesh-wasm/react";
import { useCallback, useRef, useState } from "react";
import { pickDistinctMesh, resolveMesh } from "../../../editor-core/commands/transform";
import { useCommandRunner, useDocument, useEditor, useView } from "../../../editor-core/react";
import { IcpAlignSection } from "./IcpAlignSection";
import { LandmarkAlignSection } from "./LandmarkAlignSection";
import { MultistageAlignSection } from "./MultistageAlignSection";
import { SymmetryPlaneSection } from "./SymmetryPlaneSection";

type AlignBusyKey = "icp" | "multi" | "marks" | "sym";

export function AlignPanel() {
  const editor = useEditor();
  const runner = useCommandRunner(editor);
  const [selection] = useSelection();
  const items = useDocument((s) => s.items);
  const units = useView((s) => s.units);
  const movingPick = useDocument((s) => s.alignPair.moving);
  const fixedPick = useDocument((s) => s.alignPair.fixed);

  const [busyBy, setBusyBy] = useState<Readonly<Record<AlignBusyKey, boolean>>>({
    icp: false,
    multi: false,
    marks: false,
    sym: false,
  });
  const setSectionBusy = useCallback((key: AlignBusyKey, next: boolean) => {
    setBusyBy((prev) => (prev[key] === next ? prev : { ...prev, [key]: next }));
  }, []);
  const setIcpBusy = useCallback((next: boolean) => setSectionBusy("icp", next), [setSectionBusy]);
  const setMultiBusy = useCallback((next: boolean) => setSectionBusy("multi", next), [setSectionBusy]);
  const setMarksBusy = useCallback((next: boolean) => setSectionBusy("marks", next), [setSectionBusy]);
  const setSymBusy = useCallback((next: boolean) => setSectionBusy("sym", next), [setSectionBusy]);

  const runMultiRef = useRef<(() => void) | null>(null);
  const onRunMulti = useCallback(() => runMultiRef.current?.(), []);

  const resolvedMoving = resolveMesh(items, movingPick, selection);
  const resolvedFixed = pickDistinctMesh(items, resolvedMoving, fixedPick);
  const movingLocked = items.some((i) => i.mesh === resolvedMoving && i.locked);
  const anyBusy = runner.busy || busyBy.icp || busyBy.multi || busyBy.marks || busyBy.sym;
  const canMulti =
    !anyBusy &&
    resolvedMoving !== null &&
    resolvedFixed !== null &&
    resolvedMoving !== resolvedFixed &&
    editor.commands.transform.multistageAlign.canExecute({ moving: resolvedMoving, fixed: resolvedFixed });

  return (
    <section className="panel align-panel" aria-label="Registration" data-panel="align">
      <header className="panel-head">
        <h2>Align</h2>
      </header>

      {items.length < 2 ? (
        <p className="muted">Load at least two meshes to run rigid ICP registration.</p>
      ) : (
        <>
          <IcpAlignSection
            items={items}
            units={units}
            resolvedMoving={resolvedMoving}
            resolvedFixed={resolvedFixed}
            movingLocked={movingLocked}
            anyBusy={anyBusy}
            runnerBusy={runner.busy}
            canMulti={canMulti}
            onRunMulti={onRunMulti}
            onBusyChange={setIcpBusy}
          />
          <MultistageAlignSection
            units={units}
            resolvedMoving={resolvedMoving}
            resolvedFixed={resolvedFixed}
            movingLocked={movingLocked}
            anyBusy={anyBusy}
            runnerBusy={runner.busy}
            canRun={canMulti}
            runRef={runMultiRef}
            onBusyChange={setMultiBusy}
          />
          <LandmarkAlignSection
            items={items}
            units={units}
            resolvedMoving={resolvedMoving}
            resolvedFixed={resolvedFixed}
            movingLocked={movingLocked}
            anyBusy={anyBusy}
            runnerBusy={runner.busy}
            onBusyChange={setMarksBusy}
          />
        </>
      )}

      {items.length > 0 ? (
        <SymmetryPlaneSection
          items={items}
          units={units}
          selection={selection}
          anyBusy={anyBusy}
          onBusyChange={setSymBusy}
        />
      ) : null}
    </section>
  );
}
