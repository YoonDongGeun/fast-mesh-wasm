// Undoable commands on the named mesh groups: make one (`createGroup`, `createAnalyzeGroup`),
// add to it, rename it, dissolve it.
import type { MeshHandle } from "fast-mesh-wasm";
import type { NamedGroup } from "../../../shared/domain/groups";
import { applyEdit } from "../../../shared/domain/list-edit";
import type { Item } from "../../document/editor-document";
import { type CommandContext, defineSyncCommand, type SyncEditorCommand } from "../define-command";

interface SceneGroupDeps {
  readonly host: Pick<CommandContext, "store" | "document" | "runner">;
  resolveItems(meshes?: readonly MeshHandle[]): Item[];
}

export interface SceneGroupCommands {
  /** Groups `members` (default: the ticked meshes); a blank name becomes "Group n". */
  readonly createGroup: SyncEditorCommand<[name: string, members?: readonly MeshHandle[]], void>;
  /**
   * Groups two meshes or more to compare them: named after them, coloured by
   * their distance and all shown. Returns the name, once the group is made.
   */
  readonly createAnalyzeGroup: SyncEditorCommand<[members: readonly MeshHandle[]], string | undefined>;
  readonly addToGroup: SyncEditorCommand<[id: number, members: readonly MeshHandle[]], void>;
  readonly renameGroup: SyncEditorCommand<[id: number, name: string], void>;
  /** Dissolves the group; its meshes stay. */
  readonly removeGroup: SyncEditorCommand<[id: number], void>;
}

type Groups = readonly NamedGroup<MeshHandle>[];

function estimateGroupListBytes(groups: Groups): number {
  let bytes = 0;
  for (const g of groups) {
    bytes += 32 + g.name.length * 2 + g.members.length * 8;
  }
  return bytes;
}

const withoutExtension = (name: string): string => name.replace(/\.[^.]+$/, "");

export function createSceneGroupCommands(deps: SceneGroupDeps): SceneGroupCommands {
  const { host, resolveItems } = deps;
  const groups = (): Groups => host.document.getSnapshot().meshGroups;
  const groupOf = (id: number) => groups().find((g) => g.id === id);

  /** Runs `change` of the group list as one edit; it leaves no step when the list stays as it was. */
  const edit = (id: string, label: string, detail: string | undefined, change: () => void): void => {
    host.runner.runSync({ id, label, detail }, (ctx) => {
      let before = groups();
      change();
      let after = groups();
      if (after.length === before.length && after.every((g, k) => g === before[k])) {
        ctx.markNoOp();
        return;
      }
      ctx.recordEntry({
        undo: () => host.document.applyPatch({ meshGroups: applyEdit(groups(), after, before) }),
        // What it changes is read again: an undo asked for before this edit may have been answered only now.
        redo: () => {
          before = groups();
          change();
          after = groups();
        },
        bytes: estimateGroupListBytes(before) + estimateGroupListBytes(after),
      });
    });
  };

  return {
    createGroup: defineSyncCommand({
      id: "scene:create-group",
      label: "Create Group",
      canExecute: (_name, members) =>
        !host.runner.busy && (members ?? host.document.getSnapshot().checks).length > 0,
      execute: (name, members = host.document.getSnapshot().checks) => {
        const id = host.document.newGroupId();
        edit("scene:create-group", "Create Group", name.trim() || undefined, () =>
          host.document.createGroup(name, members, id),
        );
      },
    }),

    createAnalyzeGroup: defineSyncCommand({
      id: "scene:create-analyze-group",
      label: "Create Analyze Group",
      canExecute: (members) => !host.runner.busy && resolveItems(members).length >= 2,
      execute: (members) => {
        const items = resolveItems(members);
        const meshes = items.map((i) => i.mesh);
        const name =
          items.length === 2
            ? items.map((i) => withoutExtension(i.name)).join(" ↔ ")
            : `Analyze (${items.length})`;
        const id = host.document.newGroupId();
        edit("scene:create-analyze-group", "Create Group", name, () => {
          host.document.createAnalyzeGroup(meshes, name, id);
        });
        if (groupOf(id) === undefined) {
          return undefined;
        }
        for (const mesh of meshes) {
          host.store.setDisplay(mesh, { visible: true });
        }
        return name;
      },
    }),

    addToGroup: defineSyncCommand({
      id: "scene:add-to-group",
      label: "Add to Group",
      canExecute: (id, members) => {
        const group = groupOf(id);
        return !host.runner.busy && group !== undefined && members.some((m) => !group.members.includes(m));
      },
      execute: (id, members) =>
        edit("scene:add-to-group", "Add to Group", groupOf(id)?.name, () =>
          host.document.addMembersToGroup(id, members),
        ),
    }),

    renameGroup: defineSyncCommand({
      id: "scene:rename-group",
      label: "Rename Group",
      canExecute: (id, name) => {
        const group = groupOf(id);
        return !host.runner.busy && group !== undefined && name.trim() !== "" && group.name !== name.trim();
      },
      execute: (id, name) =>
        edit("scene:rename-group", "Rename Group", groupOf(id)?.name, () => {
          if (groupOf(id)?.name !== name.trim()) {
            host.document.renameGroup(id, name);
          }
        }),
    }),

    removeGroup: defineSyncCommand({
      id: "scene:remove-group",
      label: "Remove Group",
      canExecute: (id) => !host.runner.busy && groupOf(id) !== undefined,
      execute: (id) =>
        edit("scene:remove-group", "Remove Group", groupOf(id)?.name, () => host.document.removeGroup(id)),
    }),
  };
}
