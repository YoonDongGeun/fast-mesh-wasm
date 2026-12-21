// Declarative, priority-ordered slot table layered on top of `PointerRouter`.
// Dispatch order is governed strictly by `slots` declaration order rather than
// UI mount order. Zero React, DOM, Three.js, or WebAssembly glue imports.
import type { InteractionHandler, InteractionLayer, PointerRouter } from "./pointer-router.js";

/** Configuration for {@link InputGroup}. */
export interface InputGroupOptions<
  TSlot extends string = string,
  TOwner extends string = string,
> {
  readonly id: string;
  readonly layer: InteractionLayer;
  /** Slots ordered highest-priority first (`slots[0]` runs before `slots[1]`). */
  readonly slots: readonly TSlot[];
  /** Base numeric priority within `layer` (default `0`). Slot `i` receives `basePriority + (slots.length - i)`. */
  readonly basePriority?: number;
  /** Default owner filter applied to slots that do not explicitly override `owner`. */
  readonly owner?: TOwner | null;
}

/** Handler bound to a named slot inside an {@link InputGroup}. */
export type SlotInteractionHandler<TOwner extends string = string> = Omit<
  InteractionHandler<TOwner>,
  "id" | "layer" | "priority"
> & {
  /** Optional explicit handler id (defaults to `${group.id}:${slot}`). */
  readonly id?: string;
  /**
   * Controls fallback when `owner` is omitted (default `true`):
   * - `true`: inherits `group.owner` (which itself is owner-independent if omitted, or idle-only if `null`)
   * - `false`: explicitly registers as owner-independent (omits `owner` on `PointerRouter`) even when `group.owner` is set.
   * When `owner` is explicitly provided on the slot handler (`owner: "sculpt"` or `owner: null` for idle-only),
   * it matches `PointerRouter` semantics 1:1.
   */
  readonly inheritOwner?: boolean;
};

interface AttachedRouter<TOwner extends string> {
  readonly router: PointerRouter<TOwner>;
  refCount: number;
  readonly cleanups: Set<() => void>;
}

interface SlotBinding<TSlot extends string, TOwner extends string> {
  readonly slot: TSlot;
  readonly handler: InteractionHandler<TOwner>;
  readonly routerCleanups: Map<AttachedRouter<TOwner>, () => void>;
  readonly unbind: () => void;
  readonly cleanupSignal?: () => void;
}

/**
 * Declares a fixed, priority-ordered list of named input slots within a
 * `PointerRouter` layer so dispatch priority depends solely on declaration order.
 */
export class InputGroup<
  TSlot extends string = string,
  TOwner extends string = string,
> {
  readonly id: string;
  readonly layer: InteractionLayer;
  readonly basePriority: number;
  readonly owner?: TOwner | null;

  readonly #slots: readonly TSlot[];
  readonly #priorities = new Map<TSlot, number>();
  readonly #bindings = new Map<TSlot, SlotBinding<TSlot, TOwner>>();
  readonly #routers = new Map<PointerRouter<TOwner>, AttachedRouter<TOwner>>();
  #disposed = false;

  constructor(options: InputGroupOptions<TSlot, TOwner>) {
    this.id = options.id;
    this.layer = options.layer;
    this.basePriority = options.basePriority ?? 0;
    this.owner = options.owner;

    const seen = new Set<TSlot>();
    for (const slot of options.slots) {
      if (seen.has(slot)) {
        throw new Error(`InputGroup "${this.id}": duplicate slot "${slot}"`);
      }
      seen.add(slot);
    }

    const frozenSlots = Object.freeze([...options.slots]);
    this.#slots = frozenSlots;
    for (let i = 0; i < frozenSlots.length; i += 1) {
      this.#priorities.set(frozenSlots[i], this.basePriority + (frozenSlots.length - i));
    }
  }

  /** Declared slots in priority order (highest first). */
  get slots(): readonly TSlot[] {
    return this.#slots;
  }

  /** Returns `true` if a concrete handler is currently bound to `slot`. */
  isBound(slot: TSlot): boolean {
    return this.#bindings.has(slot);
  }

  /** Returns the numeric `PointerRouter` priority assigned to `slot`. */
  priorityOf(slot: TSlot): number {
    const priority = this.#priorities.get(slot);
    if (priority === undefined) {
      throw new Error(`InputGroup "${this.id}": unknown slot "${slot}"`);
    }
    return priority;
  }

  /**
   * Binds a concrete handler implementation to a declared `slot`.
   * Throws an Error if `slot` is not in `this.slots`.
   * Replacing an already-bound slot cleanly unregisters the previous binding first.
   * If this group is already attached to one or more `PointerRouter`s, registers immediately.
   * Returns an idempotent unbind function; also auto-unbinds when `signal` aborts.
   */
  bindSlot(
    slot: TSlot,
    handler: SlotInteractionHandler<TOwner>,
    signal?: AbortSignal,
  ): () => void {
    const priority = this.priorityOf(slot);
    if (this.#disposed || signal?.aborted) {
      return () => {};
    }

    while (this.#bindings.has(slot)) {
      this.#bindings.get(slot)!.unbind();
    }
    if (this.#disposed || signal?.aborted) {
      return () => {};
    }

    const resolved = this.#resolveHandler(slot, priority, handler);
    const routerCleanups = new Map<AttachedRouter<TOwner>, () => void>();
    const unbind = () => {
      if (this.#bindings.get(slot) !== binding) {
        return;
      }
      this.#bindings.delete(slot);
      binding.cleanupSignal?.();
      for (const cleanup of [...routerCleanups.values()]) {
        cleanup();
      }
      routerCleanups.clear();
    };
    const binding: SlotBinding<TSlot, TOwner> = {
      slot,
      handler: resolved,
      routerCleanups,
      unbind,
      cleanupSignal: signal ? () => signal.removeEventListener("abort", unbind) : undefined,
    };

    this.#bindings.set(slot, binding);
    for (const attached of this.#routers.values()) {
      routerCleanups.set(attached, attached.router.register(resolved));
    }
    signal?.addEventListener("abort", unbind, { once: true });
    return unbind;
  }

  /**
   * Attaches this group to `router` so all currently bound and future late-bound slots
   * stay registered on `router` until detach, `signal` abort, or `dispose()`.
   */
  attach(router: PointerRouter<TOwner>, signal?: AbortSignal): () => void {
    if (this.#disposed || signal?.aborted) {
      return () => {};
    }
    let attached = this.#routers.get(router);
    if (attached === undefined) {
      attached = {
        router,
        refCount: 0,
        cleanups: new Set(),
      };
      this.#routers.set(router, attached);
      const registered: SlotBinding<TSlot, TOwner>[] = [];
      try {
        for (const slot of this.#slots) {
          const binding = this.#bindings.get(slot);
          if (binding !== undefined) {
            const unregister = router.register(binding.handler);
            binding.routerCleanups.set(attached, unregister);
            registered.push(binding);
          }
        }
      } catch (err) {
        this.#routers.delete(router);
        for (let i = registered.length - 1; i >= 0; i -= 1) {
          const binding = registered[i];
          const unregister = binding.routerCleanups.get(attached);
          if (unregister !== undefined) {
            binding.routerCleanups.delete(attached);
            try {
              unregister();
            } catch {
              // Preserve the original registration error during rollback.
            }
          }
        }
        throw err;
      }
    }
    const entry = attached;
    entry.refCount += 1;
    let active = true;
    const removeSignal = signal ? () => signal.removeEventListener("abort", detach) : undefined;
    const detach = () => {
      if (!active) {
        return;
      }
      active = false;
      if (removeSignal !== undefined) {
        entry.cleanups.delete(removeSignal);
        removeSignal();
      }
      if (this.#routers.get(router) !== entry) {
        return;
      }
      entry.refCount -= 1;
      if (entry.refCount > 0) {
        return;
      }
      this.#routers.delete(router);
      for (const binding of [...this.#bindings.values()]) {
        const unregister = binding.routerCleanups.get(entry);
        if (unregister !== undefined) {
          binding.routerCleanups.delete(entry);
          unregister();
        }
      }
    };
    if (removeSignal !== undefined) {
      entry.cleanups.add(removeSignal);
      signal?.addEventListener("abort", detach, { once: true });
    }
    return detach;
  }

  /** Detaches from all routers and clears all bound slots. */
  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    for (const binding of [...this.#bindings.values()]) {
      binding.unbind();
    }
    for (const attached of [...this.#routers.values()]) {
      for (const cleanup of [...attached.cleanups]) {
        cleanup();
      }
      attached.cleanups.clear();
      attached.refCount = 0;
    }
    this.#routers.clear();
  }

  #resolveHandler(
    slot: TSlot,
    priority: number,
    handler: SlotInteractionHandler<TOwner>,
  ): InteractionHandler<TOwner> {
    const resolvedId = handler.id ?? `${this.id}:${slot}`;
    let resolvedOwner: TOwner | null | undefined;
    if ("owner" in handler && handler.owner !== undefined) {
      resolvedOwner = handler.owner;
    } else if (handler.inheritOwner === false) {
      resolvedOwner = undefined;
    } else {
      resolvedOwner = this.owner;
    }
    const { inheritOwner: _inheritOwner, owner: _owner, id: _id, ...rest } = handler;
    return resolvedOwner === undefined
      ? { ...rest, id: resolvedId, layer: this.layer, priority }
      : { ...rest, id: resolvedId, layer: this.layer, priority, owner: resolvedOwner };
  }
}
