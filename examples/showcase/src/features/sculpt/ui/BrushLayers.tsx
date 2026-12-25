// What the sculpt tool shows in the viewport: its cursor, and the tint of the
// mask on its mesh. The tool takes the pointer; this draws.
import { useFrame } from "@react-three/fiber";
import type { MeshBinding } from "fast-mesh-wasm/three";
import { useLayoutEffect, useRef } from "react";
import type { Item } from "../../../editor-core/document/types";
import { useDocument, useSubTool, useTool } from "../../../editor-core/react";
import { inspect } from "../../../editor-core/state/readouts";
import { useViewportRuntime } from "../../../viewport/ux/viewport-runtime";
import { SculptTool } from "../tools/sculpt-tool";
import {
  disposeBrushCursor,
  makeBrushCursor,
  placeBrushCursor,
  setBrushDirection,
  setBrushDyntopoIndicator,
} from "./brush-cursor";
import { MaskOverlay } from "./mask-overlay";

/**
 * The mask's tint on its mesh, while a brush or the mask is on and it is not
 * hidden. A child of the bound mesh, so it hides with it; the frame loop follows
 * the mask and the mesh's triangles (a remesh, an undo), at most one build per frame.
 */
export function SculptMaskOverlay(props: { item: Item; bound: MeshBinding | null }) {
  const { item, bound } = props;
  const masked = useDocument((s) => (s.sculptMask?.mesh === item.mesh ? s.sculptMask.vertices : null));
  const isSculpting = useSubTool("sculpt") !== null;
  const shown = useDocument((s) => s.sculptMaskShown);
  const on = isSculpting && shown && masked !== null;
  const object = bound?.object ?? null;
  const overlayRef = useRef<MaskOverlay | null>(null);
  useLayoutEffect(() => {
    if (!on || object === null) {
      return;
    }
    const created = new MaskOverlay(object);
    overlayRef.current = created;
    return () => {
      overlayRef.current = null;
      created.dispose();
      inspect.sculpt.maskOverlay.triangles = 0;
    };
  }, [on, object]);
  useFrame(() => {
    const overlay = overlayRef.current;
    if (overlay === null || masked === null) {
      return;
    }
    const start = performance.now();
    if (overlay.sync(masked)) {
      const stats = inspect.sculpt.maskOverlay;
      stats.lastMs = performance.now() - start;
      stats.maxMs = Math.max(stats.maxMs, stats.lastMs);
      stats.builds++;
      stats.triangles = overlay.triangles;
    }
  });
  return null;
}

const BRUSH_COLOR = 0xffd166;
const MASK_COLOR = 0x6ea8d9;

/** The brush or the mask that is on, on the surface under the pointer: how large it is, and which way it goes. */
export function SculptLayer() {
  const on = useSubTool("sculpt");
  return on === null ? null : <BrushCursor color={on === "mask" ? MASK_COLOR : BRUSH_COLOR} />;
}

/** It follows the pointer without React, as a child of the mesh that it is on. */
function BrushCursor({ color }: { color: number }) {
  const { cursor } = useTool(SculptTool);
  const { bindings } = useViewportRuntime();
  useLayoutEffect(() => {
    const drawn = makeBrushCursor(color);
    const follow = () => {
      const at = cursor.get();
      const object = at === null ? undefined : bindings.get(at.mesh)?.object;
      if (at === null || object === undefined) {
        drawn.visible = false;
        return;
      }
      if (drawn.parent !== object) {
        object.add(drawn);
      }
      placeBrushCursor(drawn, at.point, at.normal, at.radius);
      setBrushDirection(drawn, at.way);
      setBrushDyntopoIndicator(drawn, at.detail);
    };
    follow();
    const off = cursor.subscribe(follow);
    return () => {
      off();
      disposeBrushCursor(drawn);
    };
  }, [bindings, color, cursor]);
  return null;
}
