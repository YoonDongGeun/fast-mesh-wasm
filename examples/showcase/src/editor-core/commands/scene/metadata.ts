// Undoable scene item metadata commands (`rename`, `setLocked`, `setColor`, `setShadingOverride`).
import type { MeshHandle } from "fast-mesh-wasm";
import type { Item } from "../../document/editor-document";
import type { DiagnosticShadingMode } from "../../state/types";
import { type CommandContext, defineSyncCommand, type SyncEditorCommand } from "../define-command";

interface SceneMetadataDeps {
  readonly host: Pick<CommandContext, "document" | "runner">;
  resolveItem(mesh?: MeshHandle): Item | null;
}

export interface SceneMetadataCommands {
  readonly rename: SyncEditorCommand<[name: string, mesh?: MeshHandle], void>;
  readonly setLocked: SyncEditorCommand<[locked: boolean, mesh?: MeshHandle], void>;
  readonly setColor: SyncEditorCommand<[color: number, mesh?: MeshHandle], void>;
  readonly setShadingOverride: SyncEditorCommand<[mode: DiagnosticShadingMode | null, mesh?: MeshHandle], void>;
}

export function createSceneMetadataCommands(deps: SceneMetadataDeps): SceneMetadataCommands {
  const { host, resolveItem } = deps;

  const recordItemChange = <T>(
    id: string,
    label: string,
    target: Item | null,
    unchanged: boolean,
    bytes: number,
    apply: () => void,
    undo: () => void,
    redo: () => void,
  ): void => {
    host.runner.runSync({ id, label, detail: target?.name }, (ctx) => {
      if (target === null || unchanged) {
        ctx.markNoOp();
        return;
      }
      apply();
      ctx.recordEntry({ undo, redo, bytes });
    });
  };

  return {
    rename: defineSyncCommand({
      id: "scene:rename",
      label: "Rename Mesh",
      canExecute: (name, mesh) => {
        if (host.runner.busy) {
          return false;
        }
        const target = resolveItem(mesh);
        const trimmed = name.trim();
        return target !== null && trimmed.length > 0 && trimmed !== target.name;
      },
      execute: (name, mesh) => {
        const target = resolveItem(mesh);
        const trimmed = name.trim();
        if (target === null) {
          recordItemChange("scene:rename", "Rename Mesh", null, true, 0, () => {}, () => {}, () => {});
          return;
        }
        const prev = target.name;
        recordItemChange(
          "scene:rename",
          "Rename Mesh",
          target,
          trimmed.length === 0 || trimmed === prev,
          (prev.length + trimmed.length) * 2 + 16,
          () => host.document.renameMesh(target.mesh, trimmed),
          () => host.document.renameMesh(target.mesh, prev),
          () => host.document.renameMesh(target.mesh, trimmed),
        );
      },
    }),

    setLocked: defineSyncCommand({
      id: "scene:set-locked",
      label: "Lock/Unlock Mesh",
      canExecute: (_locked, mesh) => !host.runner.busy && resolveItem(mesh) !== null,
      execute: (locked, mesh) => {
        const target = resolveItem(mesh);
        const label = locked ? "Lock Mesh" : "Unlock Mesh";
        if (target === null) {
          recordItemChange("scene:set-locked", label, null, true, 0, () => {}, () => {}, () => {});
          return;
        }
        const prev = target.locked;
        recordItemChange(
          "scene:set-locked",
          label,
          target,
          prev === locked,
          16,
          () => host.document.setMeshLocked(target.mesh, locked),
          () => host.document.setMeshLocked(target.mesh, prev),
          () => host.document.setMeshLocked(target.mesh, locked),
        );
      },
    }),

    setColor: defineSyncCommand({
      id: "scene:set-color",
      label: "Change Mesh Color",
      canExecute: (_color, mesh) => !host.runner.busy && resolveItem(mesh) !== null,
      execute: (color, mesh) => {
        const target = resolveItem(mesh);
        if (target === null) {
          recordItemChange("scene:set-color", "Change Mesh Color", null, true, 0, () => {}, () => {}, () => {});
          return;
        }
        const prev = target.color;
        recordItemChange(
          "scene:set-color",
          "Change Mesh Color",
          target,
          prev === color,
          16,
          () => host.document.setItemColor(target.mesh, color),
          () => host.document.setItemColor(target.mesh, prev),
          () => host.document.setItemColor(target.mesh, color),
        );
      },
    }),

    setShadingOverride: defineSyncCommand({
      id: "scene:set-shading-override",
      label: "Change Mesh Shading",
      canExecute: (_mode, mesh) => !host.runner.busy && resolveItem(mesh) !== null,
      execute: (mode, mesh) => {
        const target = resolveItem(mesh);
        if (target === null) {
          recordItemChange(
            "scene:set-shading-override",
            "Change Mesh Shading",
            null,
            true,
            0,
            () => {},
            () => {},
            () => {},
          );
          return;
        }
        const prev = target.shadingOverride;
        recordItemChange(
          "scene:set-shading-override",
          "Change Mesh Shading",
          target,
          prev === mode,
          16,
          () => host.document.setMeshShadingOverride(target.mesh, mode),
          () => host.document.setMeshShadingOverride(target.mesh, prev),
          () => host.document.setMeshShadingOverride(target.mesh, mode),
        );
      },
    }),
  };
}
