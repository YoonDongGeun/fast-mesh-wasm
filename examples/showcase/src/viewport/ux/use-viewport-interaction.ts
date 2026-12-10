// Shared React bridge for registering layered viewport interactions on
// `editor.pointer` (PointerRouter).
// Inside `<EditorProvider>` (production & full editor tests), handlers attach
// directly to the central `PointerRouter` with zero extra DOM listeners.
// When a hook is mounted standalone in an isolated component test without
// `<EditorProvider>`, a lightweight local `PointerRouter` + `CanvasInputAdapter`
// is spun up for the hook's lifetime so the exact same handler runs identically.
import { useThree } from "@react-three/fiber";
import { type InteractionHandler, PointerRouter } from "fast-mesh-wasm/editor";
import { useEffect, useRef } from "react";
import type { InteractionKind } from "../../editor-core/pointer-router";
import { useOptionalEditor } from "../../editor-core/react";
import { CanvasInputAdapter } from "./canvas-input-adapter";
import { useViewportRuntime } from "./viewport-runtime";

export interface UseViewportInteractionOptions {
  /** Only register while active (default: `true`). */
  readonly active?: boolean;
  /** Mouse tap slop override for standalone fallback adapters. */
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
 * `PointerRouter` (or a standalone local `CanvasInputAdapter` outside `<EditorProvider>`).
 * Handler callbacks always read the latest closure without re-registering listeners.
 */
export function useViewportInteraction(
  handler: InteractionHandler<InteractionKind>,
  options: UseViewportInteractionOptions = {},
): void {
  const { active = true, tapSlopPx, ignoreDragGuard = false } = options;
  const editor = useOptionalEditor();
  const runtime = useViewportRuntime();
  const { camera, gl } = useThree();
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  const cameraRef = useRef(camera);
  cameraRef.current = camera;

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

    if (editor !== null) {
      return editor.pointer.register(proxy);
    }

    // Standalone fallback (isolated hook tests outside `<EditorProvider>`):
    // ignore `owner` gating because there is no AppState-backed owner provider.
    const localRouter = new PointerRouter<InteractionKind>(() => handler.owner ?? null);
    const adapter = new CanvasInputAdapter({
      canvas: gl.domElement,
      getCamera: () => cameraRef.current,
      router: localRouter,
      tapSlopPx,
    });
    const unreg = localRouter.register(proxy);
    return () => {
      unreg();
      adapter.dispose();
      localRouter.dispose();
    };
  }, [active, editor, gl, handler.id, handler.layer, handler.locksNavigation, handler.owner, handler.priority, ignoreDragGuard, runtime, tapSlopPx]);
}
