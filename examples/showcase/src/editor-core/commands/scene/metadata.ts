// Undoable scene item metadata commands (`rename`, `setLocked`, `setColor`, `setShadingOverride`).
import type { MeshHandle } from "fast-mesh-wasm";
import type { Item } from "../../document/editor-document";
import type { DiagnosticShadingMode } from "../../state/types";
import { type CommandContext, defineSyncCommand, type SyncEditorCommand } from "../define-command";

interface SceneMetadataDeps {
  readonly host: Pick<CommandContext, "document" | "runner">;
  resolveItem(mesh?: MeshHandle): Item | null;
  resolveItems(meshes?: readonly MeshHandle[]): Item[];
}

export interface SceneMetadataCommands {
  readonly rename: SyncEditorCommand<[name: string, mesh?: MeshHandle], void>;
  /** Locks or unlocks the meshes (default: the selected ones) in one step. */
  readonly setLocked: SyncEditorCommand<[locked: boolean, meshes?: readonly MeshHandle[]], void>;
  readonly setColor: SyncEditorCommand<[color: number, mesh?: MeshHandle], void>;
  readonly setShadingOverride: SyncEditorCommand<[mode: DiagnosticShadingMode | null, mesh?: MeshHandle], void>;
}

export function createSceneMetadataCommands(deps: SceneMetadataDeps): SceneMetadataCommands {
  const { host, resolveItem, resolveItems } = deps;

  /** Sets one value of a mesh as one edit; it leaves no step when the mesh has that value already. */
  const setValue = <T>(
    { id, label, bytes = 16 }: { id: string; label: string; bytes?: number },
    target: Item | null,
    value: T,
    read: (item: Item) => T,
    write: (mesh: MeshHandle, value: T) => void,
  ): void => {
    host.runner.runSync({ id, label, detail: target?.name }, (ctx) => {
      if (target === null || read(target) === value) {
        ctx.markNoOp();
        return;
      }
      const { mesh } = target;
      let before = read(target);
      write(mesh, value);
      ctx.recordEntry({
        undo: () => write(mesh, before),
        // Read again: an undo asked for before this edit may have been answered only now.
        redo: () => {
          before = read(host.document.itemOf(mesh) ?? target);
          write(mesh, value);
        },
        bytes,
      });
    });
  };

  return {
    rename: defineSyncCommand({
      id: "scene:rename",
      label: "Rename Mesh",
      canExecute: (name, mesh) => {
        const target = resolveItem(mesh);
        const trimmed = name.trim();
        return !host.runner.busy && target !== null && trimmed !== "" && trimmed !== target.name;
      },
      execute: (name, mesh) => {
        const target = resolveItem(mesh);
        const value = name.trim() || (target?.name ?? "");
        setValue(
          { id: "scene:rename", label: "Rename Mesh", bytes: ((target?.name.length ?? 0) + value.length) * 2 + 16 },
          target,
          value,
          (item) => item.name,
          (m, v) => host.document.renameMesh(m, v),
        );
      },
    }),

    setLocked: defineSyncCommand({
      id: "scene:set-locked",
      label: "Lock/Unlock Mesh",
      canExecute: (_locked, meshes) => !host.runner.busy && resolveItems(meshes).length > 0,
      execute: (locked, meshes) => {
        const targets = resolveItems(meshes).map((item) => item.mesh);
        const unlike = () =>
          host.document.getSnapshot().items.filter((i) => targets.includes(i.mesh) && i.locked !== locked);
        let changed = unlike();
        if (changed.length === 0) {
          return;
        }
        const verb = locked ? "Lock" : "Unlock";
        const [label, detail] =
          changed.length === 1
            ? [`${verb} Mesh`, changed[0].name]
            : [`${verb} ${changed.length} Meshes`, `${changed.length} items`];
        const set = (on: boolean) => {
          for (const { mesh } of changed) {
            host.document.setMeshLocked(mesh, on);
          }
        };
        host.runner.runSync({ id: "scene:set-locked", label, detail }, (ctx) => {
          set(locked);
          ctx.recordEntry({
            undo: () => set(!locked),
            // Which to lock is read again, as in `setValue`.
            redo: () => {
              changed = unlike();
              set(locked);
            },
            bytes: 16 * changed.length,
          });
        });
      },
    }),

    setColor: defineSyncCommand({
      id: "scene:set-color",
      label: "Change Mesh Color",
      canExecute: (_color, mesh) => !host.runner.busy && resolveItem(mesh) !== null,
      execute: (color, mesh) =>
        setValue(
          { id: "scene:set-color", label: "Change Mesh Color" },
          resolveItem(mesh),
          color,
          (item) => item.color,
          (m, value) => host.document.setItemColor(m, value),
        ),
    }),

    setShadingOverride: defineSyncCommand({
      id: "scene:set-shading-override",
      label: "Change Mesh Shading",
      canExecute: (_mode, mesh) => !host.runner.busy && resolveItem(mesh) !== null,
      execute: (mode, mesh) =>
        setValue(
          { id: "scene:set-shading-override", label: "Change Mesh Shading" },
          resolveItem(mesh),
          mode,
          (item) => item.shadingOverride,
          (m, value) => host.document.setMeshShadingOverride(m, value),
        ),
    }),
  };
}
