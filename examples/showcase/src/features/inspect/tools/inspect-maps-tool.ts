// Color Maps: a value of every vertex of a mesh as a colour. The surface field
// is the document's. An inspect map (#251) is found here, and not as a command:
// for a large mesh it takes a while, in which others may run, and another map
// may be asked for. Both lie over the mesh in the same way, so that only the one
// asked for last shows.
import type { MeshHandle } from "fast-mesh-wasm";
import type { Item } from "../../../editor-core/document/types";
import type { Editor } from "../../../editor-core/editor";
import { EditorTool } from "../../../editor-core/editor-tool";
import type { SurfaceFieldMode, SurfaceFieldOverlayData, SurfaceFieldState } from "../../../editor-core/state/types";
import { applySurfaceField, clearAppliedSurfaceField } from "../../../engine/workbench-ops";
import type { LengthUnit } from "../../../shared/ux/units";
import {
  buildInspectMapRequest,
  DEFAULT_INSPECT_MAP_SETTINGS,
  type InspectMapReport,
  type InspectMapRequest,
  type InspectMapSettings,
  inspectMapColorbar,
  inspectMapOverlay,
  meshesOf,
  QUALITY_METRICS,
  resolveBuildDirection,
  resolveReference,
  runInspectMap,
  styleInspectMap,
} from "../ux/inspect-maps";
import { MapAsk } from "../ux/map-colours";
import { clearSurfaceField, styleSurfaceField } from "../ux/surface-field";
import { surfaceChanged } from "../ux/surface-paths";
import { whenStill } from "../ux/when-still";

/** How long the changes of a mesh must pause before its map is looked for again. */
export const MAP_REFRESH_MS = 150;

/** What the surface field is to be instead. */
export interface FieldChange {
  readonly mode?: SurfaceFieldMode;
  readonly mesh?: MeshHandle;
  /** What a distance is measured to. */
  readonly target?: MeshHandle;
}

interface FoundMap {
  readonly report: InspectMapReport;
  /** The colours that show it. */
  readonly colours: SurfaceFieldOverlayData;
  readonly ask: MapAsk;
}

export interface InspectMapsState {
  readonly settings: InspectMapSettings;
  /** The map found last. */
  readonly map: FoundMap | null;
  /** The engine is looking for a map. */
  readonly busy: boolean;
  /** Why there is no map. */
  readonly error: string | null;
}

/** The settings that only colour what was found. */
const COLOURING: readonly string[] = ["toleranceOn", "tolerance"] satisfies (keyof InspectMapSettings)[];

export class InspectMapsTool extends EditorTool<InspectMapsState> {
  readonly id = "inspectMaps";
  override readonly commands = {
    /** Colours a mesh by a field, over the range of its values or, if it `keepsRange`, the one there is. */
    applyField: this.command({
      label: "Apply Surface Field",
      on: (_state, change: FieldChange = {}, keepsRange: boolean = false) => {
        const field = this.#fieldWith(change);
        return field === null ? null : { ...field, keepsRange };
      },
      undoable: false,
      run: async ({ field, keepsRange }, _state, { signal }) => {
        const { document, store } = this.editor;
        clearSurfaceField(this.editor);
        document.setSurfaceField(field);
        try {
          const found = await applySurfaceField({ store, app: document, state: field, autoRange: !keepsRange });
          const { mesh, field: values } = found;
          if (signal.aborted || document.getSnapshot().surfaceField.mode === "none") {
            // One of its meshes has gone meanwhile.
            clearAppliedSurfaceField(store, document, found);
            return;
          }
          document.setActiveField({ mesh, field: values, target: field.mode === "distance" ? field.target : null });
          document.setLastFieldSummary(found.summary);
          return { value: found };
        } catch (err) {
          clearSurfaceField(this.editor);
          throw err;
        }
      },
    }),
  };
  /** Aborted once another map is looked for, or none. */
  #search = new AbortController();
  /** What is looked for. */
  #sought: InspectMapRequest | null = null;
  /** Looks for the map again once its mesh, or its reference, has stopped changing. */
  readonly #refresh = whenStill(this.editor, MAP_REFRESH_MS, () => this.#lookAgain(), () => this.getSnapshot().busy);
  /** They changed while the tool was closed. */
  #isBehind = false;
  #isWatching = false;
  /** What the bar beside the view was made for last. */
  #bar: { readonly map: FoundMap | null; readonly unit: LengthUnit | null } = { map: null, unit: null };

  constructor(editor: Editor) {
    super(editor, { settings: DEFAULT_INSPECT_MAP_SETTINGS, map: null, busy: false, error: null });
  }

  override onOpen(signal: AbortSignal): void {
    super.onOpen(signal);
    if (this.#isBehind) {
      this.#refresh.schedule();
    }
  }

  override forget(mesh: MeshHandle): void {
    const { map } = this.getSnapshot();
    if (this.#sought !== null && meshesOf(this.#sought).includes(mesh)) {
      this.#endSearch();
    }
    if (map !== null && meshesOf(map.report.request).includes(mesh)) {
      this.#takeOff();
    }
  }

  /** The mesh that the surface field is of, or would be. */
  get fieldItem(): Item | null {
    const { document } = this.editor;
    const { mesh } = document.getSnapshot().surfaceField;
    return (mesh === null ? undefined : document.itemOf(mesh)) ?? this.workItem;
  }

  /** The mesh that a distance is measured to, or would be; `null` without a second one. */
  get fieldTarget(): Item | null {
    const { document } = this.editor;
    const target = this.#otherThan(this.fieldItem?.mesh ?? null, document.getSnapshot().surfaceField.target);
    return target === null ? null : (document.itemOf(target) ?? null);
  }

  /** Takes the field off its mesh; not while a command runs, for one may yet come of that. */
  clearField(): void {
    if (!this.editor.runner.busy) {
      this.clearReport();
      clearSurfaceField(this.editor);
    }
  }

  /** How far (mm) the field looks. It is looked for again. */
  async setFieldLimit(maxDistance: number): Promise<void> {
    this.editor.document.setSurfaceField({ maxDistance: Math.max(0.01, maxDistance) });
    await this.commands.applyField.execute({}, true);
  }

  styleField(change: Partial<Pick<SurfaceFieldState, "map" | "min" | "max">>): void {
    styleSurfaceField(this.editor, change);
  }

  /** Spreads the colours over the values that were found. */
  fitFieldRange(): void {
    const { lastFieldSummary: found } = this.editor.document.getSnapshot();
    if (found !== null) {
      this.styleField({ min: found.min, max: found.max > found.min ? found.max : found.min + 1 });
    }
  }

  /** The map on its mesh; `null` without one, and while other colours show. */
  get shownMap(): InspectMapReport | null {
    const { map } = this.getSnapshot();
    return map !== null && map.colours === this.editor.document.getSnapshot().surfaceFieldValues ? map.report : null;
  }

  /** What a deviation is measured to, or would be; `null` without a second mesh. */
  get reference(): MeshHandle | null {
    const mesh = this.shownMap?.request.mesh ?? this.editor.selectedItem?.mesh ?? null;
    return this.#otherThan(mesh, this.getSnapshot().settings.reference);
  }

  /** Looks for the map of the selected mesh, and shows it. */
  showMap(): void {
    const { selectedItem } = this.editor;
    if (selectedItem === null) {
      this.patch({ error: "Select a mesh to map." });
    } else {
      this.#look(selectedItem.mesh);
    }
  }

  clearMap(): void {
    this.#endSearch();
    this.#takeOff();
  }

  /** Another setting. The map that shows goes along: coloured anew if that will do, or else looked for again. */
  setMap(change: Partial<InspectMapSettings>): void {
    const { settings: before, map } = this.getSnapshot();
    const settings = { ...before, ...change };
    if (settings.metric !== before.metric && change.threshold === undefined) {
      // What is too much by one measure says nothing for another.
      settings.threshold = QUALITY_METRICS.find(({ metric }) => metric === settings.metric)!.threshold;
    }
    this.patch({ settings });
    const { shownMap } = this;
    if (map === null || shownMap === null) {
      return;
    }
    if (Object.keys(change).every((key) => COLOURING.includes(key))) {
      this.#colour(shownMap, map.ask);
    } else {
      this.#look(shownMap.request.mesh);
    }
  }

  /** The field with `change`, and its mesh; `null` where there is none such. */
  #fieldWith(change: FieldChange): { readonly item: Item; readonly field: SurfaceFieldState } | null {
    const { document } = this.editor;
    const { surfaceField } = document.getSnapshot();
    const { mode = surfaceField.mode, mesh, target } = change;
    const item = mesh === undefined ? this.fieldItem : (document.itemOf(mesh) ?? null);
    if (mode === "none" || item === null) {
      return null;
    }
    const other = this.#otherThan(item.mesh, target ?? surfaceField.target);
    if (mode === "distance" && (other === null || (target !== undefined && target !== other))) {
      return null;
    }
    return { item, field: { ...surfaceField, mode, mesh: item.mesh, target: other } };
  }

  /** `picked`, if it is there and not `mesh`, or else the first other mesh. */
  #otherThan(mesh: MeshHandle | null, picked: MeshHandle | null): MeshHandle | null {
    return resolveReference(
      picked,
      mesh,
      this.editor.document.getSnapshot().items.map((item) => item.mesh),
    );
  }

  /** What is shown need not follow its mesh any more: another map comes, or none. */
  #letGo(): void {
    this.#refresh.cancel();
    this.#isBehind = false;
  }

  #takeOff(): void {
    this.#letGo();
    if (this.shownMap !== null) {
      this.editor.document.setSurfaceFieldValues(null);
    }
    this.patch({ map: null });
  }

  /** Nothing is looked for any more: it was found, or there is none, or nobody wants it. */
  #endSearch(): void {
    this.#search.abort();
    this.#sought = null;
    this.patch({ busy: false, error: null });
  }

  #look(mesh: MeshHandle): void {
    const { settings } = this.getSnapshot();
    const up = this.editor.scene.camera.pose()?.up ?? null;
    const direction = resolveBuildDirection(settings.buildFrom, up);
    const request = buildInspectMapRequest(settings, mesh, this.#otherThan(mesh, settings.reference), direction);
    if (request === null) {
      this.patch({ error: "Load a second mesh to measure the deviation against." });
    } else {
      this.#letGo();
      void this.#find(request);
    }
  }

  /** The map that shows once more, or once the tool is opened. */
  #lookAgain(): void {
    const { map } = this.getSnapshot();
    if (map === null || this.shownMap === null) {
      return;
    }
    this.#isBehind = !this.isOn;
    if (this.isOn) {
      void this.#find(map.report.request, map.ask);
    }
  }

  /** Looks for a map; with `shown`, for the one that shows by it, which is no ask of its own. */
  async #find(request: InspectMapRequest, shown?: MapAsk): Promise<void> {
    this.#search.abort();
    const { signal } = (this.#search = new AbortController());
    const ask = shown ?? new MapAsk(this.editor);
    this.#sought = request;
    this.patch({ busy: true, error: null });
    try {
      if (shown === undefined) {
        await ask.makeRoom(signal);
        signal.throwIfAborted();
      }
      const report = await runInspectMap(this.scene, request);
      signal.throwIfAborted();
      if (shown === undefined || this.shownMap !== null) {
        this.#colour(report, ask);
      }
      this.#endSearch();
    } catch (err) {
      if (!signal.aborted) {
        this.#endSearch();
        this.patch({ error: err instanceof Error ? err.message : String(err) });
      }
    }
  }

  /** Shows what was found, unless something else was asked for later. */
  #colour(report: InspectMapReport, ask: MapAsk): void {
    const colours = inspectMapOverlay(report, styleInspectMap(report, this.getSnapshot().settings));
    if (ask.show(colours)) {
      this.patch({ map: { report, colours, ask } });
      this.#watch();
      this.#showBar();
    }
  }

  /** From the first map on, whether the tool is open or not: what changes the mesh of one, and what takes its place. */
  #watch(): void {
    if (this.#isWatching) {
      return;
    }
    this.#isWatching = true;
    const { document, view } = this.editor;
    const stopFollowing = this.scene.onChanges((changes) => {
      const { shownMap } = this;
      if (shownMap !== null && meshesOf(shownMap.request).some((mesh) => surfaceChanged(changes, mesh))) {
        this.#refresh.schedule();
      }
    });
    this.editor.onDispose(stopFollowing);
    for (const store of [document, view]) {
      this.editor.onDispose(store.subscribe(() => this.#showBar()));
    }
  }

  /** The bar beside the view says what the colours of the map mean, for as long as it shows. */
  #showBar(): void {
    const { document, view } = this.editor;
    const { settings, map: found } = this.getSnapshot();
    const map = this.shownMap === null ? null : found;
    const { units: unit } = view.getSnapshot();
    if (map !== this.#bar.map || unit !== this.#bar.unit) {
      this.#bar = { map, unit };
      document.setActiveColorbar(map === null ? null : inspectMapColorbar(map.report, settings, unit));
    }
  }
}
