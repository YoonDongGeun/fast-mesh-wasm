// Undoable named mesh group commands (`createGroup`, `renameGroup`, `removeGroup`).
import type { MeshHandle } from "fast-mesh-wasm";
import type { NamedGroup } from "../../../shared/domain/groups";
import { type CommandContext, defineSyncCommand, type SyncEditorCommand } from "../define-command";

interface SceneGroupDeps {
  readonly host: Pick<CommandContext, "document" | "runner">;
}

export interface SceneGroupCommands {
  readonly createGroup: SyncEditorCommand<[name: string, members?: readonly MeshHandle[]], void>;
  readonly renameGroup: SyncEditorCommand<[id: number, name: string], void>;
  readonly removeGroup: SyncEditorCommand<[id: number], void>;
}

function estimateGroupListBytes(groups: readonly NamedGroup<MeshHandle>[]): number {
  let bytes = 0;
  for (const g of groups) {
    bytes += 32 + g.name.length * 2 + g.members.length * 8;
  }
  return bytes;
}

export function createSceneGroupCommands(deps: SceneGroupDeps): SceneGroupCommands {
  const { host } = deps;

  return {
    createGroup: defineSyncCommand({
      id: "scene:create-group",
      label: "Create Group",
      canExecute: (_name, members) => {
        const targets = members ?? host.document.getSnapshot().checks;
        return !host.runner.busy && targets.length > 0;
      },
      execute: (name, members) => {
        host.runner.runSync({ id: "scene:create-group", label: "Create Group" }, (ctx) => {
          const snap = host.document.getSnapshot();
          const targets = members ?? snap.checks;
          if (targets.length === 0) {
            ctx.markNoOp();
            return;
          }
          const before = snap.meshGroups;
          host.document.createGroup(name, targets);
          const after = host.document.getSnapshot().meshGroups;
          if (after === before) {
            ctx.markNoOp();
            return;
          }
          ctx.recordEntry({
            undo: () => host.document.applyPatch({ meshGroups: before }),
            redo: () => host.document.applyPatch({ meshGroups: after }),
            bytes: estimateGroupListBytes(before) + estimateGroupListBytes(after),
          });
        });
      },
    }),

    renameGroup: defineSyncCommand({
      id: "scene:rename-group",
      label: "Rename Group",
      canExecute: (id, name) => {
        const trimmed = name.trim();
        if (host.runner.busy || trimmed.length === 0) {
          return false;
        }
        const group = host.document.getSnapshot().meshGroups.find((g) => g.id === id);
        return group !== undefined && group.name !== trimmed;
      },
      execute: (id, name) => {
        host.runner.runSync({ id: "scene:rename-group", label: "Rename Group" }, (ctx) => {
          const before = host.document.getSnapshot().meshGroups;
          const group = before.find((g) => g.id === id);
          const trimmed = name.trim();
          if (group === undefined || trimmed.length === 0 || group.name === trimmed) {
            ctx.markNoOp();
            return;
          }
          host.document.renameGroup(id, trimmed);
          const after = host.document.getSnapshot().meshGroups;
          if (after === before) {
            ctx.markNoOp();
            return;
          }
          ctx.recordEntry({
            undo: () => host.document.applyPatch({ meshGroups: before }),
            redo: () => host.document.applyPatch({ meshGroups: after }),
            bytes: estimateGroupListBytes(before) + estimateGroupListBytes(after),
          });
        });
      },
    }),

    removeGroup: defineSyncCommand({
      id: "scene:remove-group",
      label: "Remove Group",
      canExecute: (id) => !host.runner.busy && host.document.getSnapshot().meshGroups.some((g) => g.id === id),
      execute: (id) => {
        host.runner.runSync({ id: "scene:remove-group", label: "Remove Group" }, (ctx) => {
          const before = host.document.getSnapshot().meshGroups;
          if (!before.some((g) => g.id === id)) {
            ctx.markNoOp();
            return;
          }
          host.document.removeGroup(id);
          const after = host.document.getSnapshot().meshGroups;
          if (after === before) {
            ctx.markNoOp();
            return;
          }
          ctx.recordEntry({
            undo: () => host.document.applyPatch({ meshGroups: before }),
            redo: () => host.document.applyPatch({ meshGroups: after }),
            bytes: estimateGroupListBytes(before) + estimateGroupListBytes(after),
          });
        });
      },
    }),
  };
}
