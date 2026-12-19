// The surface cleanup section's behaviour (#264): thin React view over
// `editor.commands.repair.{denoise,delaunayFlips}` and their shared state in
// `editor.commands.repair.state`, keeping local face-selection scoping and
// before/after readout rows.
import type { DelaunayFlipReport, DenoiseReport, MeshHandle } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import { useEffect, useMemo, useRef, useState } from "react";
import { type AppState, type Item, useToolState } from "../../../app/state/app-state";
import { useEditor, useEditorStore } from "../../../editor-core/react";
import type { LengthUnit } from "../../../shared/ux/units";
import {
  cleanupRegion,
  denoiseIterationsInput,
  denoiseStrengthInput,
  dihedralLimitInput,
  featureAngleInput,
  type SurfaceReadout,
  surfaceReadouts,
} from "./surface-cleanup";
import type { LiveRepairAnalysis } from "./use-repair-analysis";
import type { RepairRunner } from "./use-repair-runner";

export function useSurfaceCleanup(args: {
  app: AppState;
  store: SceneStore;
  item: Item | null;
  units: LengthUnit;
  runner: RepairRunner;
  live: LiveRepairAnalysis;
}) {
  const { app, store, item, runner, live } = args;
  const mesh = item?.mesh ?? null;
  const editor = useEditor();
  const cmd = editor.commands.repair;
  const rState = useEditorStore(cmd.state, (s) => s);

  const [selectedOnly, setSelectedOnly] = useState(false);
  const [readouts, setReadouts] = useState<{ mesh: MeshHandle; label: string; rows: SurfaceReadout[] } | null>(null);
  /** The mesh of the last run while its readouts stand, and whether its own change is still to come. */
  const last = useRef<{ mesh: MeshHandle; own: boolean } | null>(null);

  const selected = useToolState(app.tools, (s) => (item === null ? undefined : s.wave6.select.selectedByMesh[item.id]));
  const selectedCount = useMemo(() => {
    if (mesh === null || selected === undefined || selected.length === 0) {
      return 0;
    }
    try {
      return cleanupRegion(store.scene.views(mesh).indices(), selected, true)?.length ?? 0;
    } catch {
      return 0; // Removed meanwhile: the selection follows.
    }
  }, [store, mesh, selected]);

  const { noteTriangleChange } = runner;
  useEffect(() => {
    if (mesh === null) {
      return;
    }
    return store.scene.onChanges((changes) => {
      for (const c of changes) {
        const run = last.current;
        if (run === null || c.mesh !== mesh || run.mesh !== mesh || c.removed) {
          continue;
        }
        const rewired = c.indices === "all" || c.indices.length > 0;
        const moved = c.positions === "all" || c.positions.length > 0;
        if (!rewired && !moved) {
          continue;
        }
        // The panel watches triangle changes only; denoise moves vertices.
        if (!rewired) {
          noteTriangleChange();
        }
        if (run.own) {
          run.own = false;
        } else {
          last.current = null;
          setReadouts(null);
        }
      }
    });
  }, [store, mesh, noteTriangleChange]);

  const blocked = selectedOnly && selectedCount === 0;
  const canDenoise = mesh !== null && !blocked && cmd.denoise.canExecute({ mesh });
  const canDelaunayFlips = mesh !== null && !blocked && cmd.delaunayFlips.canExecute({ mesh });

  /** Runs a surface cleanup command on the mesh (or its selected faces) and records its readouts. */
  const run = async <R extends Parameters<typeof surfaceReadouts>[0]>(
    label: string,
    changed: (r: R) => boolean,
    exec: (target: MeshHandle, region: Uint32Array | undefined) => Promise<R | undefined>,
  ) => {
    if (mesh === null || blocked) {
      return;
    }
    const region = cleanupRegion(store.scene.views(mesh).indices(), selected, selectedOnly);
    const watched = { mesh, own: true };
    last.current = watched;
    setReadouts(null);
    const result = await exec(mesh, region);
    if (result === undefined) {
      last.current = null;
      return;
    }
    if (!changed(result)) {
      watched.own = false;
    }
    last.current = watched;
    setReadouts({ mesh, label, rows: surfaceReadouts(result) });
    void live.analyze(mesh);
  };

  return {
    iterations: rState.denoiseIterations,
    setIterationsText: (text: string) => cmd.patch({ denoiseIterations: denoiseIterationsInput(text) }),
    strength: rState.denoiseStrength,
    setStrengthText: (text: string) => cmd.patch({ denoiseStrength: denoiseStrengthInput(text) }),
    featureAngle: rState.denoiseFeatureAngle,
    setFeatureAngleText: (text: string) => cmd.patch({ denoiseFeatureAngle: featureAngleInput(text) }),
    dihedralLimit: rState.delaunayDihedralLimit,
    setDihedralLimitText: (text: string) => cmd.patch({ delaunayDihedralLimit: dihedralLimitInput(text) }),
    selectedOnly,
    setSelectedOnly,
    selectedCount,
    /** Limited to the selected faces, and there are none. */
    blocked,
    canDenoise,
    canDelaunayFlips,
    readouts: readouts !== null && readouts.mesh === mesh ? readouts : null,
    denoise: () =>
      run<DenoiseReport>(
        "Denoise",
        (r) => r.moved > 0,
        (target, region) => cmd.denoise.execute({ mesh: target, region }),
      ),
    delaunayFlips: () =>
      run<DelaunayFlipReport>(
        "Delaunay flips",
        (r) => r.flips > 0,
        (target, region) => cmd.delaunayFlips.execute({ mesh: target, region }),
      ),
  };
}

export type SurfaceCleanup = ReturnType<typeof useSurfaceCleanup>;
