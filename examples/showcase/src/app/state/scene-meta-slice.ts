// Temporary Tasks 3-9 re-export bridge -> editor-core/document/mesh-parking + editor-core/state/editor-workspace.
// Deleted in Task 10.
export {
  addMembersToGroup,
  computeBoundingRadius,
  createAnalyzeGroupInMeta,
  createGroupInMeta,
  createParkedItem,
  detachItemFromCollisionAndGroup,
  dropItemFromMeta,
  ITEM_PALETTE,
  mapItem,
  type ParkedItem,
  registerItemInMeta,
  relistParkedItem,
  removeGroup,
  renameGroup,
  setGroupColoredInMeta,
  setPolylineDisplayInMeta,
  setPolylinesInMeta,
  toggleCheckInMeta,
  updateGroupMemberInMeta,
} from "../../editor-core/document/mesh-parking";
export {
  dropJobInMeta,
  moveHistoryCursorInMeta,
  pushHistoryStepInMeta,
  upsertJobInMeta,
} from "../../editor-core/state/editor-workspace";
