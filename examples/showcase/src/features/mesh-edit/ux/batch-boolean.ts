// Thin re-export facade: pure batch boolean planning lives in `engine/ops/batch-boolean-plan.ts`.
export {
  BATCH_BOOLEAN_METHODS,
  BATCH_BOOLEAN_MIN_INPUTS,
  BATCH_BOOLEAN_OPERATIONS,
  batchBlocked,
  batchBooleanTree,
  batchInputs,
  batchOpLabel,
  batchResultName,
  clearMeshOps,
  describeBatchBoolean,
  emptyResultMessage,
  liveTriangleIds,
  localToWorld,
  remapCorners,
  usedVertexIds,
} from "../../../engine/ops/batch-boolean-plan";
