// A mesh that is about to be made, shown in the viewport while its dialog is open.
import type { Vec3 } from "./vec3";

export interface ShapePreview {
  readonly mesh: { readonly positions: Float32Array; readonly indices: Uint32Array };
  readonly centre: Readonly<Vec3>;
  /** Euler XYZ degrees. */
  readonly rotationDeg: Readonly<Vec3>;
}
