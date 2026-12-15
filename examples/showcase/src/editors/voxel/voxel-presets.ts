// Presets and layout modes for the dedicated Voxel / DICOM editor.

export type VoxelLayout = "quad" | "3d" | "slices";

export const ISO_TISSUE_PRESETS = [
  { label: "Skin -200", value: -200 },
  { label: "Soft +40", value: 40 },
  { label: "Vessels +150", value: 150 },
  { label: "Bone +300", value: 300 },
] as const;

export const ANATOMICAL_HU_PRESETS = [
  { id: "bone", label: "Bone", hu: 300, window: 1800, level: 400, swatch: "#f1f5f9", hint: "≥ +300 HU" },
  { id: "teeth", label: "Teeth / Enamel", hu: 1200, window: 2500, level: 1000, swatch: "#fef08a", hint: "≥ +1200 HU" },
  { id: "soft", label: "Soft Tissue", hu: 40, window: 400, level: 40, swatch: "#f472b6", hint: "≥ +40 HU" },
  { id: "skin", label: "Skin", hu: -200, window: 600, level: -100, swatch: "#fdba74", hint: "≥ -200 HU" },
  { id: "airway", label: "Airway", hu: -700, window: 1500, level: -600, swatch: "#38bdf8", hint: "≥ -700 HU" },
] as const;
