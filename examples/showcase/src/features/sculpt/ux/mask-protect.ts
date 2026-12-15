// Facade preserving the public export surface of `features/sculpt/ux/mask-protect.ts`.
export {
  buildMaskLiveCache,
  type MaskLiveCache,
  updateMaskLiveFromRanges,
  updateMaskLiveFromSplits,
} from "./mask-live-cache";
export {
  type LiveMaskSnapshot,
  type MaskLiveScene,
  type MaskLiveStore,
  MaskLiveTracker,
  type MaskPaintState,
} from "./mask-live-tracker";
export { applyMaskPaintStep } from "./mask-paint-step";
export {
  inheritedSplits,
  MASK_SOFT_BAND,
  type MaskField,
  maskEdgeField,
  maskFieldCurrent,
  maskMeetsRemesh,
  protectDab,
  protectMaskedDab,
} from "./mask-protect-math";
