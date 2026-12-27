// The grid that a wrap would take (#263), planned again whenever the settings or
// the meshes have come to rest.
import type { WrapPlan } from "fast-mesh-wasm";
import { useEffect, useRef, useState } from "react";
import { useEditor, useToolPanel } from "../../../editor-core/react";
import { planWrap } from "../../../engine/workbench-ops";
import { worldExtent } from "../../../shared/domain/repair-metrics";
import type { RepairTool } from "../tools/repair-tool";
import { defaultWrapGap, wrapOptions } from "./wrap";

/** How long the settings and meshes must rest before the grid is planned again, in ms. */
export const WRAP_PLAN_DELAY_MS = 150;

export interface PlannedWrap {
  /** The longest side of the box around the meshes, in mm. */
  readonly extent: number;
  /** `null` before the first is there, and while there is nothing to wrap. */
  readonly plan: WrapPlan | null;
  /** Why the engine could not plan it. */
  readonly error: string | null;
}

export function useWrapPlan(tool: RepairTool): PlannedWrap {
  const { store } = useEditor();
  const { wrap } = useToolPanel(tool);
  const sources = tool.wrapSources;
  const key = sources.map((i) => i.id).join(",");
  const [extent, setExtent] = useState(0);
  const [planned, setPlanned] = useState<Omit<PlannedWrap, "extent">>({ plan: null, error: null });
  const [revision, setRevision] = useState(0);
  const latest = useRef(0);

  useEffect(() => {
    // Once the meshes rest: a drag or a stroke plans again at its end.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = store.scene.onChanges((changes) => {
      if (tool.wrapSources.some(({ mesh }) => changes.some((c) => c.mesh === mesh))) {
        clearTimeout(timer);
        timer = setTimeout(() => setRevision((r) => r + 1), WRAP_PLAN_DELAY_MS);
      }
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, [store, tool]);

  useEffect(() => {
    const n = ++latest.current;
    const targets = tool.wrapSources;
    if (targets.length === 0) {
      setExtent(0);
      setPlanned({ plan: null, error: null });
      return;
    }
    const timer = setTimeout(() => {
      const size = worldExtent(store.scene, targets);
      setExtent(size);
      planWrap({ store, sources: targets, options: wrapOptions(wrap, defaultWrapGap(size)) }).then(
        (plan) => {
          if (n === latest.current) setPlanned({ plan, error: null });
        },
        (e: unknown) => {
          if (n === latest.current) setPlanned({ plan: null, error: e instanceof Error ? e.message : String(e) });
        },
      );
    }, WRAP_PLAN_DELAY_MS);
    return () => clearTimeout(timer);
  }, [store, tool, key, wrap, revision]);

  return { extent, ...planned };
}
