//! Scenes of several editable meshes, built on [`fast_mesh_store`],
//! [`fast_mesh_bvh`] and [`fast_mesh_query`].
//!
//! A [`Scene`] owns meshes, each with a BVH, an [`UpdateMode`] and a
//! [`Placement`] (a rotation, a per-axis scale and a translation into the
//! world). Meshes are addressed by generational [`MeshId`]s: once a mesh is
//! removed, its id is rejected with [`SceneError::UnknownMesh`] for good.
//!
//! - Registry: [`Scene::add_mesh`], [`Scene::remove_mesh`], [`Scene::mesh`]
//!   and [`Scene::ids`] (in index order). Adds with
//!   [`MeshOptions::undoable`] and [`Scene::remove_mesh_undoable`] are undo
//!   steps: undo removes an added mesh again and brings a removed one back
//!   under the same id, with its data and display state
//!   ([`Scene::is_restorable`]).
//! - Placements: [`Scene::placement`] and [`Scene::set_placement`]. A
//!   placement is validated (a proper rotation, a finite positive scale)
//!   and stored exactly as given. World queries, fields and sections all
//!   follow the scale; pair queries run on copies baked into one mesh's
//!   local space (or into the world around a point near it) when a scale is
//!   involved. The answers are those of the world's shapes, to the `f32`
//!   rounding of the meshes' local positions, whatever mix of a mesh's `f64`
//!   origin, pose and scale puts them there and however far from the world
//!   origin that is.
//! - Editing: [`Scene::edit`] runs a store transaction on one mesh and
//!   records its patch. All-or-nothing: a failed edit changes nothing.
//!   The closure may fail with any error that converts into
//!   [`SceneError`], so repair operations from [`ops`] (the re-exported
//!   `fast-mesh-ops`) run directly:
//!   `scene.edit(id, |tx| ops::fill_holes(tx, &options))`.
//! - Joining: [`Scene::join`] appends one mesh's geometry into another,
//!   bridges a loop on each and removes the source mesh, as one undo step.
//! - Cutting: [`Scene::cut_by_plane`] splits a mesh with a world plane,
//!   capping both openings flat by default, and adds the removed side as a
//!   new mesh with the same placement, as one undo step.
//! - Booleans: [`Scene::boolean`] unions, subtracts or intersects mesh B
//!   into mesh A in the world; the result replaces A with A's placement,
//!   as one undo step.
//! - Extrusion: [`Scene::extrude_faces`] moves a triangle selection out and
//!   walls its boundary, and [`Scene::extrude_base`] runs boundary loops to a
//!   flat, capped base; each is one undo step, measured in the world.
//! - Convex hulls: [`Scene::convex_hull`] and [`Scene::convex_hull_points`]
//!   add the exact convex hull of meshes or points as a new mesh, as one
//!   undo step.
//! - Denoising and Delaunay flips: [`Scene::denoise`] smooths scan noise and
//!   keeps sharp features, and [`Scene::delaunay_flips`] improves triangles
//!   without moving a vertex; on a whole mesh or a face region, each one undo
//!   step.
//! - Wraps: [`Scene::wrap`] adds a closed, manifold envelope around meshes,
//!   gaps and holes below a size closed, as a new mesh, as one undo step;
//!   [`Scene::wrap_plan`] reports its voxel grid first.
//! - Lattice infill: [`Scene::lattice_fill`] fills a closed mesh, or the
//!   cavity of a hollowed one, with a gyroid, Schwarz P or diamond lattice, as
//!   one undo step, measured in the world; [`Scene::lattice_plan`] reports its
//!   voxel grid first, and [`Scene::lattice_preview`] builds it coarsely.
//! - Registration: [`Scene::register`] rigidly aligns one mesh to another by
//!   trimmed point-to-plane ICP from their current placements, and sets the
//!   moving mesh's placement as one undo step when the result is good.
//! - History: one undo history across all meshes, in steps.
//!   [`Scene::begin_step`] / [`Scene::end_step`] group edits and placement
//!   changes (otherwise each is its own step); [`Scene::undo`],
//!   [`Scene::redo`] and [`Scene::cancel_step`] are all-or-nothing per step.
//!   [`SceneOptions::history_budget`] evicts the oldest steps;
//!   [`Scene::take_permanent`] reports the steps larger than it.
//!   [`Scene::record_entry`] puts entries of the application's own in it, in
//!   order with the rest.
//! - BVH state: each mesh's [`UpdateMode`] says when its BVH follows the
//!   mesh; [`Scene::set_mode`], [`Scene::update`], [`Scene::flush`] and
//!   [`Scene::is_current`].
//! - Change reports: [`Scene::take_changes`] drains one [`MeshChanges`] per
//!   affected mesh. Further consumers each get their own copy of every
//!   report: [`Scene::subscribe`], [`Scene::take_changes_for`] and
//!   [`Scene::unsubscribe`].
//! - UVs: a mesh added with [`Mesh::add_uvs`](fast_mesh_store::Mesh::add_uvs)
//!   keeps them through edits, undo and redo. Every operation preserves or
//!   undoably drops them; see
//!   [`docs/uv-channel.md`](https://github.com/YoonDongGeun/fast-mesh-wasm/blob/main/docs/uv-channel.md).
//! - Maintenance: [`Scene::add_channel`], [`Scene::remove_channel`],
//!   [`Scene::derived_channel_mut`] (all three reported, and the `field:`
//!   prefix reserved) and [`Scene::compact`].
//! - Local space: [`Scene::bvh`] (current BVHs only),
//!   [`Scene::relative_transform`], [`Scene::world_to_local`] and
//!   [`Scene::local_to_world`].
//! - World queries, in world `f64` coordinates: [`Scene::raycast`] and
//!   [`Scene::raycast_on`], [`Scene::closest_point`] and
//!   [`Scene::closest_point_on`], and between two meshes
//!   [`Scene::intersects`], [`Scene::mesh_distance`] and
//!   [`Scene::triangles_near`]. Each maps into mesh-local space, runs the
//!   Phase 3 query and maps the result back; bounds are rounded outward to
//!   `f32` and results filtered against the exact bound. Queries over all
//!   meshes update every Lazy BVH and fail with [`SceneError::StaleBvh`] on
//!   a stale Manual one; queries naming meshes touch only those.
//! - Measures: [`Scene::measure_placed`], the area and volume in the world.
//! - Height maps: [`Scene::height_map_frame`] fits an orthographic image
//!   ([`HeightMapFrame`]) to meshes along a direction, [`Scene::height_map`]
//!   samples the heights of its pixels, and [`Scene::add_heightfield`] adds a
//!   grid of heights as a closed relief mesh.
//! - Contacts: [`Scene::find_contacts`] finds the mesh pairs within a margin
//!   (broadphase over world boxes, then Phase 3b per pair), optionally
//!   restricted by a [`ContactFilter`].
//! - Distance fields: [`Scene::add_distance_field`] registers a signed
//!   distance field ([`DistanceField`]) from one mesh's vertices to another
//!   mesh, stored in a derived channel `field:<name>` and kept up to date
//!   incrementally under the [`UpdateMode`] of the mesh it is on
//!   ([`Scene::update_fields`], [`Scene::flush`]). Read with
//!   [`Scene::field_values`] and [`Scene::field_status`]; list a mesh's with
//!   [`Scene::fields_on`]; change `max_distance` or the sign mode with
//!   [`Scene::reconfigure_field`]; remove with [`Scene::remove_field`] (or
//!   with either mesh).
//! - Colours: [`Scene::set_coloring`] colours a mesh from one of its fields
//!   with a [`ColorRule`]; [`Scene::coloring`] returns the colouring,
//!   [`Scene::colors`] one RGBA8 per vertex slot, and recoloured vertices
//!   are reported in [`MeshChanges::colors_dirty`].
//! - Normals: [`Scene::set_normals`] turns a mesh's smooth vertex normals
//!   on; [`Scene::normals`] returns one mesh-local normal per vertex slot,
//!   kept up to date incrementally under the mesh's [`UpdateMode`], and
//!   recomputed vertices are reported in [`MeshChanges::normals_dirty`].
//! - Sections: [`Scene::add_section`] cuts meshes with a world [`Plane`]
//!   ([`SectionDesc`]) into contours in world and plane `(u, v)`
//!   coordinates, with length, signed area and an optional fill
//!   ([`SectionResult`]), kept up to date under each mesh's [`UpdateMode`]
//!   ([`Scene::update_sections`], [`Scene::flush`]). Read with
//!   [`Scene::section`], [`Scene::section_status`] and
//!   [`Scene::section_gap`]; changes are reported in
//!   [`MeshChanges::sections_changed`].

mod baked;
mod boolean;
mod contacts;
mod curve_surface;
mod cut;
mod denoise;
mod domains;
mod error;
mod extrude;
mod fields;
mod geodesic;
mod height_map;
mod history;
#[cfg(test)]
mod history_tests;
mod hull;
mod id;
mod join;
mod lattice;
mod normals;
mod placement;
mod presence;
#[cfg(test)]
mod presence_tests;
mod query;
mod register;
mod report;
mod scene;
mod sculpt;
mod sections;
#[cfg(test)]
mod trim_tests;
#[cfg(test)]
mod uv_tests;
mod wave6_ops;
mod wrap;

pub use boolean::{BooleanMethod, BooleanOp, BooleanOptions, BooleanReport, CsgNode};
pub use contacts::{
    CollisionDistanceBackend, CollisionMode, CollisionPairReport, CollisionRole, CollisionRule,
    CollisionStepReport, Contact, ContactFilter, CutTrigger, MaterialMemory, SoftDeformSolver,
    ordered_pair,
};
pub use cut::{CutOptions, CutReport, TrimCurveOptions, TrimReport};
pub use domains::{
    SceneAlignOps, SceneBooleanOps, SceneDeformOps, SceneInspectOps, SceneRemeshOps,
    SceneRepairOps, SceneSculptOps,
};
pub use error::{Result, SceneError};
pub use extrude::{BasePlane, ExtrudeBaseOptions, ExtrudeBaseReport, ExtrudeFacesOptions};
pub use fast_mesh_fields::{
    ColorRule, Colormap, FieldsError, GeodesicPhase, OutOfRange, SignMode, SignStatus, color_of,
};
pub use fast_mesh_ops as ops;
pub use fast_mesh_query::{Fill, Plane};
pub use fields::{
    Coloring, CurvatureField, DeviationOptions, DeviationStats, DistanceField, FieldBudget,
    FieldStatus, GeodesicHeatSolver, GeodesicMethod, GeodesicOptions, OverhangOptions,
    OverhangReport, QualityMetric, QualityReport, StepState, ThicknessField,
};
pub use geodesic::GeodesicJob;
pub use height_map::{HeightMapFrame, HeightMapOptions, HeightfieldReport, MAX_HEIGHT_MAP_PIXELS};
pub use history::{EntryEvent, HistoryEntry, HistorySide, PermanentStep};
pub use hull::ConvexHullReport;
pub use id::MeshId;
pub use join::{JoinOptions, JoinReport};
pub use placement::Placement;
pub use query::{
    SceneClosestHit, SceneClosestOptions, SceneMeshDistance, SceneRayHit, SceneRayOptions,
    SceneSurfacePathPoint,
};
pub use register::{
    CoarseAlignMethod, DEFAULT_MAX_RMSE_FRACTION, IcpObjective, LandmarkAlignment, LandmarkPair,
    NotApplied, RegisterOptions, RegisterReport, RegistrationOptions, RegistrationReport,
    SymmetryPlaneReport,
};
pub use report::SectionId;
pub use report::{FieldId, MeshChanges, SubscriberId};
pub use scene::{MeshBuild, MeshOptions, Scene, SceneOptions, UpdateMode};
pub use sculpt::{Dab, DabReport};
pub use sections::{Gap, SectionContour, SectionDesc, SectionResult, SectionStatus};
pub use wave6_ops::{ScreenCamera, Vec3};
pub use wrap::SceneWrapReport;
