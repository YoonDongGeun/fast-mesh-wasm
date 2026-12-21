// Shared React bridge for binding layered viewport interactions to declared
// `InputGroup` slots on `editor.pointer`.
import type { InputGroup, SlotInteractionHandler } from "fast-mesh-wasm/editor";
import { useEffect, useRef } from "react";
import type { InteractionKind } from "../../editor-core/pointer-router";
import { useViewportRuntime } from "./viewport-runtime";

export interface UseInputSlotOptions {
  /** Only bind while active (default: `true`). */
  readonly active?: boolean;
  /** Mouse tap slop override (retained for API compatibility). */
  readonly tapSlopPx?: number;
  /**
   * When `true`, do not suppress dispatch while `runtime.dragging` is `true`
   * (used by passive observers like `useHoverRay` that guard `move` themselves
   * and must still receive `pointerup`/`pointercancel` even when a bubble-phase
   * gizmo briefly sets `runtime.dragging` during a stationary touch tap).
   */
  readonly ignoreDragGuard?: boolean;
}

/**
 * Binds a `SlotInteractionHandler<InteractionKind>` to a declared slot on an
 * `InputGroup`. Handler callbacks always read the latest closure without
 * re-registering listeners.
 */
export function useInputSlot<TSlot extends string>(
  group: InputGroup<TSlot, InteractionKind>,
  slot: TSlot,
  handler: SlotInteractionHandler<InteractionKind>,
  options: UseInputSlotOptions = {},
): void {
  const { active = true, ignoreDragGuard = false } = options;
  const runtime = useViewportRuntime();
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    if (!active) {
      return;
    }

    const proxy: SlotInteractionHandler<InteractionKind> = {
      ...(handler.id !== undefined ? { id: handler.id } : {}),
      ...(handler.owner !== undefined ? { owner: handler.owner } : {}),
      ...(handler.inheritOwner !== undefined ? { inheritOwner: handler.inheritOwner } : {}),
      ...(handler.locksNavigation !== undefined ? { locksNavigation: handler.locksNavigation } : {}),
      enabled: () => {
        if ((!ignoreDragGuard && runtime.dragging) || runtime.multiTouch) {
          return false;
        }
        return handlerRef.current.enabled?.() ?? true;
      },
      ...(handler.onPointer !== undefined ? { onPointer: (sample, ctx) => handlerRef.current.onPointer?.(sample, ctx) } : {}),
      ...(handler.onTap !== undefined ? { onTap: (sample) => handlerRef.current.onTap?.(sample) } : {}),
      ...(handler.onWheel !== undefined ? { onWheel: (sample) => handlerRef.current.onWheel?.(sample) } : {}),
      ...(handler.onContextMenu !== undefined
        ? { onContextMenu: (sample) => handlerRef.current.onContextMenu?.(sample) }
        : {}),
      ...(handler.onCaptureLost !== undefined
        ? { onCaptureLost: (reason) => handlerRef.current.onCaptureLost?.(reason) }
        : {}),
    };

    return group.bindSlot(slot, proxy);
  }, [active, group, handler.id, handler.inheritOwner, handler.locksNavigation, handler.owner, ignoreDragGuard, runtime, slot]);
}
