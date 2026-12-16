// Thin re-export facade: pure build-plate model & helpers live in `shared/domain/build-plate.ts`.
export {
  type BuildPlate,
  DEFAULT_BUILD_PLATE,
  depthAxisName,
  parseBuildPlate,
  type PlateAxes,
  plateAxes,
  plateHasSize,
  plateProblem,
} from "../../../shared/domain/build-plate";
