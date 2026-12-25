// How meshes answer when one is moved into another. The document has the rule
// for all of them; a group or a pair can have a mode of its own, kept here. The
// scene's rules follow from the three, whether or not a panel shows them: a mode
// leaves the scene with its group or its meshes, and is back when they are. A
// locked mesh is neither cut nor pressed, whatever the mode.
import type { CollisionMode, CollisionRule } from "fast-mesh-wasm";
import { ExternalStore } from "fast-mesh-wasm/editor";
import type { CommandContext } from "../../../editor-core/commands/define-command";
import type { Item } from "../../../editor-core/document/types";
import { DEFAULT_COLLISION_RULE } from "../../../shared/domain/collision-rule";
import { worldCenter } from "../../../shared/ux/mesh-center";
import { nudgeOffset, summarizeCollisionStepReport } from "./collision-math";

export type CollisionRulesHost = Pick<CommandContext, "store" | "document" | "runner" | "lifetime">;

export interface CollisionRulesState {
  /** The groups' own modes, by group id. No id is used twice: that of a removed group waits for its way back. */
  readonly groups: Readonly<Record<number, CollisionMode>>;
  /** The pairs' own modes, by the ids of the two items. They come before those of the groups. */
  readonly pairs: Readonly<Record<string, CollisionMode>>;
  /** What the latest nudge did, or why it could not. */
  readonly nudged: { readonly text: string; readonly failed: boolean } | null;
}

/** The label of a nudge, in History and while it runs. */
export const NUDGE = "Nudge B toward A";

interface PairRule {
  readonly a: Item;
  readonly b: Item;
  readonly rule: Readonly<CollisionRule>;
}

const pairKey = (a: Item, b: Item): string => (a.id < b.id ? `${a.id},${b.id}` : `${b.id},${a.id}`);

/**
 * `rule` for two meshes of which one is locked, and so is not the one that
 * moves: as far as it would cut or press that one, the other goes through it.
 * The rule itself if it leaves the mesh that stays in place alone anyway.
 */
function sparingLocked(rule: Readonly<CollisionRule>): Readonly<CollisionRule> {
  const { mode, role } = rule;
  if (role === "movingIsTarget" || (mode !== "cut" && mode !== "softDeform")) {
    return rule;
  }
  return mode === "softDeform" && role === "symmetric"
    ? { ...rule, role: "movingIsTarget" }
    : { ...rule, mode: "passThrough" };
}

function withMode<K extends PropertyKey>(modes: Readonly<Record<K, CollisionMode>>, key: K, mode: CollisionMode | null) {
  const { [key]: _was, ...others } = modes;
  return (mode === null ? others : { ...others, [key]: mode }) as Record<K, CollisionMode>;
}

export class CollisionRules extends ExternalStore<CollisionRulesState> {
  readonly #host: CollisionRulesHost;
  /** What the last {@link #sync} went by, and what the scene has from it. */
  #from: readonly unknown[] = [];
  #rule: Readonly<CollisionRule> = DEFAULT_COLLISION_RULE;
  #pairs = new Map<string, PairRule>();
  /** Of the pairs with a rule those that lost a mesh: it took the rule along, and would bring it back. */
  #parted = new Map<string, PairRule>();

  constructor(host: CollisionRulesHost) {
    super({ groups: {}, pairs: {}, nudged: null });
    this.#host = host;
    host.lifetime.addEventListener("abort", host.document.subscribe(this.#sync), { once: true });
    this.#sync();
  }

  /** Gives the group a mode of its own, or takes it away (`null`). */
  setGroupMode(group: number, mode: CollisionMode | null): void {
    this.patch({ groups: withMode(this.getSnapshot().groups, group, mode) });
    this.#sync();
  }

  /** Gives the pair a mode of its own, or takes it away (`null`). */
  setPairMode(a: Item, b: Item, mode: CollisionMode | null): void {
    this.patch({ pairs: withMode(this.getSnapshot().pairs, pairKey(a, b), mode) });
    this.#sync();
  }

  pairMode(a: Item, b: Item): CollisionMode | undefined {
    return this.getSnapshot().pairs[pairKey(a, b)];
  }

  /** Moves B one step toward A, as far as the rules let it: one edit. They hold what is locked and in its way. */
  async nudge(a: Item, b: Item): Promise<void> {
    const { store, runner } = this.#host;
    this.patch({ nudged: null });
    const onError = (error: unknown) =>
      this.patch({ nudged: { text: error instanceof Error ? error.message : String(error), failed: true } });
    const report = await runner.run({ label: NUDGE, detail: b.name, changes: [b.mesh], onError }, async () => {
      const { scene } = store;
      if (scene.bounds?.(a.mesh) === null || scene.bounds?.(b.mesh) === null) {
        throw new Error("Empty mesh cannot be nudged.");
      }
      const at = scene.placement(b.mesh);
      const step = nudgeOffset(worldCenter(scene, a.mesh), worldCenter(scene, b.mesh));
      const translation = at.translation.map((x, k) => x + step[k]) as [number, number, number];
      return scene.moveWithCollision!(b.mesh, { ...at, translation }, true);
    });
    if (report !== undefined) {
      this.patch({ nudged: { text: summarizeCollisionStepReport(report), failed: false } });
    }
  }

  /** Brings the scene in line with the document and the modes. */
  readonly #sync = (): void => {
    const { items, meshGroups, collisionRule } = this.#host.document.getSnapshot();
    const { groups, pairs } = this.getSnapshot();
    const from = [items, meshGroups, collisionRule, groups, pairs];
    if (from.every((value, k) => value === this.#from[k])) {
      return;
    }
    this.#from = from;
    const { scene } = this.#host.store;
    const byId = new Map(items.map((item) => [String(item.id), item]));
    const rules = new Map<string, PairRule>();
    const add = (a: Item, b: Item, mode: CollisionMode) => {
      const rule = { ...collisionRule, mode };
      rules.set(pairKey(a, b), { a, b, rule: a.locked === b.locked ? rule : sparingLocked(rule) });
    };
    if (sparingLocked(collisionRule) !== collisionRule) {
      const free = items.filter((i) => !i.locked);
      items.filter((i) => i.locked).forEach((a) => free.forEach((b) => add(a, b, collisionRule.mode)));
    }
    // The later group rules where two share a pair, and a pair's own mode over both.
    for (const { id, members } of meshGroups) {
      if (groups[id] !== undefined) {
        const live = items.filter((i) => members.includes(i.mesh));
        live.forEach((a, k) => live.slice(k + 1).forEach((b) => add(a, b, groups[id])));
      }
    }
    for (const [key, mode] of Object.entries(pairs)) {
      const [a, b] = key.split(",").map((id) => byId.get(id));
      if (a !== undefined && b !== undefined) {
        add(a, b, mode);
      }
    }
    const newRule = collisionRule !== this.#rule;
    if (newRule) {
      scene.setDefaultCollisionRule?.(collisionRule);
    }
    const parted = new Map<string, PairRule>();
    for (const [key, pair] of [...this.#parted, ...this.#pairs]) {
      const { a, b } = pair;
      if (!byId.has(String(a.id)) || !byId.has(String(b.id))) {
        parted.set(key, pair);
      } else if (!rules.has(key)) {
        void scene.clearCollisionRule?.(a.mesh, b.mesh);
      }
    }
    for (const [key, { a, b, rule }] of rules) {
      const was = this.#pairs.get(key)?.rule;
      if (newRule || was?.mode !== rule.mode || was.role !== rule.role) {
        scene.setCollisionRule?.(a.mesh, b.mesh, rule);
      }
    }
    this.#rule = collisionRule;
    this.#pairs = rules;
    this.#parted = parted;
  };
}

const states = new WeakMap<object, CollisionRules>();

/** The collision rules of `editor`, made on first use. */
export function collisionRulesOf(editor: CollisionRulesHost): CollisionRules {
  let rules = states.get(editor.document);
  if (rules === undefined) {
    rules = new CollisionRules(editor);
    states.set(editor.document, rules);
  }
  return rules;
}
