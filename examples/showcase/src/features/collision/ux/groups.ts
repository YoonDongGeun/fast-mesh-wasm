// Thin re-export facade: pure group transitions live in `shared/domain/groups.ts`.
export {
  addMembersToGroup,
  createGroup,
  dropMember,
  liveMembers,
  type NamedGroup,
  removeGroup,
  renameGroup,
  restoreMember,
  setColored,
  toggleCheck,
} from "../../../shared/domain/groups";
