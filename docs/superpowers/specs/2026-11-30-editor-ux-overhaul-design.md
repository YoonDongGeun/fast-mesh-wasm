# Fast-Mesh Web Editor UX Overhaul Design (Approach A)

**Date:** 2026-11-30  
**Scope:** `examples/showcase`

## 1. Intent & Why
The current showcase UI exposes powerful geometry and medical volume features inside a cluttered 3-column form wall: a ~2,844px permanently expanded `ModelingPanel`, numerous raw `<input type="number">` fields requiring manual typing, and a 290px right-sidebar `VolumePanel` that squeezes 3D volume rendering and three 2D MPR slice canvases into a narrow column.

This overhaul re-architects `examples/showcase` into a clean, viewport-first **MeshInspector-caliber Web Editor** with an extensible **Editor Switcher** separating **Mesh Editor** and **Voxel / DICOM Editor** over one shared live scene.

## 2. Goals, Non-Goals, and Anti-Goals
- **Goals:**
  1. **Extensible Editor Registry (`EditorRegistry`)**: Switch cleanly between `Mesh` and `Voxel / DICOM` editors (and register future editors like CAD or Point Cloud as standalone modules) while sharing one `SceneStore` + `AppState`.
  2. **Viewport-First Mesh Editor**: Slim collapsible Scene Tree on the left, `+ Add / Open` popover for imports/samples/primitives, sleek top editor switcher + category tool strip, floating Viewport HUD, and an **on-demand single-tool right drawer** (hidden by default; displays only 1 active tool at a time).
  3. **Scrubbable & Direct Manipulation (`ScrubInput` + 3D handles)**: Replace raw numeric typing with horizontal pointer-scrub controls, progress fills, quick preset chips, and direct 3D viewport handles (e.g., interactive Plane Cut preview plane & drag handle).
  4. **Dedicated Voxel / DICOM Workspace**: Full 2×2 MPR Quad view (`3D Volume` + `Axial` + `Coronal` + `Sagittal`) with wheel slice navigation, linked crosshairs, custom Window/Level scrubbers, ISO threshold mask preview, and off-main-thread **Extract Mesh to Scene** worker extraction.
- **Non-Goals:**
  - Modifying Rust crates (`crates/*`) or `packages/fast-mesh-wasm` public engine APIs.
  - Adding heavy UI component libraries; rely on React 19, CSS custom properties (Dark & Light themes), and lightweight inline SVG icons (`shared/ui/Icons.tsx`).
- **Anti-Goals:**
  - Stacking unrelated tool forms vertically inside a permanent sidebar.
  - Forcing raw keyboard number entry where dragging, scrubbing, or presets work faster.
  - Disconnecting Voxel data from the Mesh editing scene.

## 3. Architecture Summary
1. **`EditorRegistry` (`src/shell/editors/registry.ts`)**: Plugin registry mapping `EditorId` → `EditorDefinition` (`Workspace`, optional `TopTools`, label, icon, order) backed by `useSyncExternalStore`. Built-in editors register via `registerBuiltinEditors()`.
2. **`ScrubInput` (`src/shared/ui/ScrubInput.tsx`) & `LengthInput`**: Unified scrub-bar + inline-click-to-type numeric control (`Shift` 0.1× precision, `Alt` 10× speed) plus optional quick preset chips, preserving `<input>` compatibility for accessibility and tests.
3. **Voxel Editor (`src/editors/voxel/`)**: `MPR Quad (2×2)`, `3D Volume`, and `2D Slices` layouts, mouse-wheel slicing, custom W/L scrubbers, live ISO threshold slice overlay, and `extractIsosurface` worker command (`parser.worker.ts` + `loader.ts`) adding extracted surface meshes directly into the shared `SceneStore`.
4. **Mesh Editor (`src/editors/mesh/`)**: Slim `SceneTreePanel`, `AddMenuPopover`, `MeshToolStrip`, floating `ViewportHud`, on-demand `ToolDrawer` (filtered single-tool `ModelingPanel` and focused feature panels), and interactive `PlaneCutPreviewLayer` in the 3D viewport.
5. **Boot Flow**: Launches cleanly into the Mesh Editor with demo meshes (unless `?sample`/`?voxel` is requested). Opening DICOM files, sample CTs, or phantoms automatically switches to the Voxel Editor; extracting a surface mesh offers one-click transition back into the Mesh Editor.
