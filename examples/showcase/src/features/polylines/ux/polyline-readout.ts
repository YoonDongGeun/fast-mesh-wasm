// What the polyline panel says of the polylines that the tool works on.
import { plural } from "../../../shared/domain/repair-metrics";
import { formatLength, type LengthUnit } from "../../../shared/ux/units";
import { planarFit } from "./planar";
import { curveLength, curveReadout, pointCount, type Polyline } from "./polyline";

/** Of one: its measures, and whether it lies in a plane. Of several: what they come to together. */
export function describeActive(active: readonly Polyline[], unit: LengthUnit): readonly string[] {
  if (active.length === 0) {
    return [];
  }
  if (active.length > 1) {
    const sum = (measure: (p: Polyline) => number) => active.reduce((total, p) => total + measure(p), 0);
    return [
      [
        plural(active.length, "polyline"),
        `${formatLength(sum(curveLength), unit)} in all`,
        plural(sum(pointCount), "point"),
      ].join(" · "),
      `${active.filter((p) => p.closed).length} closed`,
    ];
  }
  const fit = planarFit(active);
  const plane =
    fit === null || "plane" in fit
      ? "planar"
      : fit.problem === "bent"
        ? `not planar: strays ${formatLength(fit.deviation, unit)} from its plane`
        : "a straight line";
  return [curveReadout(active[0], unit), plane];
}
