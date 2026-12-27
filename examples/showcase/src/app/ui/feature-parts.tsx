// The panels, layers and dialogs of the feature chunks (#285), under the names
// they have in their features: the shell uses them as if it had imported them.
// Their stylesheets are small and come with the page's, so that their order in
// the cascade stays and no part shows unstyled.
import { useEditor, useStoreSlice } from "../../editor-core/react";
import type { DialogToolId } from "../../editor-core/tool-catalog";
import { lazyDialog, lazyPanel, lazyPart } from "../../shared/ui/LazyPart";
import { featureChunks } from "../ux/feature-chunks";
import "../../features/build-plate/ui/build-plate.css";
import "../../features/home/ui/create-dialog.css";
import "../../features/home/ui/height-map.css";
import "../../features/mesh-edit/ui/relief-dialog.css";
import "../../features/mesh-edit/ui/text-dialog.css";
import "../../features/polylines/ui/polylines.css";

// ---- Panels (heights: with nothing selected, at the sidebar's default width) ----

export const BuildPlatePanel = lazyPanel(featureChunks.buildPlate, (m) => m.BuildPlatePanel, {
  title: "Build Plate",
  height: 427,
  className: "build-plate-panel",
});
export const ExportPanel = lazyPanel(featureChunks.home, (m) => m.ExportPanel, { title: "Export", height: 320 });
export const SelectPanel = lazyPanel(featureChunks.select, (m) => m.SelectPanel, { title: "Select", height: 822 });
export const DeformPanel = lazyPanel(featureChunks.sculpt, (m) => m.DeformPanel, {
  title: "Free-Form Deformation",
  height: 556,
});
export const SculptPanel = lazyPanel(featureChunks.sculpt, (m) => m.SculptPanel, {
  title: "Sculpt Brushes",
  height: 452,
});
export const ModelingPanel = lazyPanel(featureChunks.meshEdit, (m) => m.ModelingPanel, {
  title: "Modeling & Resampling",
  height: 2844,
});
export const SegmentCutPanel = lazyPanel(featureChunks.meshEdit, (m) => m.SegmentCutPanel, {
  title: "Segment & Cut",
  height: 420,
});
export const RepairPanel = lazyPanel(featureChunks.meshRepair, (m) => m.RepairPanel, { title: "Repair", height: 42 });
export const PointsPanel = lazyPanel(featureChunks.points, (m) => m.PointsPanel, {
  title: "Point Cloud Source",
  height: 595,
});
export const TransformPanel = lazyPanel(featureChunks.transform, (m) => m.TransformPanel, {
  title: "Transform",
  height: 69,
});
export const AlignPanel = lazyPanel(featureChunks.transform, (m) => m.AlignPanel, { title: "Align", height: 181 });
export const CollisionPanel = lazyPanel(featureChunks.collision, (m) => m.CollisionPanel, {
  title: "Collision",
  height: 1008,
});
export const MeasurePanel = lazyPanel(featureChunks.inspect, (m) => m.MeasurePanel, { title: "Measure", height: 60 });
export const SectionPanel = lazyPanel(featureChunks.inspect, (m) => m.SectionPanel, {
  title: "Section & Clip",
  height: 60,
});
export const ColorMapsPanel = lazyPanel(featureChunks.inspect, (m) => m.ColorMapsPanel, {
  title: "Color Maps",
  height: 267,
});
export const MetrologyPanel = lazyPanel(featureChunks.inspect, (m) => m.MetrologyPanel, {
  title: "Metrology",
  height: 490,
});
export const PolylinePanel = lazyPanel(featureChunks.polylines, (m) => m.PolylinePanel, {
  title: "Polylines",
  height: 89,
});

// ---- In the toolbar ----

export const QuickRepairButtons = lazyPart(featureChunks.meshRepair, (m) => m.QuickRepairButtons);

// ---- In the left panel ----

export const ObjectInfoBox = lazyPanel(featureChunks.inspect, (m) => m.ObjectInfoBox, {
  title: "Object info",
  height: 33,
  className: "object-info",
});

// ---- Over the viewport ----

export const HoverTip = lazyPart(featureChunks.collision, (m) => m.HoverTip);
export const FaceSelectionMarquee = lazyPart(featureChunks.select, (m) => m.FaceSelectionMarquee);
export const SculptMenu = lazyPart(featureChunks.sculpt, (m) => m.SculptMenu);
export const ViewportSelectionBar = lazyPart(featureChunks.select, (m) => m.ViewportSelectionBar);

/** A dialog shows while its tool is open. */
const useDialogOf = (tool: DialogToolId) => () => {
  const editor = useEditor();
  return { open: useStoreSlice(editor.toolbox, (s) => s.tool === tool), close: () => editor.closeTool() };
};

export const CreatePrimitiveDialog = lazyDialog(featureChunks.home, (m) => m.CreatePrimitiveDialog, {
  title: "Create shape",
  useOpen: useDialogOf("create"),
});
export const TextDialog = lazyDialog(featureChunks.meshEdit, (m) => m.TextDialog, {
  title: "Text",
  useOpen: useDialogOf("text"),
});
export const ReliefDialog = lazyDialog(featureChunks.meshEdit, (m) => m.ReliefDialog, {
  title: "Image to relief",
  useOpen: useDialogOf("relief"),
});

// ---- In the viewport ----

export const AlignToolsLayer = lazyPart(featureChunks.transform, (m) => m.AlignToolsLayer);
export const BuildPlateLayer = lazyPart(featureChunks.buildPlate, (m) => m.BuildPlateLayer);
export const CreatePreviewLayer = lazyPart(featureChunks.home, (m) => m.CreatePreviewLayer);
export const DeformHandlesLayer = lazyPart(featureChunks.sculpt, (m) => m.DeformHandlesLayer);
export const FaceSelectionLayer = lazyPart(featureChunks.select, (m) => m.FaceSelectionLayer);
export const InspectLayers = lazyPart(featureChunks.inspect, (m) => m.InspectLayers);
export const LatticePreviewLayer = lazyPart(featureChunks.meshEdit, (m) => m.LatticePreviewLayer);
export const LatticeSeeThrough = lazyPart(featureChunks.meshEdit, (m) => m.LatticeSeeThrough);
export const MetrologyOverlaysLayer = lazyPart(featureChunks.points, (m) => m.MetrologyOverlaysLayer);
export const PlacementPicksLayer = lazyPart(featureChunks.transform, (m) => m.PlacementPicksLayer);
export const PlaneCutPreviewLayer = lazyPart(featureChunks.meshEdit, (m) => m.PlaneCutPreviewLayer);
export const PolylineLayer = lazyPart(featureChunks.polylines, (m) => m.PolylineLayer);
export const ReliefPreviewLayer = lazyPart(featureChunks.meshEdit, (m) => m.ReliefPreviewLayer);
export const SculptLayer = lazyPart(featureChunks.sculpt, (m) => m.SculptLayer);
export const SculptMaskOverlay = lazyPart(featureChunks.sculpt, (m) => m.SculptMaskOverlay);
export const SegmentCutLayer = lazyPart(featureChunks.meshEdit, (m) => m.SegmentCutLayer);
export const SurfaceClickLayer = lazyPart(featureChunks.meshEdit, (m) => m.SurfaceClickLayer);
export const SurfacePathLayer = lazyPart(featureChunks.inspect, (m) => m.SurfacePathLayer);
export const TextPreviewLayer = lazyPart(featureChunks.meshEdit, (m) => m.TextPreviewLayer);
