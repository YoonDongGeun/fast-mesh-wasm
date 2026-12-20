// The geodesic map's state and handlers (#252): the map follows the picked
// sources and the method (each change runs the query again, the latest one
// only: a newer ask cancels the query under way, and Cancel does without a
// newer one), and its iso-lines follow the map and their spacing. The map draws through
// the surface field overlay like the inspect maps, so one colouring shows at
// a time: it shows while the overlay is the one it set, and anything else
// that takes the overlay hides it (the sources stay; Show map brings it
// back). Removing the sources, or the mesh changing, removes it.
import type { MeshHandle } from "fast-mesh-wasm";
import { useScene } from "fast-mesh-wasm/react";
import { useEffect, useRef, useState } from "react";
import type { EditorDocument, Item } from "../../../editor-core/document/editor-document";
import { useDocument, useEditor } from "../../../editor-core/react";
import type { SurfaceFieldOverlayData } from "../../../editor-core/state/types";
import { drawOrigin } from "../../../shared/ux/draw-origin";
import {
  autoIsoSpacing,
  type GeodesicMapReport,
  type GeodesicMapRequest,
  geodesicOverlay,
  isoLevelSpacing,
  isoLineSegments,
  runGeodesicMap,
  sameGeodesicRequest,
} from "./geodesic-map";
import {
  SURFACE_LINE_OFFSET,
  surfacePathOf,
  type SurfacePathToolState,
  useSurfacePath,
} from "./surface-paths";

/** The overlay data the geodesic map set: another colouring releases it with {@link releaseGeodesicOverlay}. */
const geodesicOverlays = new WeakSet<SurfaceFieldOverlayData>();

export interface GeodesicOverlayHost {
  readonly document: Pick<EditorDocument, "getSnapshot" | "setSurfaceFieldValues">;
}

/** Removes the geodesic map from the overlay, if it holds it: another map is about to take it. */
export function releaseGeodesicOverlay(host: GeodesicOverlayHost): void {
  const shown = host.document.getSnapshot().surfaceFieldValues;
  if (shown !== null && geodesicOverlays.has(shown)) {
    host.document.setSurfaceFieldValues(null);
  }
}

/** The map the state's picks ask for, or `null` without sources. */
export function geodesicRequestOf(state: SurfacePathToolState): GeodesicMapRequest | null {
  return state.mesh === null || state.sources.length === 0
    ? null
    : { mesh: state.mesh, sources: state.sources.map((s) => s.slot), method: state.method };
}

/** What the test hook reads: the shown map (its mesh by name) and how many queries landed. */
export const geodesicMapProbe: {
  shown: {
    mesh: string | null;
    sources: number[];
    method: GeodesicMapRequest["method"];
    max: number;
    mean: number;
    reached: number;
    unreached: number;
    /** The iso-line spacing drawn, or `null` with iso-lines off. */
    isoSpacing: number | null;
  } | null;
  runs: number;
} = { shown: null, runs: 0 };

/** The iso-line controls: on or off, and the spacing (`null`: a round tenth of the farthest distance). */
export interface IsoSettings {
  on: boolean;
  spacing: number | null;
}

export function useGeodesicMap(
  items: readonly Item[],
  /** Turns the surface field off before the map takes the overlay (read at call time). */
  onTakeOverlay: () => void,
) {
  const editor = useEditor();
  const store = useScene();
  const tool = useSurfacePath(editor, (s) => s);
  const overlay = useDocument((s) => s.surfaceFieldValues);
  const [iso, setIso] = useState<IsoSettings>({ on: false, spacing: null });
  const [report, setReport] = useState<GeodesicMapReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The overlay data this map set last: the map shows while the overlay is still this object. */
  const shownRef = useRef<SurfaceFieldOverlayData | null>(null);
  const reportRef = useRef<GeodesicMapReport | null>(null);
  reportRef.current = report;
  /** The map asked for and not yet landed (the latest ask wins). */
  const wantRef = useRef<GeodesicMapRequest | null>(null);
  /** The query under way, if any. */
  const runRef = useRef<{ request: GeodesicMapRequest; controller: AbortController } | null>(null);
  const runningRef = useRef(false);
  const takeRef = useRef(onTakeOverlay);
  takeRef.current = onTakeOverlay;
  const active = report !== null && overlay !== null && overlay === shownRef.current;

  // Something else took the overlay (a surface field, an inspect map, the
  // mesh's removal): the map is gone. Read live: a render can see a new report before the overlay.
  useEffect(() => {
    if (report !== null && editor.document.getSnapshot().surfaceFieldValues !== shownRef.current) {
      shownRef.current = null;
      setReport(null);
    }
  }, [editor, report, overlay]);

  /** Asks for `request` (or for none), cancelling a query under way for another. */
  const want = (request: GeodesicMapRequest | null) => {
    wantRef.current = request;
    const run = runRef.current;
    if (run !== null && run.request !== request) {
      run.controller.abort();
    }
  };

  /** Runs the wanted map until none is left, showing each that is still wanted when it lands. */
  const pump = async () => {
    if (runningRef.current) {
      return;
    }
    runningRef.current = true;
    setBusy(true);
    try {
      while (wantRef.current !== null) {
        const request = wantRef.current;
        const mine = shownRef.current !== null && editor.document.getSnapshot().surfaceFieldValues === shownRef.current;
        if (!mine) {
          takeRef.current();
        }
        const before = editor.document.getSnapshot().surfaceFieldValues;
        const controller = new AbortController();
        runRef.current = { request, controller };
        let next: GeodesicMapReport;
        try {
          next = await runGeodesicMap(store.scene, request, controller.signal);
        } catch (e) {
          if (wantRef.current === request) {
            wantRef.current = null;
            setError(e instanceof Error ? e.message : String(e));
          }
          continue;
        } finally {
          runRef.current = null;
        }
        if (wantRef.current !== request) {
          continue; // A newer ask, or none: run that one, or stop.
        }
        wantRef.current = null;
        const now = editor.document.getSnapshot();
        if (
          now.surfaceFieldValues !== before ||
          now.surfaceField.mode !== "none" ||
          !now.items.some((i) => i.mesh === request.mesh)
        ) {
          continue; // Another colouring, or the mesh's removal, came first.
        }
        const data = geodesicOverlay(next);
        geodesicOverlays.add(data);
        shownRef.current = data;
        editor.document.setSurfaceFieldValues(data);
        setReport(next);
        setError(null);
        geodesicMapProbe.runs++;
      }
    } finally {
      runningRef.current = false;
      setBusy(false);
    }
  };

  /** Cancels the query under way; a map shown before stays, and the sources do. */
  const cancel = () => want(null);

  /** Removes the map (and any ask still running). */
  const hide = () => {
    want(null);
    if (shownRef.current !== null && editor.document.getSnapshot().surfaceFieldValues === shownRef.current) {
      editor.document.setSurfaceFieldValues(null);
    }
    shownRef.current = null;
    setReport(null);
  };

  // The map follows the sources and the method.
  const pumpRef = useRef(pump);
  pumpRef.current = pump;
  const hideRef = useRef(hide);
  hideRef.current = hide;
  const wantFnRef = useRef(want);
  wantFnRef.current = want;
  useEffect(() => {
    const request = geodesicRequestOf(surfacePathOf(editor).getSnapshot());
    if (request === null) {
      if (reportRef.current !== null || wantRef.current !== null) {
        hideRef.current();
      }
      setError(null);
      return;
    }
    const shown = reportRef.current;
    if (
      shown !== null &&
      shownRef.current !== null &&
      editor.document.getSnapshot().surfaceFieldValues === shownRef.current &&
      sameGeodesicRequest(shown.request, request)
    ) {
      return;
    }
    setError(null);
    wantFnRef.current(request);
    void pumpRef.current();
  }, [editor, tool.mesh, tool.sources, tool.method]);

  // The operators the accurate method keeps for the next query go with the panel.
  useEffect(() => {
    const release = async () => {
      await store.scene.inspect?.releaseGeodesics?.();
    };
    return () => {
      release().catch(() => undefined); // the scene may be gone already
    };
  }, [store]);

  /** Shows the map of the current sources again (after another colouring took the overlay). */
  const show = () => {
    const request = geodesicRequestOf(surfacePathOf(editor).getSnapshot());
    if (request === null) {
      setError("Pick a source on the selected mesh first.");
      return;
    }
    setError(null);
    want(request);
    void pump();
  };

  // The iso-lines follow the shown map and their spacing.
  const mappedMesh: MeshHandle | null = report?.request.mesh ?? null;
  const radius = items.find((i) => i.mesh === mappedMesh)?.radius ?? 1;
  const spacing = report === null ? null : isoLevelSpacing(iso.spacing ?? autoIsoSpacing(report.max), report.max);
  useEffect(() => {
    const sp = surfacePathOf(editor);
    const clear = () => {
      if (sp.getSnapshot().isoLines !== null) {
        sp.set({ isoLines: null });
      }
    };
    if (!active || report === null || !iso.on || spacing === null) {
      clear();
      return;
    }
    try {
      const mesh = report.request.mesh;
      const views = store.scene.views(mesh);
      const matrix = store.scene.matrix4(mesh);
      const isoAround = drawOrigin([matrix[12], matrix[13], matrix[14]]);
      const isoLines = isoLineSegments(
        views.positions(),
        views.indices(),
        matrix,
        report.values,
        spacing,
        radius * SURFACE_LINE_OFFSET,
        isoAround,
      );
      sp.set({ isoLines, isoAround });
    } catch {
      clear(); // removed meanwhile
    }
  }, [editor, store, active, report, iso.on, spacing, radius]);

  // The test hook's view, after every render.
  useEffect(() => {
    geodesicMapProbe.shown =
      !active || report === null
        ? null
        : {
            mesh: items.find((i) => i.mesh === report.request.mesh)?.name ?? null,
            sources: [...report.request.sources],
            method: report.request.method,
            max: report.max,
            mean: report.mean,
            reached: report.reached,
            unreached: report.unreached,
            isoSpacing: iso.on ? spacing : null,
          };
  });

  return {
    report: active ? report : null,
    /** The shown map is of other sources, or another method: its query was cancelled. */
    stale: active && report !== null && !sameGeodesicRequest(report.request, geodesicRequestOf(tool)),
    busy,
    error,
    cancel,
    iso,
    /** The spacing iso-lines are drawn at (or would be), in mm. */
    spacing: spacing ?? iso.spacing ?? 1,
    setIso: (patch: Partial<IsoSettings>) => setIso((prev) => ({ ...prev, ...patch })),
    show,
  };
}
