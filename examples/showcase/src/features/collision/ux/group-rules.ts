// The collision response a named group has of its own, for every pair of its
// members. The editor keeps it, not the panel that shows it: a rule leaves the
// scene with its group, and is back when an undo brings the group back.
import type { CollisionMode, CollisionRule, MeshHandle } from "fast-mesh-wasm";
import type { CommandContext } from "../../../editor-core/commands/define-command";
import { ExternalStore } from "../../../editor-core/state/external-store";
import { buildCollisionRule, collisionRuleSignature } from "./collision-math";

export type GroupRulesHost = Pick<CommandContext, "store" | "document" | "toolState" | "lifetime">;

export interface GroupRulesState {
  /** The groups' own modes, by group id. That of a removed group stays for its way back: no id is used twice. */
  readonly modes: Readonly<Record<number, CollisionMode>>;
}

interface PairRule {
  readonly a: MeshHandle;
  readonly b: MeshHandle;
  readonly rule: CollisionRule;
  readonly signature: string;
}

export class GroupRules extends ExternalStore<GroupRulesState> {
  readonly #host: GroupRulesHost;
  /** The rules set in the scene for the groups, by the ids of the two meshes. */
  #pairs = new Map<string, PairRule>();
  /** What the last {@link #sync} went by. */
  #from: readonly unknown[] = [];

  constructor(host: GroupRulesHost) {
    super({ modes: {} });
    this.#host = host;
    const stops = [host.document.subscribe(this.#sync), host.toolState.subscribe(this.#sync)];
    host.lifetime.addEventListener("abort", () => stops.forEach((stop) => stop()), { once: true });
  }

  /** Gives the group a mode of its own, or the default rule again (`null`). */
  setMode(group: number, mode: CollisionMode | null): void {
    const { [group]: _was, ...others } = this.getSnapshot().modes;
    this.patch({ modes: mode === null ? others : { ...others, [group]: mode } });
    this.#sync();
  }

  /** Brings the scene's pair rules in line with the groups. Where two groups share a pair, the later one rules. */
  readonly #sync = (): void => {
    const { items, meshGroups } = this.#host.document.getSnapshot();
    const { collision } = this.#host.toolState.getSnapshot().wave6;
    const { modes } = this.getSnapshot();
    const from = [items, meshGroups, collision, modes];
    if (from.every((value, k) => value === this.#from[k])) {
      return;
    }
    this.#from = from;
    const pairs = new Map<string, PairRule>();
    for (const { id, members } of meshGroups) {
      if (modes[id] === undefined) {
        continue;
      }
      const rule = buildCollisionRule(collision, { mode: modes[id] });
      const signature = collisionRuleSignature(rule);
      const live = items.filter((i) => members.includes(i.mesh)).sort((x, y) => x.id - y.id);
      live.forEach((a, k) => {
        for (const b of live.slice(k + 1)) {
          pairs.set(`${a.id},${b.id}`, { a: a.mesh, b: b.mesh, rule, signature });
        }
      });
    }
    const { scene } = this.#host.store;
    const inScene = new Set(items.map((i) => i.mesh));
    for (const [key, { a, b }] of this.#pairs) {
      // The rules of a removed mesh went with it.
      if (!pairs.has(key) && inScene.has(a) && inScene.has(b)) {
        void scene.clearCollisionRule?.(a, b);
      }
    }
    for (const [key, { a, b, rule, signature }] of pairs) {
      if (this.#pairs.get(key)?.signature !== signature) {
        scene.setCollisionRule?.(a, b, rule);
      }
    }
    this.#pairs = pairs;
  };
}

const states = new WeakMap<object, GroupRules>();

/** The group rules of `editor`, made on first use. */
export function groupRulesOf(editor: GroupRulesHost): GroupRules {
  let rules = states.get(editor.document);
  if (rules === undefined) {
    rules = new GroupRules(editor);
    states.set(editor.document, rules);
  }
  return rules;
}
