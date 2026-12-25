// The distance map (#252): how far every vertex of the selected mesh is from
// the clicked ones, along the surface. Another source or method asks the
// engine again, and only the latest question counts. A map that was found is
// kept: when another colouring took the mesh, it can be shown again as it is.
import type { MeshHandle, RayHit, Vec3 } from "fast-mesh-wasm";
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
} from "../ux/geodesic-map";
import { MapAsk } from "../ux/map-colours";
import { addSource, pickFromHit, SURFACE_LINE_OFFSET, type SurfacePick } from "../ux/surface-paths";
import type { InspectMetrologyTool } from "./inspect-metrology-tool";
import { SelectedMeshClicks } from "./selected-mesh-clicks";

/** Lines of equal distance over the map: whether, and how far apart (`null`: a round tenth of the farthest). */
export interface IsoSettings {
  readonly on: boolean;
  readonly spacing: number | null;
}

interface FoundMap {
  readonly report: GeodesicMapReport;
  /** The colours that show it. */
  readonly colours: SurfaceFieldOverlayData;
}

export interface DistanceMapState {
  readonly mesh: MeshHandle | null;
  readonly sources: readonly SurfacePick[];
  /** The map found last. */
  readonly map: FoundMap | null;
  /** The engine is looking for a map. */
  readonly busy: boolean;
  /** Why there is no map. */
  readonly error: string | null;
  readonly iso: IsoSettings;
  /** The map's iso-lines, two ends each, relative to `around`. */
  readonly isoLines: { readonly segments: Float32Array; readonly around: Vec3 } | null;
}

const NOTHING = { mesh: null, sources: [], map: null, error: null, isoLines: null } as const;

export class DistanceMapTool extends SelectedMeshClicks<DistanceMapState> {
  readonly id = "sources";
  /** The map asked for; `null` once it shows, or is no longer wanted. */
  #wanted: { readonly request: GeodesicMapRequest; readonly ask: MapAsk } | null = null;
  #search = new AbortController();

  constructor(private readonly metrology: InspectMetrologyTool) {
    super(metrology.editor, { ...NOTHING, busy: false, iso: { on: false, spacing: null } });
  }

  override hint(): string {
    return "Click the selected mesh to add a distance source · drag to rotate · Esc stops";
  }

  /** The map that the sources ask for. */
  get request(): GeodesicMapRequest | null {
    const { mesh, sources } = this.getSnapshot();
    const { method } = this.metrology.getSnapshot();
    return mesh === null || sources.length === 0 ? null : { mesh, sources: sources.map((s) => s.slot), method };
  }

  /** The map on the mesh; `null` without one, and while another colouring shows. */
  get shown(): GeodesicMapReport | null {
    const { map } = this.getSnapshot();
    return map !== null && map.colours === this.editor.document.getSnapshot().surfaceFieldValues ? map.report : null;
  }

  /** Whether the map on the mesh is the one of the sources, not one from before a search was given up. */
  get upToDate(): boolean {
    return this.shown !== null && sameGeodesicRequest(this.shown.request, this.request);
  }

  /** How far apart the iso-lines are, or would be. */
  get isoSpacing(): number {
    const { iso, map } = this.getSnapshot();
    return map === null ? (iso.spacing ?? 1) : levelSpacing(map.report, iso);
  }

  protected override land(hit: RayHit): void {
    const { sources } = this.getSnapshot();
    const more = addSource(sources, pickFromHit(this.scene, hit));
    if (more !== sources) {
      this.patch({ mesh: hit.mesh, sources: more });
      this.show();
    }
  }

  undoSource(): void {
    const sources = this.getSnapshot().sources.slice(0, -1);
    if (sources.length === 0) {
      this.clear();
      return;
    }
    this.patch({ sources });
    this.show();
  }

  override clear(): void {
    this.cancel();
    if (this.shown !== null) {
      this.editor.document.setSurfaceFieldValues(null);
    }
    this.patch(NOTHING);
  }

  /** Shows the map of the sources, asking the engine unless it is the one found last. */
  show(): void {
    const { request } = this;
    if (request !== null) {
      this.patch({ error: null });
      this.#want(request);
    }
  }

  /** Asks for nothing any longer. The sources stay, and so does the map there is. */
  cancel(): void {
    this.#want(null);
  }

  setIso(change: Partial<IsoSettings>): void {
    const { iso: before, map } = this.getSnapshot();
    const { on, spacing } = { ...before, ...change };
    const iso = { on, spacing: spacing !== null && spacing > 0 ? spacing : null };
    this.patch({ iso, isoLines: map === null ? null : this.#isoLines(map.report, iso) });
  }

  #want(request: GeodesicMapRequest | null): void {
    this.#wanted = request === null ? null : { request, ask: new MapAsk(this.editor) };
    this.#search.abort();
    if (request !== null && !this.getSnapshot().busy) {
      void this.#find();
    }
  }

  /** Looks for the map that is wanted, until none is. */
  async #find(): Promise<void> {
    this.patch({ busy: true });
    while (this.#wanted !== null) {
      const { request, ask } = this.#wanted;
      const { signal } = (this.#search = new AbortController());
      await ask.makeRoom(signal);
      const [found] = await Promise.allSettled([this.#mapOf(request, signal)]);
      if (signal.aborted) {
        continue; // Another one is wanted by now, or none.
      }
      this.#wanted = null;
      if (found.status === "fulfilled") {
        ask.show(found.value.colours);
      } else {
        this.patch({ error: found.reason instanceof Error ? found.reason.message : String(found.reason) });
      }
    }
    this.patch({ busy: false });
  }

  /** The map found last if it is the one asked for, or else the engine's answer. */
  async #mapOf(request: GeodesicMapRequest, signal: AbortSignal): Promise<FoundMap> {
    const { map } = this.getSnapshot();
    if (map !== null && sameGeodesicRequest(map.report.request, request)) {
      return map;
    }
    signal.throwIfAborted();
    const report = await runGeodesicMap(this.scene, request, signal);
    signal.throwIfAborted();
    const found = { report, colours: geodesicOverlay(report) };
    this.patch({ map: found, isoLines: this.#isoLines(report, this.getSnapshot().iso) });
    return found;
  }

  #isoLines(report: GeodesicMapReport, iso: IsoSettings): DistanceMapState["isoLines"] {
    if (!iso.on) {
      return null;
    }
    const { mesh } = report.request;
    const views = this.scene.views(mesh);
    const matrix = this.scene.matrix4(mesh);
    const around = drawOrigin([matrix[12], matrix[13], matrix[14]]);
    const off = (this.editor.document.itemOf(mesh)?.radius ?? 1) * SURFACE_LINE_OFFSET;
    const spacing = levelSpacing(report, iso);
    const segments = isoLineSegments(views.positions(), views.indices(), matrix, report.values, spacing, off, around);
    return { segments, around };
  }
}

function levelSpacing({ max }: GeodesicMapReport, { spacing }: IsoSettings): number {
  return isoLevelSpacing(spacing ?? autoIsoSpacing(max), max);
}
