// Thin backward-compatibility facade: pure repair analysis summaries and report formatting
// live in `shared/domain/repair-metrics.ts`.
export {
  type AnalysisSummary,
  AUTO_REPAIR_PRESET_LABELS,
  autoRepairNote,
  buildPresetAutoRepairRequest,
  describeJoin,
  describeReport,
  formatPresetAutoRepairReport,
  overlayIssueCounts,
  plural,
  type PresetRepairSettings,
  SELF_INTERSECTION_MODE_LABELS,
  summarize,
} from "../../../shared/domain/repair-metrics";
