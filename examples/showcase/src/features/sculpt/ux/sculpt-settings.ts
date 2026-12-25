// What all brushes share, by what the panel calls it, and as it is saved.
import type { DyntopoMode } from "fast-mesh-wasm";
import {
  defaultSettings,
  type SculptFilterSettings,
  type SculptMethods,
  type SculptSymmetrySettings,
  type ShowcaseSettings,
} from "../../../shared/ux/settings";

export type Falloff = "linear" | "smooth";

export interface SculptSettings {
  readonly falloff: Falloff;
  /** How the surface is moved, for the brushes that have a choice. Inflate and Deflate share theirs. */
  readonly methods: Readonly<SculptMethods>;
  /** The parts of the surface to leave as they are. */
  readonly filter: Readonly<SculptFilterSettings>;
  /** The planes of the mesh's own coordinates across which a stroke is mirrored. */
  readonly symmetry: Readonly<SculptSymmetrySettings>;
  /** Every dab splits and joins the triangles under it as well (#212). */
  readonly dyntopo: boolean;
  readonly dyntopoMode: DyntopoMode;
  /** How long the edges are to be, as a share of the brush's radius or the mesh's: that is the mode's to say. */
  readonly dyntopoDetail: number;
  /** A stroke splits the triangles that it stretches. */
  readonly splitsLive: boolean;
  /** The end of a stroke evens out all triangles around it. */
  readonly evensOut: boolean;
}

/** Those of the saved settings that all brushes share; the falloff is not saved. */
export function sharedFromSaved(saved: ShowcaseSettings): Omit<SculptSettings, "falloff"> {
  return {
    methods: saved.sculptMethods,
    filter: saved.sculptFilter,
    symmetry: saved.sculptSymmetry,
    dyntopo: saved.sculptDyntopo,
    dyntopoMode: saved.sculptDyntopoMode,
    dyntopoDetail: saved.sculptDyntopoDetail,
    splitsLive: saved.sculptLiveRemesh,
    evensOut: saved.sculptEvenOut,
  };
}

export function sharedToSaved(shared: SculptSettings): Partial<ShowcaseSettings> {
  return {
    sculptMethods: shared.methods,
    sculptFilter: shared.filter,
    sculptSymmetry: shared.symmetry,
    sculptDyntopo: shared.dyntopo,
    sculptDyntopoMode: shared.dyntopoMode,
    sculptDyntopoDetail: shared.dyntopoDetail,
    sculptLiveRemesh: shared.splitsLive,
    sculptEvenOut: shared.evensOut,
  };
}

/** The filter with some of it changed, within what the engine takes. */
export function filterWith(
  filter: SculptSettings["filter"],
  change: Partial<SculptFilterSettings>,
): SculptFilterSettings {
  const { kind, threshold, contrast, maxAngleDeg } = { ...filter, ...change };
  return {
    kind,
    threshold: Math.min(1, Math.max(0, threshold)),
    contrast: Math.min(1, Math.max(0, contrast)),
    maxAngleDeg: maxAngleDeg > 0 ? Math.min(180, maxAngleDeg) : filter.maxAngleDeg,
  };
}

/** The sizes of a brush to pick from: its radius as a share of the mesh's. */
export const SIZE_PRESETS: readonly { readonly name: string; readonly size: number }[] = [
  { name: "S", size: 0.05 },
  { name: "M", size: 0.12 },
  { name: "L", size: 0.25 },
  { name: "XL", size: 0.5 },
];

/** Whether a brush is about as large as a preset: a slider seldom stops right on it. */
export function isAbout(size: number, preset: number): boolean {
  return Math.abs(size - preset) <= preset * 0.08;
}

export const DEFAULT_SCULPT: SculptSettings = { falloff: "smooth", ...sharedFromSaved(defaultSettings()) };

/** What a stroke does to the triangles: nothing but move them, split some, or make them anew as it goes. */
export type MeshMode = "vertex" | "split" | "dyntopo";

export function meshModeOf({ dyntopo, splitsLive, evensOut }: SculptSettings): MeshMode {
  return dyntopo ? "dyntopo" : splitsLive || evensOut ? "split" : "vertex";
}

export const MESH_MODE_NAMES: Readonly<Record<MeshMode, string>> = {
  vertex: "Vertex",
  split: "Split",
  dyntopo: "Dyntopo",
};

/** What picking a mode changes. */
export const MESH_MODE_SETTINGS: Readonly<Record<MeshMode, Partial<SculptSettings>>> = {
  vertex: { dyntopo: false, splitsLive: false, evensOut: false },
  split: { dyntopo: false, splitsLive: true },
  dyntopo: { dyntopo: true },
};
