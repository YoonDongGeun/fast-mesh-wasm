// Screen-space face selection (#233): the outline dragged over the view, in
// pixels, the shape it is for the engine, in normalized device coordinates, and
// what the engine has to know of the camera.
import type { ScreenSelectOptions, ScreenSelectionShape } from "fast-mesh-wasm";
import type { CameraPose } from "fast-mesh-wasm/editor";

/** A box dragged less than this far (in pixels) counts as a click and gets a small pick pad. */
export const CLICK_DRAG_THRESHOLD_PX = 3;

type PixelRect = Pick<DOMRect, "width" | "height">;

/** From the upper left corner of the view. */
export type Pixel = readonly [number, number];

/** An outline dragged over the view. */
export interface Marquee {
  readonly kind: "box" | "lasso";
  /** Its corners; those of a box in the order of `boxCorners`. */
  readonly points: readonly Pixel[];
}

/** The box between two corners, from the first one around. */
export function boxCorners([x0, y0]: Pixel, [x1, y1]: Pixel): readonly Pixel[] {
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
}

/** Converts canvas-local pixels (origin top left) to normalized device coordinates. */
export function localPointToNdc(x: number, y: number, width: number, height: number): [number, number] {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  return [(x / w) * 2 - 1, 1 - (y / h) * 2];
}

/** The client point in canvas-local pixels, clamped into the canvas. */
export function clientToLocalPixels(
  clientX: number,
  clientY: number,
  rect: Pick<DOMRect, "left" | "top" | "width" | "height">,
): [number, number] {
  return [
    Math.max(0, Math.min(rect.width, clientX - rect.left)),
    Math.max(0, Math.min(rect.height, clientY - rect.top)),
  ];
}

/** The NDC rectangle spanned by two canvas-local corners, grown by `padPx` pixels on every side. */
export function rectShapeFromPixels(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  rect: PixelRect,
  padPx: number,
): ScreenSelectionShape {
  const a = localPointToNdc(Math.min(x0, x1) - padPx, Math.min(y0, y1) - padPx, rect.width, rect.height);
  const b = localPointToNdc(Math.max(x0, x1) + padPx, Math.max(y0, y1) + padPx, rect.width, rect.height);
  return {
    kind: "rect",
    minNdc: [Math.min(a[0], b[0]), Math.min(a[1], b[1])],
    maxNdc: [Math.max(a[0], b[0]), Math.max(a[1], b[1])],
  };
}

/** A finished box drag's shape: a click (under the drag threshold) picks a 4-pixel pad around the point. */
export function boxShapeFromPixels(x0: number, y0: number, x1: number, y1: number, rect: PixelRect): ScreenSelectionShape {
  const pad = Math.hypot(x1 - x0, y1 - y0) < CLICK_DRAG_THRESHOLD_PX ? 4 : 0;
  return rectShapeFromPixels(x0, y0, x1, y1, rect, pad);
}

/** A finished lasso's shape: its polygon, or a 4-pixel pad around the first point when it has fewer than three. */
export function lassoShapeFromPixels(
  points: readonly (readonly [number, number])[],
  rect: PixelRect,
): ScreenSelectionShape {
  return points.length >= 3
    ? {
        kind: "lasso",
        polygonNdc: points.map(([px, py]) => localPointToNdc(px, py, rect.width, rect.height)),
      }
    : rectShapeFromPixels(
        points[0]?.[0] ?? 0,
        points[0]?.[1] ?? 0,
        points[0]?.[0] ?? 0,
        points[0]?.[1] ?? 0,
        rect,
        4,
      );
}

/** What of the view an outline encloses. */
export function marqueeShape({ kind, points }: Marquee, view: PixelRect): ScreenSelectionShape {
  if (kind === "lasso") {
    return lassoShapeFromPixels(points, view);
  }
  const [[x0, y0], , [x1, y1]] = points;
  return boxShapeFromPixels(x0, y0, x1, y1, view);
}

/** What the engine needs of the view to tell which faces are within a shape, and which of them count. */
export function screenSelectOptions(
  camera: CameraPose,
  which: { readonly visibleOnly: boolean; readonly backfaceCull: boolean },
): ScreenSelectOptions {
  return {
    viewProj: camera.viewProjection,
    cameraOrigin: camera.position,
    cameraForward: camera.direction,
    isOrthographic: camera.fov === null,
    visibleOnly: which.visibleOnly,
    rejectBackfaces: which.backfaceCull,
    includeTouching: true,
  };
}
