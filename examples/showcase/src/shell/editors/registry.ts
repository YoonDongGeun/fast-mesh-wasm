// Extensible Editor Registry: allows built-in and future editors ("mesh",
// "voxel", or custom plugins) to register into the top switcher while sharing
// one SceneStore + AppState.
import { type ComponentType, useSyncExternalStore } from "react";
import type { Editor } from "../../editor-core";
import type { Engine } from "../../engine/types";
import type { AppState } from "../../app/state/app-state";
import type { Loader } from "../../io/loader";
import type { PhantomKind } from "../../io/phantom";
import type { SampleKind } from "../../io/vtkjs";
import type { IconName } from "../../shared/ui/Icons";

export type EditorId = "mesh" | "voxel" | (string & {});

/** Host-provided file/sample loading actions injected by the outer app shell. */
export interface EditorFileActions {
  readonly loadFiles: (files: Iterable<File>) => void;
  readonly cancelLoad: (id: number) => void;
  readonly loadPhantom: (kind: PhantomKind) => void;
  readonly loadSample: (kind: SampleKind) => void;
  readonly loadDemo: () => void;
}

/**
 * Slim host props passed to registered editor workspaces and top toolbars.
 * Scene selection, undo/redo, wireframe, gizmo mode, and camera focus/reset
 * are read directly from `useScene()`, `useEditor()`, and `useApp(app, ...)`.
 */
export interface EditorContextProps {
  readonly app: AppState;
  readonly editor: Editor;
  readonly engine: Engine;
  readonly loader: Loader;
  readonly files: EditorFileActions;
  readonly onOpenHelp: () => void;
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
