import { registerEditor } from "../shell/editors/registry";
import { MeshEditorWorkspace, } from "./mesh/MeshEditor";
import { MeshTopTools } from "./mesh/MeshToolStrip";
import { VoxelEditorWorkspace, VoxelTopTools } from "./voxel/VoxelEditor";

let registered = false;

export function registerBuiltinEditors(): void {
  if (registered) {
    return;
  }
  registered = true;

  registerEditor({
    id: "mesh",
    label: "Mesh Editor",
    shortLabel: "Mesh",
    icon: "cube",
    description: "3D surface mesh repair, editing, sculpting, alignment, and print prep",
    order: 10,
    Workspace: MeshEditorWorkspace,
    TopTools: MeshTopTools,
  });

  registerEditor({
    id: "voxel",
    label: "Voxel / DICOM Editor",
    shortLabel: "Voxel",
    icon: "volume",
    description: "Medical CT/DICOM 2x2 MPR viewer, Window/Level tuning, and surface mesh extraction",
    order: 20,
    Workspace: VoxelEditorWorkspace,
    TopTools: VoxelTopTools,
    badgeCount: (app) => app.getSnapshot().items.filter((i) => i.volumeId !== null).length,
  });
}
