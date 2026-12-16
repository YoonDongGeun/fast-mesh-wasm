// Thin re-export facade: pure polyline domain model & helpers live in `shared/domain/polyline.ts`.
export {
  curveLength,
  curveReadout,
  curveSegments,
  curvesExtent,
  curvesSphere,
  freshNames,
  makeCurve,
  MAX_POLYLINES_PER_ACTION,
  pointCount,
  POLYLINE_PALETTE,
  type Polyline,
  type PolylineCurve,
  type PolylineDisplay,
  segmentCount,
} from "../../../shared/domain/polyline";
