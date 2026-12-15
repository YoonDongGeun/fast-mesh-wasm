// Pure numeric formatting helpers shared across inspection, collision, repair, and unit readouts.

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

/** An angle readout: `42.5°`, one decimal. */
export function formatAngle(deg: number): string {
  return `${deg.toFixed(1)}°`;
}

/** Bytes in MB or GB, at least 1 MB. */
export function formatBytes(bytes: number): string {
  const mb = bytes / 2 ** 20;
  return mb < 1024 ? `${Math.max(1, Math.round(mb))} MB` : `${(mb / 1024).toFixed(1)} GB`;
}
