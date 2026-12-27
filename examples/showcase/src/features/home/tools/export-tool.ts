// Export (#127): files of a mesh, of the section's contours, of the collision
// summary, and a height map of meshes (#267). That one is no command: it may take
// a while, in which others may run, and it can be given up.
import type { MeshHandle } from "fast-mesh-wasm";
import { meshState } from "fast-mesh-wasm/store";
import type { Item } from "../../../editor-core/document/types";
import type { Editor } from "../../../editor-core/editor";
import { EditorTool } from "../../../editor-core/editor-tool";
import { inspect } from "../../../editor-core/state/readouts";
import { readSectionContours } from "../../../engine/ops/create-mesh";
import { downloadMesh, exportFileName, type MeshExportFormat } from "../../../io/export";
import {
  collisionRowsToCsv,
  contoursToDxf,
  contoursToSvg,
  downloadBytes,
  downloadReportText,
  reportFileName,
} from "../../../io/report";
import { buildCollisionRows } from "../ux/collision-rows";
import {
  DEFAULT_HEIGHT_MAP,
  describeFrame,
  exportHeightMap,
  frameOptions,
  frameRange,
  type HeightMapParams,
  type HeightMapView,
  heightMapProblem,
  viewAxes,
} from "../ux/height-map-export";

/** Which meshes a height map shows: the one that is exported, or every visible one. */
export type HeightMapSource = "mesh" | "visible";

const DRAWINGS = {
  dxf: { write: contoursToDxf, mime: "application/dxf" },
  svg: { write: contoursToSvg, mime: "image/svg+xml" },
};

export interface ExportState {
  /** The mesh to export; `null` for the one the panels are about. */
  readonly picked: MeshHandle | null;
  readonly format: MeshExportFormat;
  readonly source: HeightMapSource;
  readonly heightMap: HeightMapParams;
  /** The share of a height map that is made; `null` while none is. */
  readonly progress: number | null;
}

/** What the report of a height map is called. */
export const HEIGHT_MAP = { label: "Export Height Map" };

export class ExportTool extends EditorTool<ExportState> {
  readonly id = "export";
  override readonly commands = {
    mesh: this.command({
      label: "Export Mesh",
      on: () => this.item,
      undoable: false,
      run: async ({ mesh, name }, { format }) => {
        downloadMesh(this.scene, mesh, name, format);
        return { text: exportFileName(name, format) };
      },
    }),
    section: this.command({
      label: "Export Section",
      on: (_state, kind: keyof typeof DRAWINGS) => {
        const { inspectSection: section } = this.editor.document.getSnapshot();
        return section === null ? null : { section, kind };
      },
      undoable: false,
      run: async ({ section, kind }) => {
        const cut = readSectionContours(this.editor.store, this.scene, section.handle, section.plane);
        if (cut === null || cut.contours.length === 0) {
          throw new Error("The section has no contours to export yet.");
        }
        const { write, mime } = DRAWINGS[kind];
        const name = reportFileName("section", kind);
        downloadReportText(write(cut.contours, cut.origin, cut.normal), name, mime);
        return { text: name };
      },
    }),
    collisions: this.command({
      label: "Export Collision Summary",
      on: () => this.editor.document.getSnapshot(),
      undoable: false,
      run: async ({ items, collision }) => {
        const rows = buildCollisionRows(items, collision, inspect.collision, inspect.group);
        if (rows.length === 0) {
          throw new Error("There is no collision summary yet: pick a pair or tick a group first.");
        }
        const name = reportFileName("collision-summary", "csv");
        downloadReportText(collisionRowsToCsv(rows, this.editor.view.getSnapshot().units), name, "text/csv");
        return { text: name };
      },
    }),
  };
  /** Aborted once the height map that is made is given up. */
  #making = new AbortController();

  constructor(editor: Editor) {
    super(editor, { picked: null, format: "stl", source: "mesh", heightMap: DEFAULT_HEIGHT_MAP, progress: null });
  }

  override onClose(): void {
    this.cancelHeightMap();
  }

  override forget(mesh: MeshHandle): void {
    if (this.getSnapshot().picked === mesh) {
      this.patch({ picked: null });
    }
  }

  /** The mesh that is exported. */
  get item(): Item | null {
    const { picked } = this.getSnapshot();
    return (picked === null ? undefined : this.editor.document.itemOf(picked)) ?? this.workItem;
  }

  set(change: Partial<Pick<ExportState, "picked" | "format" | "source">>): void {
    this.patch(change);
  }

  /** Another view has heights of its own: with it goes a range that was set. */
  setHeightMap(change: Partial<HeightMapParams>): void {
    const range = change.view === undefined ? {} : { range: null };
    this.patch({ heightMap: { ...this.getSnapshot().heightMap, ...range, ...change } });
  }

  /** Whether the heights shown are set, beginning with those there are, or are simply those. */
  async setOwnRange(isOwn: boolean): Promise<void> {
    if (!isOwn) {
      this.setHeightMap({ range: null });
      return;
    }
    const { view } = this.getSnapshot().heightMap;
    let range: [number, number] = [0, 1];
    this.clearReport();
    try {
      const meshes = this.#shown().map(({ mesh }) => mesh);
      if (meshes.length > 0) {
        range = frameRange(await this.scene.heightMapFrame(meshes, { ...this.#axes(view), resolution: 2 }));
      }
    } catch (err) {
      this.#sayOfHeightMap(err instanceof Error ? err.message : String(err), true);
    }
    if (this.getSnapshot().heightMap.view === view) {
      this.setHeightMap({ range });
    }
  }

  /** Makes a height map and saves it: an image, and a file that says its scale and place. */
  async saveHeightMap(): Promise<void> {
    const { heightMap, progress } = this.getSnapshot();
    if (progress !== null || heightMapProblem(heightMap) !== null) {
      return;
    }
    const { signal } = (this.#making = new AbortController());
    this.clearReport();
    this.patch({ progress: 0 });
    try {
      const items = this.#shown();
      if (items.length === 0) {
        throw new Error("There is no mesh to show.");
      }
      const map = await exportHeightMap(this.scene, items, frameOptions(heightMap, this.#axes(heightMap.view)), {
        onProgress: (share) => this.patch({ progress: share }),
        signal,
      });
      signal.throwIfAborted();
      downloadBytes(map.png.bytes, map.png.name, "image/png");
      downloadReportText(map.json.text, map.json.name, "application/json");
      const isEmpty = map.seen === 0;
      const frame = describeFrame(map.frame, this.editor.view.getSnapshot().units);
      this.#sayOfHeightMap(isEmpty ? `${frame} · no surface in view` : frame, isEmpty, items);
    } catch (err) {
      if (!signal.aborted) {
        this.#sayOfHeightMap(err instanceof Error ? err.message : String(err), true);
      }
    } finally {
      this.patch({ progress: null });
    }
  }

  cancelHeightMap(): void {
    this.#making.abort();
  }

  /** The meshes that a height map shows. */
  #shown(): readonly Item[] {
    if (this.getSnapshot().source === "mesh") {
      return this.item === null ? [] : [this.item];
    }
    const { document, store } = this.editor;
    const shown = store.getSnapshot();
    return document.getSnapshot().items.filter(({ mesh }) => meshState(shown, mesh).desired.visible);
  }

  #axes(view: HeightMapView) {
    const axes = viewAxes(view, this.editor.scene.camera.pose());
    if (axes === null) {
      throw new Error("There is no camera to look from yet.");
    }
    return axes;
  }

  #sayOfHeightMap(text: string, error: boolean, items: readonly Item[] = []): void {
    const mesh = items.length === 1 ? items[0].mesh : null;
    this.patch({ report: { ...HEIGHT_MAP, text, error, mesh } });
  }
}
