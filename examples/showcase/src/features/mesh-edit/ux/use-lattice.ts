// What the lattice section works out about its settings (#265): the grid that
// the engine plans for them, made again once the settings and the mesh rest,
// and the walls on a coarse grid, while they are to show. Both read the whole
// mesh, and are made only while the section shows.
import type { LatticePlan } from "fast-mesh-wasm";
import { useScene } from "fast-mesh-wasm/react";
import { useEffect, useRef, useState } from "react";
import type { Item } from "../../../editor-core/document/types";
import { useStoreSlice, useTool } from "../../../editor-core/react";
import { planLattice, previewLattice } from "../../../engine/workbench-ops";
import { worldExtent } from "../../../shared/domain/repair-metrics";
import type { LengthUnit } from "../../../shared/ux/units";
import { LatticeTool } from "../tools/lattice-tool";
import { describeLatticePreview, latticeError, latticeFor, latticeLengths } from "./lattice";

/** How long the settings and the mesh must rest before the grid is planned again, in ms. */
export const LATTICE_PLAN_DELAY_MS = 150;

export interface LatticeLine {
  readonly text: string;
  readonly error: boolean;
}

const NO_PLAN: { plan: LatticePlan | null; error: LatticeLine | null } = { plan: null, error: null };
const NO_PREVIEW: { busy: boolean; line: LatticeLine | null } = { busy: false, line: null };

export function useLattice(activeItem: Item | null, units: LengthUnit) {
  const store = useScene();
  const tool = useTool(LatticeTool);
  const { settings, isPreviewing } = useStoreSlice(tool, (s) => s);
  const [extent, setExtent] = useState(0);
  const [plan, setPlan] = useState(NO_PLAN);
  const [preview, setPreview] = useState(NO_PREVIEW);
  const [revision, setRevision] = useState(0);
  const mesh = activeItem?.mesh ?? null;

  useEffect(() => {
    // Once the mesh rests: a drag or a stroke is planned for at its end.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = store.scene.onChanges((changes) => {
      if (changes.some((c) => c.mesh === mesh)) {
        clearTimeout(timer);
        timer = setTimeout(() => setRevision((r) => r + 1), LATTICE_PLAN_DELAY_MS);
      }
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, [store, mesh]);

  // The plan follows the settings and the mesh.
  useEffect(() => {
    if (mesh === null) {
      setExtent(0);
      setPlan(NO_PLAN);
      return;
    }
    let isLatest = true;
    const make = async () => {
      try {
        const size = worldExtent(store.scene, [{ mesh }]);
        const { problem, options } = latticeFor(settings, size);
        setExtent(size);
        if (problem !== null) {
          setPlan(size > 0 ? { plan: null, error: { text: problem, error: true } } : NO_PLAN);
          return;
        }
        const made = await planLattice({ store, mesh, options });
        if (isLatest) {
          setPlan({ plan: made, error: null });
        }
      } catch (err) {
        // A mesh no lattice fits in (an open scan, say) is not the form's fault.
        if (isLatest) {
          const why = latticeError(err);
          setPlan({ plan: null, error: { text: why.charAt(0).toUpperCase() + why.slice(1), error: false } });
        }
      }
    };
    const timer = setTimeout(() => void make(), LATTICE_PLAN_DELAY_MS);
    return () => {
      isLatest = false;
      clearTimeout(timer);
    };
  }, [store, mesh, settings, revision]);

  // So do the walls, while they are to show. The engine makes one set at a time.
  const making = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    if (!isPreviewing || mesh === null) {
      tool.show(null);
      setPreview(NO_PREVIEW);
      return;
    }
    // Another mesh's walls go at once; this one's stay up meanwhile.
    if (tool.getSnapshot().preview?.mesh !== mesh) {
      tool.show(null);
    }
    let isLatest = true;
    const make = async () => {
      if (!isLatest) {
        return;
      }
      setPreview((p) => ({ ...p, busy: true }));
      try {
        const { lengths, problem, options } = latticeFor(settings, worldExtent(store.scene, [{ mesh }]));
        if (problem !== null) {
          throw new Error(problem);
        }
        const walls = await previewLattice({ store, mesh, options });
        if (isLatest) {
          tool.show({ mesh, walls });
          const text = describeLatticePreview(walls.plan, walls.indices.length / 3, lengths.wall, units);
          setPreview({ busy: false, line: { text, error: false } });
        }
      } catch (err) {
        if (isLatest) {
          tool.show(null);
          setPreview({ busy: false, line: { text: `Preview failed: ${latticeError(err)}`, error: true } });
        }
      }
    };
    const timer = setTimeout(() => {
      making.current = making.current.then(make);
    }, LATTICE_PLAN_DELAY_MS);
    return () => {
      isLatest = false;
      clearTimeout(timer);
    };
  }, [store, tool, isPreviewing, mesh, settings, revision, units]);
  // The panel goes, and the walls with it.
  useEffect(() => () => tool.setPreviewing(false), [tool]);

  return {
    /** The lengths in mm, typed or by default. */
    lengths: latticeLengths(settings, extent),
    /** The voxel size in mm: typed, or the planned one, rounded; `0` before a plan. */
    voxel: settings.voxel ?? Number((plan.plan?.voxelSize ?? 0).toPrecision(4)),
    plan: plan.plan,
    planError: plan.error,
    preview,
    /** A plan that failed, or a grid over the limit. */
    blocked: plan.error !== null || plan.plan?.fits === false,
  };
}
