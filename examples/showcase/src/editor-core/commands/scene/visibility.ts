// Non-undoable mesh visibility commands (`toggleVisible`, `isolate`, `showAll`).
import type { MeshHandle } from "fast-mesh-wasm";
import type { Item } from "../../document/editor-document";
import { type CommandContext, defineSyncCommand, type SyncEditorCommand } from "../define-command";

interface SceneVisibilityDeps {
  readonly host: Pick<CommandContext, "store" | "document" | "runner">;
  resolveItem(mesh?: MeshHandle): Item | null;
  resolveItems(meshes?: readonly MeshHandle[]): Item[];
}

export interface SceneVisibilityCommands {
  readonly toggleVisible: SyncEditorCommand<[mesh?: MeshHandle], void>;
  readonly isolate: SyncEditorCommand<[meshes?: readonly MeshHandle[]], void>;
  readonly showAll: SyncEditorCommand<[], void>;
}

export function createSceneVisibilityCommands(deps: SceneVisibilityDeps): SceneVisibilityCommands {
  const { host, resolveItem, resolveItems } = deps;

  return {
    toggleVisible: defineSyncCommand({
      id: "scene:toggle-visible",
      label: "Toggle Visibility",
      canExecute: (mesh) => !host.runner.busy && resolveItem(mesh) !== null,
      execute: (mesh) => {
        host.runner.runSync({ id: "scene:toggle-visible", label: "Toggle Visibility", recordHistory: false }, () => {
          const target = resolveItem(mesh);
          if (target === null) {
            return;
          }
          const visible = host.store.getSnapshot().meshes.get(target.mesh)?.desired.visible ?? true;
          host.store.setDisplay(target.mesh, { visible: !visible });
        });
      },
    }),

    isolate: defineSyncCommand({
      id: "scene:isolate",
      label: "Isolate Selection",
      canExecute: (meshes) => !host.runner.busy && resolveItems(meshes).length > 0,
      execute: (meshes) => {
        host.runner.runSync({ id: "scene:isolate", label: "Isolate Selection", recordHistory: false }, () => {
          const targets = resolveItems(meshes);
          if (targets.length === 0) {
            return;
          }
          const keep = new Set(targets.map((i) => i.mesh));
          for (const item of host.document.getSnapshot().items) {
            host.store.setDisplay(item.mesh, { visible: keep.has(item.mesh) });
          }
        });
      },
    }),

    showAll: defineSyncCommand({
      id: "scene:show-all",
      label: "Show All Meshes",
      canExecute: () => !host.runner.busy && host.document.getSnapshot().items.length > 0,
      execute: () => {
        host.runner.runSync({ id: "scene:show-all", label: "Show All Meshes", recordHistory: false }, () => {
          for (const item of host.document.getSnapshot().items) {
            host.store.setDisplay(item.mesh, { visible: true });
          }
        });
      },
    }),
  };
}
