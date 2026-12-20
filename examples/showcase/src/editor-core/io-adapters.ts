// Structural adapters bridging `Editor` domain stores (`document`, `view`,
// `workspace`) to `io/ports.ts` (`LoaderAppPort`, `ProjectAppPort`).
import type { LoaderAppPort, ProjectAppPort } from "../io/ports";
import type { EditorDocument } from "./document/editor-document";
import type { EditorView } from "./state/editor-view";
import type { EditorWorkspace } from "./state/editor-workspace";

export interface IoPortHost {
  readonly document: EditorDocument;
  readonly view: EditorView;
  readonly workspace: EditorWorkspace;
}

/** Adapts `{ document, view, workspace }` (or `Editor`) to `LoaderAppPort`. */
export function createLoaderPort(host: IoPortHost): LoaderAppPort {
  return {
    subscribe: (listener) => {
      const offDoc = host.document.subscribe(listener);
      const offView = host.view.subscribe(listener);
      const offWs = host.workspace.subscribe(listener);
      return () => {
        offDoc();
        offView();
        offWs();
      };
    },
    parkedVolumes: () => host.document.parkedVolumes(),
    getSnapshot: () => {
      const d = host.document.getSnapshot();
      const v = host.view.getSnapshot();
      const w = host.workspace.getSnapshot();
      return {
        items: d.items,
        importScale: v.importScale,
        decimateOnLoad: v.decimateOnLoad,
        jobs: w.jobs,
      };
    },
    setJob: (job) => host.workspace.setJob(job),
    dropJob: (id) => host.workspace.dropJob(id),
    addMesh: (store, loaded, options) => host.document.addMesh(store, loaded, options),
    removeMesh: (store, item, options) => host.document.removeMesh(store, item, options),
  };
}

/** Adapts `{ document, view }` (or `Editor`) to `ProjectAppPort`. */
export function createProjectPort(host: Pick<IoPortHost, "document" | "view">): ProjectAppPort {
  return {
    getSnapshot: () => {
      const d = host.document.getSnapshot();
      const v = host.view.getSnapshot();
      return {
        items: d.items,
        wireframe: v.wireframe,
        edgeSoftness: v.edgeSoftness,
        units: v.units,
        polylines: d.polylines,
      };
    },
    addMesh: (store, loaded, options) => host.document.addMesh(store, loaded, options),
    removeMesh: (store, item, options) => host.document.removeMesh(store, item, options),
    setItemColor: (mesh, color) => host.document.setItemColor(mesh, color),
    setMulti: (multi) => host.document.setMulti(multi),
    setWireframe: (on) => host.view.setWireframe(on),
    setEdgeSoftness: (width) => host.view.setEdgeSoftness(width),
    setProjectUnits: (units) => host.view.setProjectUnits(units),
    resetPolylines: (polylines) => host.document.resetPolylines(polylines),
    newPolylineId: () => host.document.newPolylineId(),
  };
}
