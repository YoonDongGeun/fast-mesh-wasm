// Shared React bridge for registering layered viewport interactions on
// `editor.pointer` (PointerRouter).
import { type InteractionHandler } from "fast-mesh-wasm/editor";
import { useEffect, useRef } from "react";
import type { InteractionKind } from "../../editor-core/pointer-router";
import { useEditor } from "../../editor-core/react";
import { useViewportRuntime } from "./viewport-runtime";

export interface UseViewportInteractionOptions {
  /** Only register while active (default: `true`). */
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
 * Registers an `InteractionHandler<InteractionKind>` on the active `Editor`'s
 * `PointerRouter`. Handler callbacks always read the latest closure without
 * re-registering listeners.
 */
export function useViewportInteraction(
  handler: InteractionHandler<InteractionKind>,
  options: UseViewportInteractionOptions = {},
): void {
  const { active = true, ignoreDragGuard = false } = options;
  const editor = useEditor();
  const runtime = useViewportRuntime();
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    if (!active) {
      return;
    }

    const proxy: InteractionHandler<InteractionKind> = {
      id: handler.id,
      layer: handler.layer,
      priority: handler.priority,
      owner: handler.owner,
      locksNavigation: handler.locksNavigation,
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

    return editor.pointer.register(proxy);
  }, [active, editor, handler.id, handler.layer, handler.locksNavigation, handler.owner, handler.priority, ignoreDragGuard, runtime]);
}
