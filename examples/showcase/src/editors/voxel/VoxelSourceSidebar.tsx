// Left sidebar listing loaded CT/DICOM series, quick sample/phantom buttons, and extracted scene meshes.
import type { Item } from "../../editor-core/state/types";
import { PHANTOM_NAMES, type PhantomKind } from "../../io/phantom";
import { SAMPLE_NAMES, type SampleKind } from "../../io/vtkjs";
import { Icon } from "../../shared/ui/Icons";

export interface VoxelSourceSidebarProps {
  volumes: readonly Item[];
  meshItems: readonly Item[];
  activeVolumeItem: Item | null;
  onOpenFile: () => void;
  onSelectVolume: (mesh: Item["mesh"]) => void;
  onLoadSample: (kind: SampleKind) => void;
  onLoadPhantom: (kind: PhantomKind) => void;
  onOpenMesh: (mesh: Item["mesh"]) => void;
}

export function VoxelSourceSidebar(props: VoxelSourceSidebarProps) {
  const {
    volumes,
    meshItems,
    activeVolumeItem,
    onOpenFile,
    onSelectVolume,
    onLoadSample,
    onLoadPhantom,
    onOpenMesh,
  } = props;

  return (
    <aside className="voxel-left" aria-label="Volumes and extracted meshes">
      <div className="voxel-left-head">
        <h2>Volumes</h2>
        <button
          type="button"
          className="small"
          data-action="voxel-open-dicom"
          onClick={onOpenFile}
          title="Load DICOM series"
        >
          <Icon name="plus" size={13} /> Add
        </button>
      </div>
      <div className="voxel-left-body">
        <div>
          <p className="voxel-section-title">Loaded Series ({volumes.length})</p>
          {volumes.length === 0 ? (
            <p className="muted small">No DICOM or CT volumes loaded.</p>
          ) : (
            <ul className="voxel-source-list">
              {volumes.map((v) => (
                <li key={v.id}>
                  <button
                    type="button"
                    className="voxel-source-item"
                    data-voxel-source={v.name}
                    aria-pressed={activeVolumeItem?.id === v.id}
                    onClick={() => onSelectVolume(v.mesh)}
                  >
                    <Icon name="volume" size={14} />
                    <span className="voxel-source-name" title={v.name}>
                      {v.name}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div>
          <p className="voxel-section-title">Quick Samples</p>
          <div className="voxel-chip-row">
            {(Object.keys(SAMPLE_NAMES) as SampleKind[]).map((kind) => (
              <button key={kind} type="button" data-action={`voxel-sample-${kind}`} onClick={() => onLoadSample(kind)}>
                {SAMPLE_NAMES[kind]}
              </button>
            ))}
            {(Object.keys(PHANTOM_NAMES) as PhantomKind[]).map((kind) => (
              <button key={kind} type="button" data-action={`voxel-phantom-${kind}`} onClick={() => onLoadPhantom(kind)}>
                {PHANTOM_NAMES[kind]}
              </button>
            ))}
          </div>
        </div>

        <div>
          <p className="voxel-section-title">Scene Meshes ({meshItems.length})</p>
          {meshItems.length === 0 ? (
            <p className="muted small">Extract an isosurface from a volume to edit it in the Mesh Editor.</p>
          ) : (
            <ul className="voxel-extracted-list">
              {meshItems.map((m) => (
                <li key={m.id} className="voxel-extracted-item">
                  <span className="voxel-source-name" title={m.name}>
                    {m.name}
                  </span>
                  <button
                    type="button"
                    className="small"
                    data-action="voxel-open-mesh"
                    onClick={() => onOpenMesh(m.mesh)}
                  >
                    Edit →
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </aside>
  );
}
