import { getEditor, registerEditor } from "../shell/editors/registry";
import { MeshEditorWorkspace } from "./mesh/MeshEditor";
import { MeshTopTools } from "./mesh/MeshToolStrip";
import { VoxelEditorWorkspace, VoxelTopTools } from "./voxel/VoxelEditor";

export function registerBuiltinEditors(): void {
  if (!getEditor("mesh")) {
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
  }

  if (!getEditor("voxel")) {
    registerEditor({
      id: "voxel",
      label: "Voxel / DICOM Editor",
      shortLabel: "Voxel",
      icon: "volume",
      description: "Medical CT/DICOM 2x2 MPR viewer, Window/Level tuning, and surface mesh extraction",
      order: 20,
      Workspace: VoxelEditorWorkspace,
      TopTools: VoxelTopTools,
      badgeCount: (editor) => editor.document.getSnapshot().items.filter((i) => i.volumeId !== null).length,
    });
  }
}
