// Headless scene metadata, mesh lifecycle, group, and visibility commands backed by
// `CommandRunner` and the unified WASM `SceneStore` undo timeline (`recordEntry` + steps).
import type { MeshHandle } from "fast-mesh-wasm";
import type { CommandRunner, EditorCommand } from "fast-mesh-wasm/editor";
import type { SceneStore } from "fast-mesh-wasm/store";
import type { AppState, DiagnosticShadingMode, Item } from "../../app/state/app-state";
import { duplicateMesh, type MirrorAxis, mirrorMesh, type MirrorPlane } from "../../engine/workbench-ops";
import type { NamedGroup } from "../../shared/domain/groups";
import { liveVertexIds } from "../../shared/domain/mesh-verts";

/** Narrow structural host satisfied by `Editor` (avoids circular runtime/type imports). */
export interface SceneCommandHost {
  readonly store: SceneStore;
  readonly state: AppState;
  readonly runner: CommandRunner;
  readonly selectedMesh: MeshHandle | null;
  readonly selectedItem: Item | null;
  readonly selectedItems: readonly Item[];
  select(mesh: MeshHandle | null, additive?: boolean): void;
}

function estimateGroupListBytes(groups: readonly NamedGroup<MeshHandle>[]): number {
  let bytes = 0;
  for (const g of groups) {
    bytes += 32 + g.name.length * 2 + g.members.length * 8;
  }
  return bytes;
}

/** Synchronous specialization of `EditorCommand`, strictly assignable to `EditorCommand`. */
export interface SyncEditorCommand<TArgs extends readonly unknown[] = [], TResult = void>
  extends EditorCommand<TArgs, TResult> {
  execute(...args: TArgs): TResult;
}

/** Asynchronous specialization of `EditorCommand`, strictly assignable to `EditorCommand`. */
export interface AsyncEditorCommand<TArgs extends readonly unknown[] = [], TResult = void>
  extends EditorCommand<TArgs, TResult> {
  execute(...args: TArgs): Promise<TResult>;
}

/**
 * Domain command module for scene-level metadata, duplicate/mirror/remove,
 * named mesh groups, and non-undoable visibility actions.
 */
export class SceneCommands {
  readonly #host: SceneCommandHost;

  readonly rename: SyncEditorCommand<[name: string, mesh?: MeshHandle], void>;
  readonly setLocked: SyncEditorCommand<[locked: boolean, mesh?: MeshHandle], void>;
  readonly setColor: SyncEditorCommand<[color: number, mesh?: MeshHandle], void>;
  readonly setShadingOverride: SyncEditorCommand<[mode: DiagnosticShadingMode | null, mesh?: MeshHandle], void>;
  readonly duplicate: SyncEditorCommand<[mesh?: MeshHandle], Item | undefined>;
  readonly mirror: AsyncEditorCommand<[across: MirrorAxis | MirrorPlane, mesh?: MeshHandle], boolean | undefined>;
  readonly remove: SyncEditorCommand<[meshes?: readonly MeshHandle[]], void>;
  readonly createGroup: SyncEditorCommand<[name: string, members?: readonly MeshHandle[]], void>;
  readonly renameGroup: SyncEditorCommand<[id: number, name: string], void>;
  readonly removeGroup: SyncEditorCommand<[id: number], void>;
  readonly toggleVisible: SyncEditorCommand<[mesh?: MeshHandle], void>;
  readonly isolate: SyncEditorCommand<[meshes?: readonly MeshHandle[]], void>;
  readonly showAll: SyncEditorCommand<[], void>;

  constructor(host: SceneCommandHost) {
    this.#host = host;

    this.rename = {
      id: "scene:rename",
      label: "Rename Mesh",
      canExecute: (name, mesh) => {
        if (this.#host.runner.busy) {
          return false;
        }
        const target = this.#resolveItem(mesh);
        const trimmed = name.trim();
        return target !== null && trimmed.length > 0 && trimmed !== target.name;
      },
      execute: (name, mesh) => {
        const target = this.#resolveItem(mesh);
        this.#host.runner.runSync(
          { id: "scene:rename", label: "Rename Mesh", detail: target?.name },
          (ctx) => {
            const trimmed = name.trim();
            if (target === null || trimmed.length === 0 || trimmed === target.name) {
              ctx.markNoOp();
              return;
            }
            const prevName = target.name;
            this.#host.state.scene.renameMesh(target.mesh, trimmed);
            ctx.recordEntry({
              undo: () => this.#host.state.scene.renameMesh(target.mesh, prevName),
              redo: () => this.#host.state.scene.renameMesh(target.mesh, trimmed),
              bytes: (prevName.length + trimmed.length) * 2 + 16,
            });
          },
        );
      },
    };

    this.setLocked = {
      id: "scene:set-locked",
      label: "Lock/Unlock Mesh",
      canExecute: (_locked, mesh) => !this.#host.runner.busy && this.#resolveItem(mesh) !== null,
      execute: (locked, mesh) => {
        const target = this.#resolveItem(mesh);
        this.#host.runner.runSync(
          {
            id: "scene:set-locked",
            label: locked ? "Lock Mesh" : "Unlock Mesh",
            detail: target?.name,
          },
          (ctx) => {
            if (target === null || target.locked === locked) {
              ctx.markNoOp();
              return;
            }
            const prev = target.locked;
            this.#host.state.scene.setMeshLocked(target.mesh, locked);
            ctx.recordEntry({
              undo: () => this.#host.state.scene.setMeshLocked(target.mesh, prev),
              redo: () => this.#host.state.scene.setMeshLocked(target.mesh, locked),
              bytes: 16,
            });
          },
        );
      },
    };

    this.setColor = {
      id: "scene:set-color",
      label: "Change Mesh Color",
      canExecute: (_color, mesh) => !this.#host.runner.busy && this.#resolveItem(mesh) !== null,
      execute: (color, mesh) => {
        const target = this.#resolveItem(mesh);
        this.#host.runner.runSync(
          { id: "scene:set-color", label: "Change Mesh Color", detail: target?.name },
          (ctx) => {
            if (target === null || target.color === color) {
              ctx.markNoOp();
              return;
            }
            const prev = target.color;
            this.#host.state.scene.setItemColor(target.mesh, color);
            ctx.recordEntry({
              undo: () => this.#host.state.scene.setItemColor(target.mesh, prev),
              redo: () => this.#host.state.scene.setItemColor(target.mesh, color),
              bytes: 16,
            });
          },
        );
      },
    };

    this.setShadingOverride = {
      id: "scene:set-shading-override",
      label: "Change Mesh Shading",
      canExecute: (_mode, mesh) => !this.#host.runner.busy && this.#resolveItem(mesh) !== null,
      execute: (mode, mesh) => {
        const target = this.#resolveItem(mesh);
        this.#host.runner.runSync(
          { id: "scene:set-shading-override", label: "Change Mesh Shading", detail: target?.name },
          (ctx) => {
            if (target === null || target.shadingOverride === mode) {
              ctx.markNoOp();
              return;
            }
            const prev = target.shadingOverride;
            this.#host.state.scene.setMeshShadingOverride(target.mesh, mode);
            ctx.recordEntry({
              undo: () => this.#host.state.scene.setMeshShadingOverride(target.mesh, prev),
              redo: () => this.#host.state.scene.setMeshShadingOverride(target.mesh, mode),
              bytes: 16,
            });
          },
        );
      },
    };

    this.duplicate = {
      id: "scene:duplicate",
      label: "Duplicate Mesh",
      canExecute: (mesh) => !this.#host.runner.busy && this.#resolveItem(mesh) !== null,
      execute: (mesh) => {
        const target = this.#resolveItem(mesh);
        return this.#host.runner.runSync(
          { id: "scene:duplicate", label: "Duplicate Mesh", detail: target?.name },
          (ctx) => {
            if (target === null) {
              ctx.markNoOp();
              return undefined;
            }
            return duplicateMesh(this.#host.store, this.#host.state, target) as Item;
          },
        );
      },
    };

    this.mirror = {
      id: "scene:mirror",
      label: "Mirror Mesh",
      canExecute: (_across, mesh) => {
        const target = this.#resolveItem(mesh);
        return !this.#host.runner.busy && target !== null && !target.locked;
      },
      execute: async (across, mesh) => {
        const target = this.#resolveItem(mesh);
        if (this.#host.runner.busy || target === null || target.locked) {
          return undefined;
        }
        return this.#host.runner.run(
          { id: "scene:mirror", label: "Mirror Mesh", detail: target.name },
          async (ctx) => {
            const views = this.#host.store.scene.views(target.mesh);
            if (liveVertexIds(Math.floor(views.positions().length / 3), views.indices()).length === 0) {
              ctx.markNoOp();
              return undefined;
            }
            await mirrorMesh(this.#host.store, target.mesh, across);
            return ctx.signal.aborted ? undefined : true;
          },
        );
      },
    };

    this.remove = {
      id: "scene:remove",
      label: "Remove Mesh",
      canExecute: (meshes) =>
        !this.#host.runner.busy && this.#resolveItems(meshes).some((item) => !item.locked),
      execute: (meshes) => {
        const unlocked = this.#resolveItems(meshes).filter((item) => !item.locked);
        if (this.#host.runner.busy || unlocked.length === 0) {
          return;
        }
        const label = unlocked.length === 1 ? "Remove Mesh" : `Remove ${unlocked.length} Meshes`;
        const detail = unlocked.length === 1 ? unlocked[0].name : `${unlocked.length} items`;
        this.#host.runner.runSync({ id: "scene:remove", label, detail }, () => {
          for (const item of unlocked) {
            this.#host.state.removeMesh(this.#host.store, item, { undoable: true });
          }
        });
      },
    };

    this.createGroup = {
      id: "scene:create-group",
      label: "Create Group",
      canExecute: (_name, members) => {
        const targets = members ?? this.#host.state.scene.getSnapshot().checks;
        return !this.#host.runner.busy && targets.length > 0;
      },
      execute: (name, members) => {
        this.#host.runner.runSync({ id: "scene:create-group", label: "Create Group" }, (ctx) => {
          const snap = this.#host.state.scene.getSnapshot();
          const targets = members ?? snap.checks;
          if (targets.length === 0) {
            ctx.markNoOp();
            return;
          }
          const before = snap.meshGroups;
          this.#host.state.scene.createGroup(name, targets);
          const after = this.#host.state.scene.getSnapshot().meshGroups;
          if (after === before) {
            ctx.markNoOp();
            return;
          }
          ctx.recordEntry({
            undo: () => this.#host.state.scene.applyPatch({ meshGroups: before }),
            redo: () => this.#host.state.scene.applyPatch({ meshGroups: after }),
            bytes: estimateGroupListBytes(before) + estimateGroupListBytes(after),
          });
        });
      },
    };

    this.renameGroup = {
      id: "scene:rename-group",
      label: "Rename Group",
      canExecute: (id, name) => {
        const trimmed = name.trim();
        if (this.#host.runner.busy || trimmed.length === 0) {
          return false;
        }
        const group = this.#host.state.scene.getSnapshot().meshGroups.find((g) => g.id === id);
        return group !== undefined && group.name !== trimmed;
      },
      execute: (id, name) => {
        this.#host.runner.runSync({ id: "scene:rename-group", label: "Rename Group" }, (ctx) => {
          const before = this.#host.state.scene.getSnapshot().meshGroups;
          const group = before.find((g) => g.id === id);
          const trimmed = name.trim();
          if (group === undefined || trimmed.length === 0 || group.name === trimmed) {
            ctx.markNoOp();
            return;
          }
          this.#host.state.scene.renameGroup(id, trimmed);
          const after = this.#host.state.scene.getSnapshot().meshGroups;
          if (after === before) {
            ctx.markNoOp();
            return;
          }
          ctx.recordEntry({
            undo: () => this.#host.state.scene.applyPatch({ meshGroups: before }),
            redo: () => this.#host.state.scene.applyPatch({ meshGroups: after }),
            bytes: estimateGroupListBytes(before) + estimateGroupListBytes(after),
          });
        });
      },
    };

    this.removeGroup = {
      id: "scene:remove-group",
      label: "Remove Group",
      canExecute: (id) =>
        !this.#host.runner.busy && this.#host.state.scene.getSnapshot().meshGroups.some((g) => g.id === id),
      execute: (id) => {
        this.#host.runner.runSync({ id: "scene:remove-group", label: "Remove Group" }, (ctx) => {
          const before = this.#host.state.scene.getSnapshot().meshGroups;
          if (!before.some((g) => g.id === id)) {
            ctx.markNoOp();
            return;
          }
          this.#host.state.scene.removeGroup(id);
          const after = this.#host.state.scene.getSnapshot().meshGroups;
          if (after === before) {
            ctx.markNoOp();
            return;
          }
          ctx.recordEntry({
            undo: () => this.#host.state.scene.applyPatch({ meshGroups: before }),
            redo: () => this.#host.state.scene.applyPatch({ meshGroups: after }),
            bytes: estimateGroupListBytes(before) + estimateGroupListBytes(after),
          });
        });
      },
    };

    this.toggleVisible = {
      id: "scene:toggle-visible",
      label: "Toggle Visibility",
      canExecute: (mesh) => !this.#host.runner.busy && this.#resolveItem(mesh) !== null,
      execute: (mesh) => {
        this.#host.runner.runSync(
          { id: "scene:toggle-visible", label: "Toggle Visibility", recordHistory: false },
          () => {
            const target = this.#resolveItem(mesh);
            if (target === null) {
              return;
            }
            const visible = this.#host.store.getSnapshot().meshes.get(target.mesh)?.desired.visible ?? true;
            this.#host.store.setDisplay(target.mesh, { visible: !visible });
          },
        );
      },
    };

    this.isolate = {
      id: "scene:isolate",
      label: "Isolate Selection",
      canExecute: (meshes) => !this.#host.runner.busy && this.#resolveItems(meshes).length > 0,
      execute: (meshes) => {
        this.#host.runner.runSync(
          { id: "scene:isolate", label: "Isolate Selection", recordHistory: false },
          () => {
            const targets = this.#resolveItems(meshes);
            if (targets.length === 0) {
              return;
            }
            const keep = new Set(targets.map((i) => i.mesh));
            for (const item of this.#host.state.scene.getSnapshot().items) {
              this.#host.store.setDisplay(item.mesh, { visible: keep.has(item.mesh) });
            }
          },
        );
      },
    };

    this.showAll = {
      id: "scene:show-all",
      label: "Show All Meshes",
      canExecute: () => !this.#host.runner.busy && this.#host.state.scene.getSnapshot().items.length > 0,
      execute: () => {
        this.#host.runner.runSync(
          { id: "scene:show-all", label: "Show All Meshes", recordHistory: false },
          () => {
            for (const item of this.#host.state.scene.getSnapshot().items) {
              this.#host.store.setDisplay(item.mesh, { visible: true });
            }
          },
        );
      },
    };
  }

  #resolveItem(mesh?: MeshHandle): Item | null {
    if (mesh !== undefined) {
      return this.#host.state.scene.getSnapshot().items.find((i) => i.mesh === mesh) ?? null;
    }
    return this.#host.selectedItem;
  }

  #resolveItems(meshes?: readonly MeshHandle[]): Item[] {
    if (meshes === undefined) {
      return [...this.#host.selectedItems];
    }
    if (meshes.length === 0) {
      return [];
    }
    const items = this.#host.state.scene.getSnapshot().items;
    const byMesh = new Map<MeshHandle, Item>();
    for (const item of items) {
      byMesh.set(item.mesh, item);
    }
    const out: Item[] = [];
    const seen = new Set<MeshHandle>();
    for (const handle of meshes) {
      if (seen.has(handle)) {
        continue;
      }
      const item = byMesh.get(handle);
      if (item !== undefined) {
        seen.add(handle);
        out.push(item);
      }
    }
    return out;
  }

  dispose(): void {
    // No persistent subscriptions owned by SceneCommands yet.
  }
}
