// The inspect maps' state and handlers (#251): the controls' settings, the
// shown map's report, and the calls that make, restyle, refresh and clear
// it. A map draws through the surface field overlay (`surfaceFieldValues`),
// so one map at a time shows on one mesh: a map is shown while the overlay
// is the one it set, and anything else that takes the overlay (a surface
// field mode, the mesh's removal) clears it. Edits, undo and redo of the
// mapped mesh (or the deviation reference) run its query again once they
// settle; removing either clears it.
import type { MeshHandle } from "fast-mesh-wasm";
import { useScene } from "fast-mesh-wasm/react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Item } from "../../../editor-core/document/editor-document";
import { useDocument, useEditor } from "../../../editor-core/react";
import type { SurfaceFieldOverlayData } from "../../../editor-core/state/types";
import { useViewportRuntime } from "../../../viewport/ux/viewport-runtime";
import { MapAsk } from "./map-colours";
import { whenStill } from "./when-still";
import {
  buildInspectMapRequest,
  DEFAULT_INSPECT_MAP_SETTINGS,
  type InspectMapReadout,
  type InspectMapReport,
  type InspectMapRequest,
  type InspectMapSettings,
  inspectMapChangeAction,
  type QualityMapMetric,
  inspectMapOverlay,
  QUALITY_METRICS,
  resolveBuildDirection,
  resolveReference,
  runInspectMap,
  styleInspectMap,
} from "./inspect-maps";

/** How long a burst of edits must pause before the map's query runs again. */
export const INSPECT_MAP_REFRESH_MS = 150;

/** What the test hook and the quality report (#257) read: the shown map (names, not handles) and how many queries landed. */
export const inspectMapProbe: {
  shown: {
    kind: InspectMapReport["kind"];
    mesh: string | null;
    reference: string | null;
    readout: InspectMapReadout;
    /** What the readouts were measured with: the request's parameters, without its handles (#257's report). */
    params:
      | { signed: boolean }
      | { criticalAngleDeg: number; direction: [number, number, number] }
      | { metric: QualityMapMetric; threshold: number };
    range: [number, number];
    band: [number, number] | null;
  } | null;
  /** Queries that landed on the overlay (a first show, a parameter change, a refresh). */
  runs: number;
} = { shown: null, runs: 0 };

/** The settings a change only restyles: the tolerance band needs no new query. */
const RESTYLE_ONLY: readonly (keyof InspectMapSettings)[] = ["toleranceOn", "tolerance"];

export function useInspectMaps(items: readonly Item[], selection: MeshHandle | null) {
  const editor = useEditor();
  const store = useScene();
  const runtime = useViewportRuntime();
  const overlay = useDocument((s) => s.surfaceFieldValues);
  const [settings, setSettings] = useState<InspectMapSettings>(DEFAULT_INSPECT_MAP_SETTINGS);
  const [report, setReport] = useState<InspectMapReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The colours this map set last: it shows while the overlay is still this object. */
  const shownRef = useRef<{ readonly ask: MapAsk; readonly colours: SurfaceFieldOverlayData } | null>(null);
  /** Aborted when another run, or none, is wanted. */
  const search = useRef<AbortController | null>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const meshes = items.map((i) => i.mesh);
  const target = selection !== null && meshes.includes(selection) ? selection : null;
  const mappedMesh = report?.request.mesh ?? null;
  const reference = resolveReference(settings.reference, mappedMesh ?? target, meshes);
  const active = report !== null && overlay !== null && overlay === shownRef.current?.colours;
  const style = useMemo(
    () => (active && report !== null ? styleInspectMap(report, settings) : null),
    [active, report, settings],
  );

  // Something else took the overlay (a surface field, the mesh's removal): the
  // map is gone. Read live: a render can see a new report before the overlay.
  useEffect(() => {
    if (report !== null && editor.document.getSnapshot().surfaceFieldValues !== shownRef.current?.colours) {
      shownRef.current = null;
      setReport(null);
    }
  }, [editor, report, overlay]);

  /**
   * Runs `request` and shows its report, unless a newer run or a clear came
   * first, or its place was taken. With `shown` it is the shown map's again,
   * after an edit: that is no ask of its own, and nothing if the map is gone.
   */
  const run = async (request: InspectMapRequest, shown?: MapAsk) => {
    search.current?.abort();
    const { signal } = (search.current = new AbortController());
    const ask = shown ?? new MapAsk(editor);
    setBusy(true);
    setError(null);
    try {
      if (shown === undefined) {
        await ask.makeRoom(signal);
        signal.throwIfAborted();
      }
      const next = await runInspectMap(store.scene, request);
      if (signal.aborted || (shown !== undefined && shown !== shownRef.current?.ask)) {
        return;
      }
      const colours = inspectMapOverlay(next, styleInspectMap(next, settingsRef.current));
      if (ask.show(colours)) {
        shownRef.current = { ask, colours };
        setReport(next);
        inspectMapProbe.runs++;
      }
    } catch (e) {
      if (!signal.aborted) {
        setError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      if (!signal.aborted) {
        setBusy(false);
      }
    }
  };

  /** The request for `next` on `mesh`, with the build direction read now; sets the error when there is none. */
  const requestFor = (next: InspectMapSettings, mesh: MeshHandle): InspectMapRequest | null => {
    const ref = resolveReference(next.reference, mesh, meshes);
    const direction = resolveBuildDirection(next.buildFrom, runtime.camera?.matrixWorld.elements ?? null);
    const request = buildInspectMapRequest(next, mesh, ref, direction);
    if (request === null) {
      setError("Load a second mesh to measure the deviation against.");
    }
    return request;
  };

  /** Shows the current map on the selected mesh (or moves it there). */
  const show = () => {
    if (target === null) {
      setError("Select a mesh to map.");
      return;
    }
    const request = requestFor(settings, target);
    if (request !== null) {
      void run(request);
    }
  };

  /** Removes the map from its mesh. */
  const clear = () => {
    search.current?.abort();
    const shown = shownRef.current;
    if (shown !== null && editor.document.getSnapshot().surfaceFieldValues === shown.colours) {
      editor.document.setSurfaceFieldValues(null);
    }
    shownRef.current = null;
    setReport(null);
    setBusy(false);
    setError(null);
  };

  /**
   * Changes the settings. A shown map follows on its mesh: the tolerance
   * restyles it, anything else runs its query again.
   */
  const update = (patch: Partial<InspectMapSettings>) => {
    const next = { ...settingsRef.current, ...patch };
    if (patch.metric !== undefined && patch.threshold === undefined && patch.metric !== settingsRef.current.metric) {
      next.threshold = QUALITY_METRICS.find((m) => m.metric === patch.metric)?.threshold ?? next.threshold;
    }
    settingsRef.current = next;
    setSettings(next);
    const shown = shownRef.current;
    if (!active || report === null || shown === null) {
      return;
    }
    const keys = Object.keys(patch) as (keyof InspectMapSettings)[];
    if (keys.every((k) => RESTYLE_ONLY.includes(k))) {
      const colours = inspectMapOverlay(report, styleInspectMap(report, next));
      if (shown.ask.show(colours)) {
        shownRef.current = { ...shown, colours };
      }
      return;
    }
    const request = requestFor(next, report.request.mesh);
    if (request !== null) {
      void run(request);
    }
  };

  // While a map shows, edits of its mesh (or the reference) run it again once
  // they settle, with the same inputs; removing either clears it. A held
  // sculpt stroke or gizmo drag is not settled: a large mesh's query would
  // queue ahead of its next dabs, so the refresh waits for the release (and
  // a released stroke's landing).
  const runRef = useRef(run);
  runRef.current = run;
  const clearRef = useRef(clear);
  clearRef.current = clear;
  useEffect(() => {
    if (!active || report === null) {
      return;
    }
    const request = report.request;
    const refresh = whenStill({ editor, runtime }, INSPECT_MAP_REFRESH_MS, () => {
      if (shownRef.current !== null) {
        void runRef.current(request, shownRef.current.ask);
      }
    });
    const off = store.scene.onChanges((changes) => {
      const action = inspectMapChangeAction(changes, request);
      if (action === "clear") {
        refresh.cancel();
        clearRef.current();
      } else if (action === "refresh") {
        refresh.schedule();
      }
    });
    return () => {
      off();
      refresh.cancel();
    };
  }, [editor, store, active, report, runtime]);

  // The test hook's view, after every render.
  useEffect(() => {
    const nameOf = (m: MeshHandle) => items.find((i) => i.mesh === m)?.name ?? null;
    const data = shownRef.current?.colours ?? null;
    const r = report?.request ?? null;
    inspectMapProbe.shown =
      !active || report === null || r === null || data === null
        ? null
        : {
            kind: report.kind,
            mesh: nameOf(report.request.mesh),
            reference: report.kind === "deviation" ? nameOf(report.request.reference) : null,
            readout: { ...report.readout },
            params:
              r.kind === "deviation"
                ? { signed: r.signed }
                : r.kind === "overhang"
                  ? { criticalAngleDeg: r.criticalAngleDeg, direction: [r.direction[0], r.direction[1], r.direction[2]] }
                  : { metric: r.metric, threshold: r.threshold },
            range: [data.min, data.max],
            band: data.band == null ? null : [data.band.lo, data.band.hi],
          };
  });

  return {
    settings,
    report: active ? report : null,
    style,
    busy,
    error,
    target,
    reference,
    show,
    clear,
    update,
  };
}
