// Pure numeric formatting helpers shared across inspection, collision, and unit readouts.

/** A world coordinate with four significant digits, for ruler and query readouts. */
export function formatCoord(v: number): string {
  return Number(v.toPrecision(4)).toString();
}

/** Three significant digits; exponent form below 0.001. */
export function formatDistance(x: number): string {
  if (x === 0) {
    return "0";
  }
  const a = Math.abs(x);
  if (a < 1e-3) {
    const [m, e] = x.toExponential(2).split("e");
    return `${m}e${Number(e)}`;
  }
  return a >= 100 ? x.toFixed(0) : String(Number(x.toPrecision(3)));
}
