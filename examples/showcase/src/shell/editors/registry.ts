// Extensible Editor Registry: allows built-in and future editors ("mesh",
// "voxel", or custom plugins) to register into the top switcher while sharing
// one SceneStore + AppState.
import { type ComponentType, useSyncExternalStore } from "react";
import type { MeshHandle } from "fast-mesh-wasm";
import type { Engine, FocusRequest } from "../../app/App";
import type { AppState } from "../../app/state/app-state";
import type { Loader } from "../../io/loader";
import type { PhantomKind } from "../../io/phantom";
import type { SampleKind } from "../../io/vtkjs";
import type { IconName } from "../../shared/ui/Icons";
import type { GizmoMode } from "../../viewport/ui/Viewport";

export type EditorId = "mesh" | "voxel" | (string & {});

export interface EditorContextProps {
  app: AppState;
  engine: Engine;
  loader: Loader;
  mode: GizmoMode;
  selection: MeshHandle | null;
  canUndo: boolean;
  canRedo: boolean;
  wireframe: boolean;
  focus: FocusRequest | null;
  resetView: number;
  onSetMode: (mode: GizmoMode) => void;
  onResetView: () => void;
  onFocus: (
    mesh: MeshHandle | null,
    dir?: readonly [number, number, number],
    box?: { center: readonly [number, number, number]; radius: number },
  ) => void;
  onClearSelection: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onOpenHelp: () => void;
  onLoadFiles: (files: Iterable<File>) => void;
  onCancelLoad: (id: number) => void;
  onLoadPhantom: (kind: PhantomKind) => void;
  onLoadSample: (kind: SampleKind) => void;
  onLoadDemo: () => void;
}

export interface EditorDefinition {
  id: EditorId;
  label: string;
  shortLabel: string;
  icon: IconName;
  description: string;
  order: number;
  Workspace: ComponentType<EditorContextProps>;
  TopTools?: ComponentType<EditorContextProps>;
  /** Optional badge count (e.g. number of volumes loaded in the scene). */
  badgeCount?: (app: AppState) => number;
}

const registry = new Map<EditorId, EditorDefinition>();
const listeners = new Set<() => void>();
let cachedList: readonly EditorDefinition[] = [];

function notify(): void {
  cachedList = [...registry.values()].sort((a, b) => a.order - b.order);
  for (const l of listeners) {
    l();
  }
}

export function registerEditor(def: EditorDefinition): void {
  registry.set(def.id, def);
  notify();
}

export function unregisterEditor(id: EditorId): void {
  if (registry.delete(id)) {
    notify();
  }
}

export function getEditors(): readonly EditorDefinition[] {
  return cachedList;
}

export function getEditor(id: EditorId): EditorDefinition | undefined {
  return registry.get(id);
}

export function clearEditorsForTest(): void {
  registry.clear();
  notify();
}

export function useEditors(): readonly EditorDefinition[] {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    getEditors,
    getEditors,
  );
}
