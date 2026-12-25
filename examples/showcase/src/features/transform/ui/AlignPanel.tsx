// Registration / Alignment panel shell composing four focused sections:
// ICP registration, Coarse + ICP multistage, Landmark pairs, and Symmetry Plane.
import { useSelection } from "fast-mesh-wasm/react";
import { useCallback, useRef, useState } from "react";
import { alignMeshes } from "../../../editor-core/commands/transform";
import { useCommandRunner, useDocument, useEditor, useUnlock, useView } from "../../../editor-core/react";
import { LockedNote } from "../../../shared/ui/LockedNote";
import { IcpAlignSection } from "./IcpAlignSection";
import { LandmarkAlignSection } from "./LandmarkAlignSection";
import { MultistageAlignSection } from "./MultistageAlignSection";
import { SymmetryPlaneSection } from "./SymmetryPlaneSection";

type AlignBusyKey = "icp" | "multi" | "sym";

export function AlignPanel() {
  const editor = useEditor();
  const unlock = useUnlock();
  const runner = useCommandRunner(editor);
  const [selection] = useSelection();
  const items = useDocument((s) => s.items);
  const units = useView((s) => s.units);
  const alignPair = useDocument((s) => s.alignPair);

  const [busyBy, setBusyBy] = useState<Readonly<Record<AlignBusyKey, boolean>>>({
    icp: false,
    multi: false,
    sym: false,
  });
  const setSectionBusy = useCallback((key: AlignBusyKey, next: boolean) => {
    setBusyBy((prev) => (prev[key] === next ? prev : { ...prev, [key]: next }));
  }, []);
  const setIcpBusy = useCallback((next: boolean) => setSectionBusy("icp", next), [setSectionBusy]);
  const setMultiBusy = useCallback((next: boolean) => setSectionBusy("multi", next), [setSectionBusy]);
  const setSymBusy = useCallback((next: boolean) => setSectionBusy("sym", next), [setSectionBusy]);

  const runMultiRef = useRef<(() => void) | null>(null);
  const onRunMulti = useCallback(() => runMultiRef.current?.(), []);

  const meshes = alignMeshes({ items, alignPair }, selection);
  const [resolvedMoving, resolvedFixed] = [meshes?.moving ?? null, meshes?.fixed ?? null];
  const moving = items.find((i) => i.mesh === resolvedMoving);
  const movingLocked = moving?.locked === true;
  const anyBusy = runner.busy || busyBy.icp || busyBy.multi || busyBy.sym;
  const canMulti =
    !anyBusy &&
    meshes !== null &&
    editor.commands.transform.multistageAlign.canExecute(meshes);

  return (
    <section className="panel align-panel" aria-label="Registration" data-panel="align">
      <header className="panel-head">
        <h2>Align</h2>
      </header>

      {items.length < 2 ? (
        <p className="muted">Load at least two meshes to run rigid ICP registration.</p>
      ) : (
        <>
          <LockedNote item={moving} onUnlock={unlock} />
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
            units={units}
            resolvedMoving={resolvedMoving}
            resolvedFixed={resolvedFixed}
            movingLocked={movingLocked}
            anyBusy={anyBusy}
            runnerBusy={runner.busy}
          />
        </>
      )}

      {items.length > 0 ? (
        <SymmetryPlaneSection
          items={items}
          units={units}
          selection={selection}
          noted={items.length < 2 ? null : resolvedMoving}
          anyBusy={anyBusy}
          onBusyChange={setSymBusy}
        />
      ) : null}
    </section>
  );
}
