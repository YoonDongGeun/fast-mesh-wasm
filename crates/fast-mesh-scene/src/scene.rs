//! The scene: a registry of meshes with BVHs and placements.

use fast_mesh_bvh::{Aabb, BuildOptions, Bvh, BvhBuild, UpdatePolicy};
use fast_mesh_ops::sculpt::{STROKE_NORMAL_CHANNEL, STROKE_POS_CHANNEL, StrokeSlice};
use fast_mesh_ops::stretch::{REST_SIZE_CHANNEL, StretchOptions, StretchReport};
use fast_mesh_query::{Region as QueryRegion, vertices_in};
use fast_mesh_store::{
    ChangeSet, ChannelDesc, Incidence, Mesh, Remap, StoreError, Transaction, VertexId,
};

use crate::fields::{ColorState, CurvField, Field, FieldHook, FieldUnit, ThickField};
use crate::geodesic::GeodesicCache;
use crate::history::{Change, Done, EntryEvent, History, HistoryEntry, PermanentStep};
use crate::id::SlotMap;
use crate::normals::{NormalBuild, NormalState};
use crate::placement::{local_to_world, world_to_local};
use crate::presence::ParkedLinks;
use crate::query::{CachedBox, ClosestCandidate, RayCandidate};
use crate::report::Report;
use crate::sections::{Section, SectionHook};
use crate::{FieldId, MeshChanges, MeshId, Placement, Result, SceneError, SectionId, SubscriberId};

/// When a mesh's BVH is brought up to date after the mesh changes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum UpdateMode {
    /// Right after every commit, undo and redo of that mesh.
    #[default]
    Eager,
    /// Before the next query that needs it, or on `flush` / `update`.
    Lazy,
    /// Only on an explicit `update`; queries that need it fail instead.
    Manual,
}

/// Options for adding a mesh to a [`Scene`].
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct MeshOptions {
    /// How the mesh's BVH is built.
    pub build: BuildOptions,
    /// When the BVH falls back to heavier update strategies.
    pub bvh_policy: UpdatePolicy,
    /// When the BVH is brought up to date.
    pub mode: UpdateMode,
    /// Where the mesh starts out in the world.
    pub placement: Placement,
    /// Build the BVH on first use instead of up front. Only Lazy and
    /// Manual meshes defer (Eager builds up front regardless); until the
    /// first build the mesh is not current and [`Scene::bvh`] refuses it
    /// with [`SceneError::StaleBvh`], like a stale BVH after an edit. Only
    /// [`Scene::add_mesh`] defers; [`Scene::add_mesh_built`] finishes the
    /// build it was given.
    pub defer_bvh: bool,
    /// Record the add in the history (in the open step, or as a step of its
    /// own), so that undo removes the mesh again and redo brings it back
    /// under the same id; see [`Scene::remove_mesh_undoable`] for what a
    /// mesh keeps while it is out. The add counts against the history budget
    /// only once it is undone and the history holds the mesh. Off by
    /// default: the add is permanent, as it always was.
    pub undoable: bool,
}

/// Options for a [`Scene`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SceneOptions {
    /// Most bytes the shared undo history may hold, 256 MiB by default. What
    /// counts are patches of edits, placement changes, meshes out of the scene
    /// that undo or redo can bring back, and what entries of the application
    /// say they hold. Past it the oldest undo steps
    /// go; a step larger than the whole budget goes as soon as it closes,
    /// which makes it permanent ([`Scene::take_permanent`] tells). Change it
    /// later with [`Scene::set_history_budget`].
    pub history_budget: usize,
}

impl Default for SceneOptions {
    /// A history budget of 256 MiB.
    fn default() -> Self {
        SceneOptions {
            history_budget: 256 << 20,
        }
    }
}

fn try_reserve_to<T>(v: &mut Vec<T>, target_len: usize) -> std::result::Result<(), StoreError> {
    if v.capacity() < target_len {
        v.try_reserve(target_len.saturating_sub(v.len()))
            .map_err(|_| StoreError::OutOfMemory)?;
    }
    Ok(())
}

fn try_reserve_extra<T>(v: &mut Vec<T>, extra: usize) -> std::result::Result<(), StoreError> {
    try_reserve_to(v, v.len().saturating_add(extra))
}

/// Computes `u`'s area-weighted smooth normal over its incident alive triangles,
/// matching [`fast_mesh::compute_vertex_normals`] bit-for-bit.
fn local_vertex_normal(mesh: &Mesh, inc: &Incidence, u: VertexId) -> [f32; 3] {
    let positions = mesh.positions();
    let mut normal = [0.0f32; 3];
    for &t in inc.triangles(u) {
        let Some(tri) = mesh.triangle(t) else {
            continue;
        };
        let (pa, pb, pc) = (
            positions[tri[0] as usize],
            positions[tri[1] as usize],
            positions[tri[2] as usize],
        );
        let e1 = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
        let e2 = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]];
        let n = [
            e1[1] * e2[2] - e1[2] * e2[1],
            e1[2] * e2[0] - e1[0] * e2[2],
            e1[0] * e2[1] - e1[1] * e2[0],
        ];
        for corner in tri {
            if corner == u {
                normal[0] += n[0];
                normal[1] += n[1];
                normal[2] += n[2];
            }
        }
    }
    let len = (normal[0] * normal[0] + normal[1] * normal[1] + normal[2] * normal[2]).sqrt();
    if len > 0.0 {
        normal.iter_mut().for_each(|x| *x /= len);
    }
    normal
}

/// Pre-allocated barycentric base-vertex parent lists for [`Scene::split_stretched`].
pub(crate) struct PreparedSplits {
    entries: Vec<(VertexId, f32)>,
    offsets: Vec<usize>,
}

/// Lazy `O(1)` stroke-start position and normal cache on [`Entry`].
///
/// Pointer-down ([`Scene::capture_stroke_state`]) bumps `epoch` in `O(1)` without
/// scanning the mesh. Before each dab mutates `region`, [`Self::capture_region_with_one_ring`]
/// populates `rest_pos[u]` and `rest_normal[u]` for every vertex in `region` and its
/// 1-ring whose `slot_epoch[u] != epoch`. Uncaptured slots always hold `[f32::NAN; 3]`
/// so [`StrokeSlice`] falls back seamlessly to current mesh state.
#[derive(Default)]
pub(crate) struct StrokeSnapshot {
    /// Active stroke epoch (`0` = no active snapshot).
    pub(crate) epoch: u32,
    /// Monotonically increasing epoch counter.
    next_epoch: u32,
    /// Per-slot epoch when `rest_pos` / `rest_normal` were captured.
    slot_epoch: Vec<u32>,
    /// Slot-aligned stroke-start positions (`[f32::NAN; 3]` when uncaptured).
    rest_pos: Vec<[f32; 3]>,
    /// Slot-aligned stroke-start smooth normals (`[f32::NAN; 3]` when uncaptured).
    rest_normal: Vec<[f32; 3]>,
    /// Slots currently populated with finite values for `epoch`.
    captured: Vec<VertexId>,
    /// Vertices displaced at least once during `epoch`.
    pub(crate) touched: Vec<VertexId>,
    /// Per-slot epoch when added to `touched`.
    touched_epoch: Vec<u32>,
    /// Whether `STROKE_POS_CHANNEL` and `STROKE_NORMAL_CHANNEL` were materialized
    /// onto `Entry::mesh` for a stale-Manual fallback.
    channels_materialized: bool,
    /// `epoch` at the latest [`Scene::mark_step`]; `0` once what that stroke
    /// captured is gone.
    marked: u32,
}

/// Removes the channels of [`StrokeSnapshot::materialize_channels_for_fallback`].
fn remove_stroke_channels(mesh: &mut Mesh) {
    for name in [STROKE_POS_CHANNEL, STROKE_NORMAL_CHANNEL] {
        if mesh.channel(name).is_some() {
            let _ = mesh.remove_channel(name);
        }
    }
}

impl StrokeSnapshot {
    fn clear_captured_slots(&mut self) {
        for v in self.captured.drain(..) {
            let idx = v as usize;
            if idx < self.rest_pos.len() {
                self.rest_pos[idx] = [f32::NAN; 3];
                self.rest_normal[idx] = [f32::NAN; 3];
            }
        }
        self.touched.clear();
        self.marked = 0;
    }

    /// Ends the stroke for good.
    pub(crate) fn invalidate_on_mesh(&mut self, mesh: &mut Mesh) {
        self.clear_captured_slots();
        self.pause(mesh);
    }

    /// Ends the stroke, unless [`Self::back_to_mark`] takes back the edit that
    /// ended it: what it captured stays until the next one begins.
    pub(crate) fn pause(&mut self, mesh: &mut Mesh) {
        // Before the first stroke here, such channels are the caller's own.
        if self.next_epoch != 0 {
            // Also those that an undo brought back.
            remove_stroke_channels(mesh);
        }
        self.channels_materialized = false;
        self.epoch = 0;
    }

    /// Notes the stroke that is on, for [`Self::back_to_mark`].
    pub(crate) fn mark(&mut self) {
        self.marked = self.epoch;
    }

    /// The edits since the mark are undone: the stroke that was on then goes
    /// on, unless another one has begun since. What it captured holds, since
    /// every dab captures the vertices it is the first to move.
    pub(crate) fn back_to_mark(&mut self, mesh: &mut Mesh) {
        self.pause(mesh);
        self.epoch = self.marked;
    }

    pub(crate) fn begin(&mut self, mesh: &mut Mesh, only_if_missing: bool) {
        if only_if_missing {
            if self.epoch != 0 {
                return;
            }
            if mesh.channel(STROKE_POS_CHANNEL).is_some()
                && mesh.channel(STROKE_NORMAL_CHANNEL).is_some()
            {
                return;
            }
        }
        self.clear_captured_slots();
        remove_stroke_channels(mesh);
        self.channels_materialized = false;
        if self.next_epoch == u32::MAX {
            self.slot_epoch.fill(0);
            self.touched_epoch.fill(0);
            self.next_epoch = 0;
        }
        self.next_epoch += 1;
        self.epoch = self.next_epoch;
    }

    fn ensure_slot_len(&mut self, slots: usize) -> std::result::Result<(), StoreError> {
        if self.slot_epoch.len() < slots {
            try_reserve_to(&mut self.slot_epoch, slots)?;
            try_reserve_to(&mut self.rest_pos, slots)?;
            try_reserve_to(&mut self.rest_normal, slots)?;
            try_reserve_to(&mut self.touched_epoch, slots)?;
            self.slot_epoch.resize(slots, 0);
            self.rest_pos.resize(slots, [f32::NAN; 3]);
            self.rest_normal.resize(slots, [f32::NAN; 3]);
            self.touched_epoch.resize(slots, 0);
        }
        Ok(())
    }

    /// Forgets the starts in the slots of `added`, the vertices of an edit. A
    /// slot that one edit of a step made and another gave up serves again at
    /// once (see [`fast_mesh_store::Patch::merge`]), and the vertex in it now
    /// did not begin the stroke where the one before it did.
    pub(crate) fn forget(&mut self, added: &[VertexId]) {
        for &v in added {
            let idx = v as usize;
            if idx < self.slot_epoch.len() {
                self.slot_epoch[idx] = 0;
                self.rest_pos[idx] = [f32::NAN; 3];
                self.rest_normal[idx] = [f32::NAN; 3];
            }
        }
    }

    pub(crate) fn capture_region_with_one_ring(
        &mut self,
        mesh: &Mesh,
        region: &[VertexId],
    ) -> std::result::Result<(), StoreError> {
        if self.epoch == 0 || region.is_empty() {
            return Ok(());
        }
        let Some(inc) = mesh.incidence() else {
            return Ok(());
        };
        let slots = mesh.vertex_slots();
        self.ensure_slot_len(slots)?;
        let positions = mesh.positions();
        let epoch = self.epoch;

        for &v in region {
            if !mesh.is_vertex_alive(v) {
                continue;
            }
            let vi = v as usize;
            if self.slot_epoch[vi] != epoch {
                try_reserve_extra(&mut self.captured, 1)?;
                self.slot_epoch[vi] = epoch;
                self.rest_pos[vi] = positions[vi];
                self.rest_normal[vi] = local_vertex_normal(mesh, inc, v);
                self.captured.push(v);
            }
            for &t in inc.triangles(v) {
                let Some(tri) = mesh.triangle(t) else {
                    continue;
                };
                for u in tri {
                    if !mesh.is_vertex_alive(u) {
                        continue;
                    }
                    let ui = u as usize;
                    if self.slot_epoch[ui] != epoch {
                        try_reserve_extra(&mut self.captured, 1)?;
                        self.slot_epoch[ui] = epoch;
                        self.rest_pos[ui] = positions[ui];
                        self.rest_normal[ui] = local_vertex_normal(mesh, inc, u);
                        self.captured.push(u);
                    }
                }
            }
        }
        Ok(())
    }

    /// Materializes `STROKE_POS_CHANNEL` and `STROKE_NORMAL_CHANNEL` onto `mesh`
    /// when a stale Manual BVH forces a dab onto the whole-mesh fallback path,
    /// preserving all slots already captured earlier in `self.epoch`.
    pub(crate) fn materialize_channels_for_fallback(&mut self, mesh: &mut Mesh) -> Result<()> {
        if self.epoch == 0 {
            return Ok(());
        }
        if self.channels_materialized
            && mesh.channel(STROKE_POS_CHANNEL).is_some()
            && mesh.channel(STROKE_NORMAL_CHANNEL).is_some()
        {
            return Ok(());
        }
        mesh.ensure_incidence()?;
        let slots = mesh.vertex_slots();
        self.ensure_slot_len(slots)?;
        try_reserve_extra(&mut self.captured, slots)?;

        let mut flat_pos: Vec<f32> = Vec::new();
        let mut flat_nrm: Vec<f32> = Vec::new();
        try_reserve_to(&mut flat_pos, slots * 3)?;
        try_reserve_to(&mut flat_nrm, slots * 3)?;

        {
            let inc = mesh.incidence().expect("ensured above");
            let positions = mesh.positions();
            let epoch = self.epoch;
            for (u, &pos) in positions.iter().enumerate().take(slots) {
                let vid = u as VertexId;
                if !mesh.is_vertex_alive(vid) {
                    flat_pos.extend_from_slice(&[f32::NAN; 3]);
                    flat_nrm.extend_from_slice(&[f32::NAN; 3]);
                    continue;
                }
                if self.slot_epoch[u] != epoch {
                    self.slot_epoch[u] = epoch;
                    self.rest_pos[u] = pos;
                    self.rest_normal[u] = local_vertex_normal(mesh, inc, vid);
                    self.captured.push(vid);
                }
                flat_pos.extend_from_slice(&self.rest_pos[u]);
                flat_nrm.extend_from_slice(&self.rest_normal[u]);
            }
        }

        let pos_desc = || {
            ChannelDesc::source(STROKE_POS_CHANNEL, 3)
                .bound_to_topology()
                .with_default(f32::NAN)
        };
        let nrm_desc = || {
            ChannelDesc::source(STROKE_NORMAL_CHANNEL, 3)
                .bound_to_topology()
                .with_default(f32::NAN)
        };
        if mesh.channel(STROKE_POS_CHANNEL).is_some() {
            mesh.remove_channel(STROKE_POS_CHANNEL)?;
        }
        if mesh.channel(STROKE_NORMAL_CHANNEL).is_some() {
            mesh.remove_channel(STROKE_NORMAL_CHANNEL)?;
        }
        mesh.add_channel_with_values(pos_desc(), &flat_pos)?;
        if let Err(err) = mesh.add_channel_with_values(nrm_desc(), &flat_nrm) {
            let _ = mesh.remove_channel(STROKE_POS_CHANNEL);
            return Err(err.into());
        }
        self.channels_materialized = true;
        Ok(())
    }

    pub(crate) fn reserve_for_moved(
        &mut self,
        slots: usize,
        max_new_moved: usize,
    ) -> std::result::Result<(), StoreError> {
        if self.epoch == 0 {
            return Ok(());
        }
        self.ensure_slot_len(slots)?;
        try_reserve_extra(&mut self.touched, max_new_moved)
    }

    pub(crate) fn record_moved_reserved(&mut self, moved: &[VertexId]) {
        if self.epoch == 0 {
            return;
        }
        let epoch = self.epoch;
        for &v in moved {
            let idx = v as usize;
            if self.touched_epoch[idx] != epoch {
                self.touched_epoch[idx] = epoch;
                debug_assert!(self.touched.capacity() > self.touched.len());
                self.touched.push(v);
            }
        }
    }

    pub(crate) fn prepare_splits(
        &mut self,
        post_slots: usize,
        splits: &[[VertexId; 3]],
    ) -> std::result::Result<PreparedSplits, StoreError> {
        self.ensure_slot_len(post_slots)?;
        try_reserve_extra(&mut self.captured, splits.len())?;
        try_reserve_extra(&mut self.touched, splits.len())?;

        let mut sorted_new: Vec<(VertexId, u32)> = Vec::new();
        try_reserve_to(&mut sorted_new, splits.len())?;
        for (i, &[new_v, _, _]) in splits.iter().enumerate() {
            sorted_new.push((new_v, i as u32));
        }
        sorted_new.sort_unstable_by_key(|&(v, _)| v);

        let mut entries: Vec<(VertexId, f32)> = Vec::new();
        try_reserve_to(&mut entries, splits.len() * 2)?;
        let mut offsets: Vec<usize> = Vec::new();
        try_reserve_to(&mut offsets, splits.len() + 1)?;
        offsets.push(0);

        let mut scratch: Vec<(VertexId, f32)> = Vec::new();
        for (i, &[_, a, b]) in splits.iter().enumerate() {
            scratch.clear();
            for end in [a, b] {
                if let Ok(pos) = sorted_new.binary_search_by_key(&end, |&(v, _)| v)
                    && sorted_new[pos].1 < i as u32
                {
                    let j = sorted_new[pos].1 as usize;
                    let range = offsets[j]..offsets[j + 1];
                    try_reserve_extra(&mut scratch, range.len())?;
                    for &(id, w) in &entries[range] {
                        scratch.push((id, 0.5 * w));
                    }
                } else {
                    try_reserve_extra(&mut scratch, 1)?;
                    scratch.push((end, 0.5));
                }
            }
            scratch.sort_unstable_by_key(|&(id, _)| id);
            try_reserve_extra(&mut entries, scratch.len())?;
            let start = entries.len();
            for &(id, w) in &scratch {
                if entries.len() > start
                    && let Some(last) = entries.last_mut()
                    && last.0 == id
                {
                    last.1 += w;
                } else {
                    entries.push((id, w));
                }
            }
            offsets.push(entries.len());
        }

        Ok(PreparedSplits { entries, offsets })
    }

    pub(crate) fn apply_splits_reserved(
        &mut self,
        positions: &[[f32; 3]],
        splits: &[[VertexId; 3]],
        prepared: &PreparedSplits,
    ) {
        if self.epoch == 0 {
            return;
        }
        let epoch = self.epoch;
        for (i, &[new_v, a, b]) in splits.iter().enumerate() {
            let parents = &prepared.entries[prepared.offsets[i]..prepared.offsets[i + 1]];
            let total: f32 = parents.iter().map(|p| p.1).sum();
            let (pm, nm) = if total == 0.0 {
                ([f32::NAN; 3], [f32::NAN; 3])
            } else {
                let pm = std::array::from_fn(|k| {
                    parents
                        .iter()
                        .map(|&(v, w)| {
                            let vi = v as usize;
                            let p = if self.slot_epoch[vi] == epoch {
                                self.rest_pos[vi]
                            } else {
                                positions[vi]
                            };
                            p[k] * w
                        })
                        .sum::<f32>()
                        / total
                });
                let nm = std::array::from_fn(|k| {
                    parents
                        .iter()
                        .map(|&(v, w)| {
                            let vi = v as usize;
                            let n = if self.slot_epoch[vi] == epoch {
                                self.rest_normal[vi]
                            } else {
                                [0.0; 3]
                            };
                            n[k] * w
                        })
                        .sum::<f32>()
                        / total
                });
                (pm, nm)
            };

            let idx = new_v as usize;
            if self.slot_epoch[idx] != epoch {
                debug_assert!(self.captured.capacity() > self.captured.len());
                self.captured.push(new_v);
            }
            self.slot_epoch[idx] = epoch;
            self.rest_pos[idx] = pm;
            self.rest_normal[idx] = nm;

            let cur = positions[idx];
            let diff = cur[0].to_bits() != pm[0].to_bits()
                || cur[1].to_bits() != pm[1].to_bits()
                || cur[2].to_bits() != pm[2].to_bits();
            let parent_touched = self.touched_epoch.get(a as usize).copied() == Some(epoch)
                || self.touched_epoch.get(b as usize).copied() == Some(epoch);
            if (parent_touched || diff) && self.touched_epoch[idx] != epoch {
                self.touched_epoch[idx] = epoch;
                debug_assert!(self.touched.capacity() > self.touched.len());
                self.touched.push(new_v);
            }
        }
    }

    pub(crate) fn as_slice(&self) -> Option<StrokeSlice<'_>> {
        (self.epoch != 0).then_some(StrokeSlice {
            positions: &self.rest_pos,
            normals: &self.rest_normal,
        })
    }
}

/// One mesh of the scene with everything attached to it.
pub(crate) struct Entry {
    pub(crate) mesh: Mesh,
    pub(crate) bvh: Bvh,
    pub(crate) placement: Placement,
    pub(crate) mode: UpdateMode,
    /// Changes not yet applied to the BVH, merged into one set. `None` when
    /// none are waiting.
    pub(crate) pending: Option<ChangeSet>,
    /// The BVH must be rebuilt from scratch: the mesh's content is not
    /// described by `pending` (after a [`SceneError::Corrupted`] undo, or
    /// a deferred add whose BVH was never built).
    pub(crate) rebuild: bool,
    /// One pending report per subscriber, in the order of
    /// `Scene::subscribers`.
    pub(crate) reports: Vec<Report>,
    /// One pending change accumulator per field this mesh is part of (as
    /// mesh `on` or `to`): the internal hook field updates read.
    pub(crate) hooks: Vec<FieldHook>,
    /// One pending change accumulator per section selecting this mesh.
    pub(crate) section_hooks: Vec<SectionHook>,
    /// The mesh's colouring and its colours, if it has one.
    pub(crate) coloring: Option<ColorState>,
    /// The mesh's vertex normals, if they are on.
    pub(crate) normals: Option<NormalState>,
    /// Goes up whenever the mesh's positions, triangles or normals change
    /// (see [`Scene::content_stamp`]): every such change is reported, and
    /// every report of one bumps it.
    pub(crate) content: u64,
    /// The mesh's world box, cached across queries (see
    /// [`CachedBox`](crate::query::CachedBox)).
    pub(crate) wbox: Option<CachedBox>,
    /// The heat method's operators of the mesh, kept between geodesic
    /// queries. Every change that bumps `content` clears them.
    pub(crate) geodesics: GeodesicCache,
    /// Lazy `O(1)` stroke-start snapshot for sculpt dabs.
    pub(crate) stroke: StrokeSnapshot,
    /// What the mesh keeps from the scene's registries while it is parked;
    /// `None` while it is live (see `Scene::settle_presence`).
    pub(crate) parked: Option<ParkedLinks>,
}

impl Entry {
    /// A world point in the mesh's stored local coordinates, which are those
    /// of its positions: `S⁻¹ Rᵀ (q - t) - o`. The origin goes too, which
    /// [`Placement::inverse_apply`] leaves in.
    pub(crate) fn world_to_local(&self, q: [f64; 3]) -> [f64; 3] {
        world_to_local(&self.placement, self.mesh.origin(), q)
    }

    /// A point in the mesh's stored local coordinates in the world:
    /// `R (S (o + p)) + t`.
    pub(crate) fn local_to_world(&self, p: [f64; 3]) -> [f64; 3] {
        local_to_world(&self.placement, self.mesh.origin(), p)
    }

    /// Approximate heap memory held by the mesh with everything attached to
    /// it: what an undoable add or removal counts against the history
    /// budget.
    pub(crate) fn byte_size(&self) -> usize {
        size_of::<Entry>()
            + self.mesh.byte_size()
            + self.bvh.byte_size()
            + self.normals.as_ref().map_or(0, NormalState::byte_size)
            + self.coloring.as_ref().map_or(0, ColorState::byte_size)
            + self.parked.as_ref().map_or(0, ParkedLinks::byte_size)
    }

    /// Marks the mesh as changed in unknown ways, after a failed recovery:
    /// it is reported as fully changed, drops its cached world box, and the
    /// next BVH update rebuilds from scratch even if the revision happens to
    /// match. The caller then calls [`Entry::after_change`], which rebuilds
    /// an Eager BVH right away.
    pub(crate) fn flag_unknown(&mut self) {
        self.stroke.invalidate_on_mesh(&mut self.mesh);
        self.pending = Some(ChangeSet::default());
        self.rebuild = true;
        self.wbox = None;
        self.report_everything();
    }

    /// Reports the mesh as fully changed to every subscriber, colours and
    /// normals included (vertex ids may have been renumbered), and to every
    /// field and section hook; the normals are recomputed in full on their
    /// next update.
    pub(crate) fn report_everything(&mut self) {
        self.content += 1;
        self.geodesics.clear();
        for r in &mut self.reports {
            r.changes = None;
            r.colors_dirty = None;
            r.normals_dirty = None;
        }
        if let Some(ns) = &mut self.normals {
            ns.mark_all();
        }
        for h in &mut self.hooks {
            h.changes = None;
        }
        for h in &mut self.section_hooks {
            h.changes = None;
        }
    }

    /// Reports a placement change to every subscriber, field hook and
    /// section hook.
    pub(crate) fn report_placement(&mut self) {
        for r in &mut self.reports {
            r.placement_changed = true;
        }
        for h in &mut self.hooks {
            h.placement_changed = true;
        }
        for h in &mut self.section_hooks {
            h.placement_changed = true;
        }
    }

    /// Reports recoloured vertices to every subscriber (`None`: all).
    pub(crate) fn report_colors(&mut self, ids: Option<&[VertexId]>) {
        for r in &mut self.reports {
            r.colors_changed(ids);
        }
    }

    /// Reports a change of field `id`'s values to every subscriber.
    pub(crate) fn report_field(&mut self, id: FieldId) {
        for r in &mut self.reports {
            r.field_changed(id);
        }
    }

    /// Reports a change of section `id`'s result for this mesh to every
    /// subscriber.
    pub(crate) fn report_section(&mut self, id: SectionId) {
        for r in &mut self.reports {
            r.section_changed(id);
        }
    }

    /// Reports a write to channel `name` to every subscriber.
    fn report_channel(&mut self, name: &str) {
        for r in &mut self.reports {
            r.channel_written(name);
        }
    }

    /// Folds a commit's (or undo's or redo's) changes into the BVH's pending
    /// changes, into every subscriber's report, into every field and
    /// section hook and into the normals' pending changes. Any topology or
    /// vertex-slot change ends the stroke.
    pub(crate) fn record_changes(&mut self, changes: &ChangeSet) {
        if changes.topology_changed()
            || !changes.vertices_added.is_empty()
            || !changes.vertices_removed.is_empty()
        {
            self.stroke.pause(&mut self.mesh);
        }
        self.record_changes_keeping_stroke(changes);
    }

    /// Like [`Entry::record_changes`], without ending the stroke
    /// (used by [`Scene::split_stretched`] after updating `self.stroke`
    /// across the new midpoint vertices).
    pub(crate) fn record_changes_keeping_stroke(&mut self, changes: &ChangeSet) {
        self.content += 1;
        self.geodesics.clear();
        match &mut self.pending {
            Some(p) => p.merge(changes),
            None => self.pending = Some(changes.clone()),
        }
        for r in &mut self.reports {
            r.merge(changes);
        }
        for name in &changes.channels_toggled {
            self.report_channel(name);
        }
        for h in &mut self.hooks {
            if let Some(c) = &mut h.changes {
                c.merge(changes);
            }
        }
        for h in &mut self.section_hooks {
            if let Some(c) = &mut h.changes {
                c.merge(changes);
            }
        }
        if let Some(ns) = &mut self.normals {
            ns.record(changes, self.mesh.vertex_slots());
        }
        // Slots only grow through commits, undo, redo and cancel, all of
        // which pass here.
        self.grow_colors(&changes.vertices_added);
    }

    /// Whether the BVH is up to date with the mesh: not flagged for a
    /// rebuild, and current by the BVH's own check.
    pub(crate) fn is_current(&self) -> bool {
        !self.rebuild && self.bvh.is_current(&self.mesh)
    }

    /// Brings the BVH up to date with the pending changes. On error the
    /// pending changes are kept, so a later call can retry.
    pub(crate) fn update_bvh(&mut self) -> Result<()> {
        if self.rebuild {
            #[cfg(test)]
            fault::before_bvh_update()?;
            #[cfg(test)]
            fault::count_rebuild();
            let mut bvh = Bvh::build(&self.mesh, self.bvh.options())?;
            bvh.set_policy(*self.bvh.policy())?;
            self.bvh = bvh;
            self.rebuild = false;
            self.pending = None;
            return Ok(());
        }
        if self.bvh.is_current(&self.mesh) {
            self.pending = None;
            return Ok(());
        }
        #[cfg(test)]
        fault::before_bvh_update()?;
        // Invariant: whenever the BVH is stale, `pending` is `Some` (every
        // commit, undo, redo and cancel goes through `record_changes`, and
        // `compact`, which changes the epoch, sets it). The BVH rebuilds on an
        // epoch change whatever the changes say, so the empty fallback is
        // only a guard.
        debug_assert!(self.pending.is_some(), "stale BVH without pending changes");
        let none = ChangeSet::default();
        let changes = self.pending.as_ref().unwrap_or(&none);
        self.bvh.update(&mut self.mesh, changes)?;
        self.pending = None;
        Ok(())
    }

    /// After a change: brings an Eager BVH and Eager normals up to date. A
    /// failure is not an error of the change (§15.1): the pending changes
    /// stay and the BVH or normals are treated like Lazy until an update
    /// succeeds.
    pub(crate) fn after_change(&mut self) {
        if self.mode == UpdateMode::Eager {
            let _ = self.update_bvh();
            let _ = self.update_normals();
        }
    }
}

/// A consumer of change reports.
pub(crate) struct Subscriber {
    id: SubscriberId,
    /// Reports of meshes removed since its last `take_changes_for`.
    pub(crate) removed: Vec<MeshChanges>,
}

/// A mesh being prepared for [`Scene::add_mesh_built`] outside any scene:
/// its BVH, and its vertex normals when asked for
/// ([`MeshBuild::set_normals`]), are built in steps ([`MeshBuild::step`]),
/// so that a caller can yield between them (the Worker engine adds large
/// meshes this way). Nothing of it is in a scene until it is added.
#[derive(Debug)]
pub struct MeshBuild {
    mesh: Mesh,
    options: MeshOptions,
    bvh: BvhBuild,
    /// The normals being computed, when they are on.
    normals: Option<NormalBuild>,
}

impl MeshBuild {
    /// Starts preparing `mesh` for [`Scene::add_mesh`] with `options`.
    ///
    /// # Errors
    /// [`SceneError::InvalidInput`] for an invalid placement; a BVH option
    /// or memory error.
    pub fn new(mesh: Mesh, options: MeshOptions) -> Result<MeshBuild> {
        options.placement.validate()?;
        options.bvh_policy.validate()?;
        let bvh = BvhBuild::new(&mesh, &options.build)?;
        Ok(MeshBuild {
            mesh,
            options,
            bvh,
            normals: None,
        })
    }

    /// Turns the mesh's vertex normals on or off (off by default), as
    /// [`Scene::set_normals`] would right after the add: with them on, the
    /// steps compute them too, once the BVH is built, and the mesh is added
    /// with them on. Turning them off drops what was computed.
    pub fn set_normals(&mut self, on: bool) {
        if !on {
            self.normals = None;
        } else if self.normals.is_none() {
            self.normals = Some(NormalBuild::new());
        }
    }

    /// Builds about `budget` more units of the BVH (see
    /// [`BvhBuild::step`]), then of the normals when they are on (a unit:
    /// 4 triangles or 16 vertices). Returns whether everything is built.
    ///
    /// # Errors
    /// A memory error; the build is unusable after it.
    pub fn step(&mut self, budget: usize) -> Result<bool> {
        if !self.bvh.is_done() {
            self.bvh.step(&self.mesh, budget)?;
        } else if let Some(n) = &mut self.normals {
            n.step(&self.mesh, budget)?;
        }
        Ok(self.is_done())
    }

    /// Whether the BVH, and the normals when they are on, are built.
    pub fn is_done(&self) -> bool {
        self.bvh.is_done() && self.normals.as_ref().is_none_or(NormalBuild::is_done)
    }

    /// The vertex normals, once built with them on; `None` before or when
    /// they are off.
    pub fn normals(&self) -> Option<&[[f32; 3]]> {
        self.normals
            .as_ref()
            .filter(|n| n.is_done())
            .map(NormalBuild::normals)
    }

    /// The mesh being prepared.
    pub fn mesh(&self) -> &Mesh {
        &self.mesh
    }
}

/// Several meshes, each with a BVH and a placement in the world.
pub struct Scene {
    pub(crate) entries: SlotMap<Entry>,
    /// The subscribers in ascending id order; the default one comes first
    /// and is never removed. Each entry's `reports` (parked ones' too)
    /// follow this order.
    pub(crate) subscribers: Vec<Subscriber>,
    /// The id the next `subscribe` hands out.
    next_subscriber: u64,
    /// The shared undo history across all meshes.
    pub(crate) history: History,
    /// The registered fields, in registration order.
    pub(crate) fields: Vec<Field>,
    /// The registered thickness fields, in registration order.
    pub(crate) thick: Vec<ThickField>,
    /// The registered curvature fields, in registration order.
    pub(crate) curv: Vec<CurvField>,
    /// The id the next `add_distance_field` hands out.
    pub(crate) next_field: u32,
    /// The registered sections, in registration order.
    pub(crate) sections: Vec<Section>,
    /// The id the next `add_section` hands out.
    pub(crate) next_section: u32,
    /// Eager field updates are left due (see [`Scene::set_defer_fields`]).
    pub(crate) defer_fields: bool,
    /// The interaction tier's budget (see [`Scene::set_field_interaction`]).
    pub(crate) field_interaction: Option<usize>,
    /// The open field step unit (see [`Scene::field_step`]).
    pub(crate) field_unit: Option<FieldUnit>,
    /// Reusable broadphase buffers for [`Scene::raycast`] and
    /// [`Scene::closest_point`]: each call takes its own out and puts it
    /// back cleared, so queries after the first do not allocate.
    pub(crate) order_ray: Vec<RayCandidate>,
    pub(crate) order_closest: Vec<ClosestCandidate>,
    /// Per-pair and default collision rules and elastic rest states.
    pub(crate) collision: crate::contacts::CollisionState,
    /// Test-only count of section entry recomputes.
    #[cfg(test)]
    pub(crate) section_recomputes: usize,
    /// Test-only count of merged-change plane reachability re-checks.
    #[cfg(test)]
    pub(crate) section_reach_checks: usize,
}

// Every public `&mut self` method of `Scene`, in this file and the others,
// starts by dropping an open field step unit with `drop_field_unit` (the
// step calls, `take_permanent` and the entry events aside), and is listed in the test
// `fields::tests::mutating_calls_abandon_open_unit`. New ones must do both.
impl Scene {
    /// An empty scene.
    pub fn new(options: SceneOptions) -> Scene {
        Scene {
            entries: SlotMap::new(),
            subscribers: vec![Subscriber {
                id: SubscriberId::DEFAULT,
                removed: Vec::new(),
            }],
            next_subscriber: SubscriberId::DEFAULT.0 + 1,
            history: History::new(options.history_budget),
            fields: Vec::new(),
            thick: Vec::new(),
            curv: Vec::new(),
            next_field: 0,
            sections: Vec::new(),
            next_section: 0,
            defer_fields: false,
            field_interaction: None,
            field_unit: None,
            order_ray: Vec::new(),
            order_closest: Vec::new(),
            collision: crate::contacts::CollisionState::default(),
            #[cfg(test)]
            section_recomputes: 0,
            #[cfg(test)]
            section_reach_checks: 0,
        }
    }

    pub(crate) fn entry_mut(&mut self, id: MeshId) -> Result<&mut Entry> {
        self.entries.get_mut(id).ok_or(SceneError::UnknownMesh)
    }

    /// Adds a mesh, building its BVH, and returns its id. With
    /// [`MeshOptions::defer_bvh`] a Lazy or Manual mesh builds its BVH on
    /// first use instead (its first update, query or flush), since nothing
    /// needs it before then.
    ///
    /// With [`MeshOptions::undoable`] the add is recorded in the history
    /// (in the open step, or as a step of its own, dropping the redo stack):
    /// undo removes the mesh again, redo brings it back under the same id.
    ///
    /// # Errors
    /// [`SceneError::InvalidInput`] for an invalid placement, or a BVH or
    /// memory error from the build. An invalid policy is refused before
    /// anything is built. The scene is unchanged on error.
    pub fn add_mesh(&mut self, mesh: Mesh, options: MeshOptions) -> Result<MeshId> {
        self.drop_field_unit();
        options.placement.validate()?;
        options.bvh_policy.validate()?;
        if options.undoable {
            // Make room first, so recording cannot fail after the add.
            self.history.reserve()?;
        }
        let id = if !options.defer_bvh || options.mode == UpdateMode::Eager {
            let bvh = Bvh::build(&mesh, &options.build)?;
            self.insert_mesh(mesh, bvh, options)?
        } else {
            // Deferred: a placeholder over an empty mesh, replaced by the
            // first update. Building it validates the build options, as for
            // Eager.
            let bvh = Bvh::build(&Mesh::new(), &options.build)?;
            let id = self.insert_mesh(mesh, bvh, options)?;
            let entry = self.entry_mut(id)?;
            entry.pending = Some(ChangeSet::default());
            entry.rebuild = true;
            id
        };
        if options.undoable {
            self.record_add(id);
        }
        Ok(id)
    }

    /// Adds a mesh built in steps by `build` (see [`MeshBuild`]), first
    /// finishing what is left of its BVH and normals, and returns its id.
    /// The mesh, its BVH, its normals and everything reported are the same
    /// as from [`Scene::add_mesh`] with the same mesh and options, followed
    /// by [`Scene::set_normals`] when the build has normals on.
    ///
    /// # Errors
    /// As for [`Scene::add_mesh`]. The scene is unchanged on error.
    pub fn add_mesh_built(&mut self, mut build: MeshBuild) -> Result<MeshId> {
        self.drop_field_unit();
        let undoable = build.options.undoable;
        if undoable {
            // Make room first, so recording cannot fail after the add.
            self.history.reserve()?;
        }
        while !build.step(usize::MAX)? {}
        let MeshBuild {
            mesh,
            options,
            bvh,
            normals,
        } = build;
        let bvh = bvh.finish().ok_or(SceneError::Corrupted)?;
        let normals = match normals {
            Some(n) => Some(n.finish().ok_or(SceneError::Corrupted)?),
            None => None,
        };
        let id = self.insert_mesh(mesh, bvh, options)?;
        if let Some(n) = normals {
            let entry = self.entry_mut(id)?;
            entry.normals = Some(n);
            entry.report_normals(None);
        }
        if undoable {
            self.record_add(id);
        }
        Ok(id)
    }

    /// Inserts a mesh with its freshly built BVH.
    fn insert_mesh(&mut self, mesh: Mesh, mut bvh: Bvh, options: MeshOptions) -> Result<MeshId> {
        bvh.set_policy(options.bvh_policy)?;
        self.entries.insert(Entry {
            mesh,
            bvh,
            placement: options.placement,
            mode: options.mode,
            pending: None,
            rebuild: false,
            reports: vec![Report::added(); self.subscribers.len()],
            hooks: Vec::new(),
            section_hooks: Vec::new(),
            coloring: None,
            normals: None,
            content: 0,
            wbox: None,
            geodesics: GeodesicCache::default(),
            stroke: StrokeSnapshot::default(),
            parked: None,
        })
    }

    /// Removes a mesh for good and returns it. The id never matches again.
    /// Its history entries (undo, redo and in an open step) are dropped,
    /// steps left empty with them, and its patches release the slots they
    /// reserve. [`Scene::remove_mesh_undoable`] removes it as an undo step
    /// instead.
    /// The removal shows up in every subscriber's next
    /// [`Scene::take_changes_for`], unless the mesh was added since that
    /// subscriber's last call.
    ///
    /// The fields on the mesh and those measured to it alone are removed
    /// with it (see [`Scene::remove_field`]), and so are colourings by them.
    /// A field measured to it and to other meshes keeps the others: it is
    /// recomputed in full, at once when it is Eager. The
    /// mesh leaves every section selecting it, which is reported in its
    /// final [`MeshChanges::sections_changed`].
    ///
    /// # Errors
    /// [`SceneError::UnknownMesh`] for a stale id.
    pub fn remove_mesh(&mut self, id: MeshId) -> Result<Mesh> {
        self.drop_field_unit();
        self.entry(id)?;
        // Reserve first so no report can be lost after the removal.
        for s in &mut self.subscribers {
            s.removed
                .try_reserve(1)
                .map_err(|_| SceneError::Store(StoreError::OutOfMemory))?;
        }
        let kept_on = self.drop_fields_of(id);
        self.drop_sections_of(id);
        self.collision.drop_mesh(id);
        let mut entry = self.entries.remove(id).ok_or(SceneError::UnknownMesh)?;
        self.history.forget(id, Some(&mut entry.mesh));
        for (s, r) in self.subscribers.iter_mut().zip(&mut entry.reports) {
            if !r.added {
                s.removed.push(r.take(id, true));
            }
        }
        // The fields that lost a target are due in full.
        self.run_eager_fields(Some(&kept_on));
        Ok(entry.mesh)
    }

    /// Runs `f` in a transaction on mesh `id`, commits it, and records the
    /// patch in the history: in the open step, or as a step of its own when
    /// none is open. Recording drops the redo stack. The changes are added to
    /// the mesh's report and to its BVH's pending changes; an Eager BVH is
    /// then brought up to date, and so are the Eager fields and section
    /// entries involving the mesh (a failed update leaves them stale and
    /// never fails the edit).
    ///
    /// An empty transaction records and reports nothing.
    ///
    /// If the Eager BVH update fails (for example out of memory), the edit
    /// still succeeds: the BVH keeps its pending changes and is treated like
    /// Lazy until [`Scene::update`], [`Scene::flush`] or a query updates it.
    ///
    /// `f` may fail with any error that converts into [`SceneError`]: a
    /// store error, or an [`OpsError`](fast_mesh_ops::OpsError) from a repair
    /// operation, which becomes [`SceneError::Ops`] (out-of-memory becomes
    /// [`SceneError::Store`], however it was raised). A closure whose body
    /// never fails cannot infer its error type (E0283) and must name it, for
    /// example `scene.edit(id, |_| Ok::<(), StoreError>(()))`.
    ///
    /// # Errors
    /// [`SceneError::UnknownMesh`] for a stale id; `f`'s error, converted
    /// (for example [`SceneError::Store`] or [`SceneError::Ops`]), when it
    /// fails; or [`SceneError::Store`] when the commit fails or there is no
    /// memory to record the patch. The transaction is then rolled back and
    /// the scene (including an open step) is unchanged.
    pub fn edit<R, E: Into<SceneError>>(
        &mut self,
        id: MeshId,
        f: impl FnOnce(&mut Transaction) -> std::result::Result<R, E>,
    ) -> Result<R> {
        self.drop_field_unit();
        let entry = self.entries.get_mut(id).ok_or(SceneError::UnknownMesh)?;
        // Make room first, so recording cannot fail after the commit.
        self.history.reserve()?;
        let mut tx = entry.mesh.begin_edit();
        // Dropping the transaction on error rolls it back.
        let r = f(&mut tx).map_err(Into::into)?;
        let patch = tx.commit()?;
        if patch.is_empty() {
            return Ok(r);
        }
        entry.record_changes(patch.changes());
        if !patch.changes().vertices_moved.is_empty() {
            entry.stroke.pause(&mut entry.mesh);
        }
        self.history
            .record(&mut self.entries, Change::Edit(id, patch));
        if let Some(entry) = self.entries.get_mut(id) {
            entry.after_change();
        }
        self.run_eager(Some(&[id]));
        Ok(r)
    }

    /// Opens a history step, or one more nesting level of the open step.
    /// Edits and placement changes until the matching [`Scene::end_step`]
    /// are undone and redone together, across meshes.
    pub fn begin_step(&mut self) {
        self.drop_field_unit();
        self.history.begin();
    }

    /// Ends one nesting level of the open step; the outermost call closes
    /// it. A step with no entries is not recorded. Closing may evict the
    /// oldest steps to meet the history budget.
    ///
    /// Returns `true` if the outermost step closed and pushed at least one
    /// change onto the undo stack; returns `false` while nested or when an
    /// empty step was dropped.
    ///
    /// # Errors
    /// [`SceneError::StepNotOpen`] when no step is open.
    pub fn end_step(&mut self) -> Result<bool> {
        self.drop_field_unit();
        self.history.end(&mut self.entries)
    }

    /// Reverts the open step's entries, in reverse order, and discards the
    /// step, however deeply nested (for example on Esc mid-drag). The
    /// reverts are reported and update BVHs like an undo.
    ///
    /// # Errors
    /// [`SceneError::StepNotOpen`] when no step is open. A store error (for
    /// example out of memory) leaves the meshes and the open step unchanged;
    /// [`SceneError::Corrupted`] means that even restoring them failed, with
    /// the consequences described for [`Scene::undo`].
    pub fn cancel_step(&mut self) -> Result<()> {
        self.drop_field_unit();
        let reverted = self.history.cancel(&mut self.entries);
        let (done, step) = self.after_corrupted(reverted)?;
        self.invalidate_all_strokes();
        self.absorb(done);
        self.history.discard(&step, &mut self.entries);
        Ok(())
    }

    /// Marks where the open step stands, for [`Scene::cancel_step_to_mark`].
    /// A step has one mark: a new one replaces the one before, and none
    /// outlives its step. Does nothing when no step is open.
    pub fn mark_step(&mut self) {
        self.drop_field_unit();
        if self.history.mark(&mut self.entries) {
            for (_, e) in self.entries.iter_mut() {
                e.stroke.mark();
            }
        }
    }

    /// Reverts what the open step recorded since [`Scene::mark_step`] (all of
    /// it when there is no mark), latest first, and keeps the step open with
    /// the rest: for a run of edits of which one failed, when the step also
    /// holds what came before the run. Only edits may have been made since:
    /// a placement or an entry of the application may have merged into one
    /// before the mark, which stays.
    ///
    /// A stroke ([`Scene::capture_stroke_state`]) that was on at the mark goes
    /// on, unless another one has begun on the mesh since.
    ///
    /// # Errors
    /// As for [`Scene::cancel_step`].
    pub fn cancel_step_to_mark(&mut self) -> Result<()> {
        self.drop_field_unit();
        let marked = self.history.is_marked();
        let reverted = self.history.cancel_to_mark(&mut self.entries);
        let (done, tail) = self.after_corrupted(reverted)?;
        self.absorb(done);
        for (_, e) in self.entries.iter_mut() {
            if marked {
                e.stroke.back_to_mark(&mut e.mesh);
            } else {
                e.stroke.invalidate_on_mesh(&mut e.mesh);
            }
        }
        self.history.discard(&tail, &mut self.entries);
        Ok(())
    }

    /// Passes a history result through; after [`SceneError::Corrupted`]
    /// (meshes flagged as fully changed) runs every Eager field and section
    /// entry first.
    fn after_corrupted<T>(&mut self, r: Result<T>) -> Result<T> {
        if r.as_ref().err() == Some(&SceneError::Corrupted) {
            self.invalidate_all_strokes();
            self.run_eager(None);
        }
        r
    }

    /// Updates the Eager fields and section entries involving `touched`
    /// (all with `None`), swallowing failures (§6.3).
    pub(crate) fn run_eager(&mut self, touched: Option<&[MeshId]>) {
        self.run_eager_fields(touched);
        self.run_eager_sections(touched);
    }

    /// Closes an open step, then undoes the latest step: its entries are
    /// reverted in reverse order, all or nothing. Returns `false` when there
    /// is nothing to undo. The changes are reported and reach the BVHs as
    /// for [`Scene::edit`]; a placement entry gets its old value back and is
    /// reported as `placement_changed`.
    ///
    /// A non-empty open step is the latest step, and it is undone even when
    /// it is larger than the whole history budget (Ctrl+Z mid-drag undoes
    /// the drag). The budget is applied afterwards, which may evict the
    /// oldest undo steps and, for a step larger than the budget, drop it
    /// from the redo stack again.
    ///
    /// A mesh the step added undoably is kept by the redo stack from now on
    /// and counts against the budget, which may drop the furthest redo steps,
    /// or this one (its meshes are then gone for good).
    ///
    /// # Errors
    /// A store error (for example out of memory): the meshes, both stacks
    /// and an open step are then unchanged (the step stays open).
    /// [`SceneError::Corrupted`] if restoring them after such an error
    /// failed too: the failed step is dropped from its stack (an open step
    /// is discarded), the meshes it edits may be partly changed, each of
    /// them is reported as fully changed (`changes: None`) and its BVH is
    /// rebuilt from scratch on its next update (right away for Eager), and
    /// each mesh with a placement entry in it is reported as
    /// `placement_changed`. The history may no longer match the meshes, so
    /// the caller should consider [`Scene::clear_history`].
    pub fn undo(&mut self) -> Result<bool> {
        self.drop_field_unit();
        let done = self.history.undo(&mut self.entries);
        let done = self.after_corrupted(done)?;
        self.invalidate_all_strokes();
        let undone = done.map(|d| self.absorb(d)).is_some();
        // Only once the step's meshes are settled: this may free some.
        self.history.trim_undone(&mut self.entries);
        Ok(undone)
    }

    /// Closes an open step, then redoes the latest undone step: its entries
    /// are re-applied in order, all or nothing. Returns `false` when there is
    /// nothing to redo. Reporting and errors as for [`Scene::undo`].
    ///
    /// # Errors
    /// As for [`Scene::undo`].
    pub fn redo(&mut self) -> Result<bool> {
        self.drop_field_unit();
        let done = self.history.redo(&mut self.entries);
        let done = self.after_corrupted(done)?;
        self.invalidate_all_strokes();
        let redone = done.map(|d| self.absorb(d)).is_some();
        self.history.trim_redone(&mut self.entries);
        Ok(redone)
    }

    /// True if [`Scene::undo`] would undo something, counting a non-empty
    /// open step.
    pub fn can_undo(&self) -> bool {
        self.history.can_undo()
    }

    /// True if [`Scene::redo`] would redo something.
    pub fn can_redo(&self) -> bool {
        self.history.can_redo()
    }

    /// Number of closed steps currently on the undo stack.
    pub fn undo_count(&self) -> usize {
        self.history.undo_len()
    }

    /// Number of steps currently on the redo stack.
    pub fn redo_count(&self) -> usize {
        self.history.redo_len()
    }

    /// Records an entry of the application's own in the history: in the open
    /// step, or as a step of its own when none is open. Recording drops the
    /// redo stack. It is undone, redone, cancelled and evicted with the
    /// changes of its step, in order with those of other steps;
    /// [`Scene::take_entry_events`] tells. The application has made its
    /// change already, and makes it and its reverse again on those events:
    /// the scene knows the entry's id and bytes only, and nothing in it
    /// changes.
    ///
    /// Within an open step, an entry right after one with the same
    /// [`HistoryEntry::merge`] key merges with it: undo then tells of the
    /// first, redo of the last, and those in between are dropped at once. Any
    /// other change in between starts a new run.
    ///
    /// # Errors
    /// [`SceneError::Store`] when there is no memory to record it. Nothing is
    /// recorded then, and the entry has no events.
    pub fn record_entry(&mut self, entry: HistoryEntry) -> Result<()> {
        self.drop_field_unit();
        self.history.reserve()?;
        self.history.record_app(&mut self.entries, entry);
        Ok(())
    }

    /// Takes what happened to the application's entries since the last call,
    /// in order. Take them after every [`Scene::undo`], [`Scene::redo`] and
    /// [`Scene::cancel_step`], whose changes of meshes they go with: undone
    /// entries of a step come in reverse order, redone ones in order, once
    /// the step has run as a whole (a step that fails has none). An entry is
    /// dropped when the history lets go of its step: to meet the budget, with
    /// the redo stack when something is recorded, with a cancelled step (once
    /// undone), by [`Scene::clear_history`], or after
    /// [`SceneError::Corrupted`].
    // Like `take_permanent`, it leaves an open field step unit alone.
    pub fn take_entry_events(&mut self) -> Vec<EntryEvent> {
        std::iter::from_fn(|| self.history.next_event()).collect()
    }

    /// The next of [`Scene::take_entry_events`], taken alone (and without
    /// allocating); `None` when there is none left.
    pub fn next_entry_event(&mut self) -> Option<EntryEvent> {
        self.history.next_event()
    }

    /// The most bytes the history may hold (see
    /// [`SceneOptions::history_budget`]).
    pub fn history_budget(&self) -> usize {
        self.history.budget()
    }

    /// Changes the most bytes the history may hold. A smaller budget is met
    /// at once: the oldest undo steps go first, then the redo steps furthest
    /// from being redone. An open step is kept, and meets the budget when it
    /// closes. The meshes in the scene are not changed; those out of it that
    /// a dropped step held are freed.
    ///
    /// # Errors
    /// None at present; the `Result` leaves room for future checks.
    pub fn set_history_budget(&mut self, bytes: usize) -> Result<()> {
        self.drop_field_unit();
        self.history.set_budget(&mut self.entries, bytes);
        Ok(())
    }

    /// The bytes the history holds now: its undo and redo steps and the open
    /// one.
    pub fn history_bytes(&self) -> u64 {
        self.history.held()
    }

    /// About the bytes an undoable removal of the mesh would hold
    /// ([`Scene::remove_mesh_undoable`]): one larger than
    /// [`Scene::history_budget`] is permanent.
    ///
    /// # Errors
    /// [`SceneError::UnknownMesh`] for a stale id.
    pub fn removal_bytes(&self, id: MeshId) -> Result<u64> {
        Ok(self.entry(id)?.byte_size() as u64 + self.links_byte_size(id) as u64)
    }

    /// Takes the steps the history let go of as they were made, undone or
    /// redone since the last call, oldest first: they are larger than the
    /// budget, so the step cannot be undone (or, just undone, not redone).
    /// Steps dropped later, to make room for others, are not among them, nor
    /// are those [`Scene::set_history_budget`] and [`Scene::clear_history`]
    /// drop. At most the latest 256 are kept for this call.
    // Draining reports changes nothing a field step unit looks at: unlike
    // the other `&mut self` methods, it leaves the open one alone.
    pub fn take_permanent(&mut self) -> Vec<PermanentStep> {
        self.history.take_permanent()
    }

    /// Whether [`Scene::take_permanent`] would return any.
    pub fn has_permanent(&self) -> bool {
        self.history.has_permanent()
    }

    /// Closes an open step, then drops every undo and redo step, releasing
    /// the slots their patches reserve. The meshes are not changed.
    ///
    /// # Errors
    /// None at present; the `Result` leaves room for future checks.
    pub fn clear_history(&mut self) -> Result<()> {
        self.drop_field_unit();
        self.history.clear(&mut self.entries);
        Ok(())
    }

    fn invalidate_all_strokes(&mut self) {
        for (_, e) in self.entries.iter_mut() {
            e.stroke.invalidate_on_mesh(&mut e.mesh);
        }
    }

    /// Feeds the outcome of an undo, redo or cancel into the reports and
    /// pending changes, then runs the Eager updates (BVHs, then fields and
    /// sections), as after an edit.
    ///
    /// An edit of a mesh the same step then parked (the undo of "add, then
    /// fill") still reaches its BVH's pending changes and its normals, so
    /// that they match the mesh when it is restored.
    fn absorb(&mut self, done: Vec<Done>) {
        for d in &done {
            match d {
                Done::Edit(id, c) => {
                    if let Some(e) = self.entries.get_any_mut(*id) {
                        e.record_changes(c);
                    }
                }
                Done::Placement(id) => {
                    if let Some(e) = self.entries.get_any_mut(*id) {
                        e.report_placement();
                    }
                }
                Done::Presence(_) => {}
            }
        }
        let mut touched = self.settle_presence(&done);
        for d in &done {
            let (Done::Edit(id, _) | Done::Placement(id) | Done::Presence(id)) = d;
            // Placement entries leave the BVHs alone.
            if !matches!(d, Done::Placement(_))
                && let Some(e) = self.entries.get_mut(*id)
            {
                e.after_change();
            }
            if self.entries.get(*id).is_some() && !touched.contains(id) {
                touched.push(*id);
            }
        }
        self.run_eager(Some(&touched));
    }

    /// Sets when the mesh's BVH is brought up to date. Switching to
    /// [`UpdateMode::Eager`] updates a stale BVH right away; if that update
    /// fails, the mode is still set and the BVH stays pending, as after a
    /// failed Eager update in [`Scene::edit`].
    ///
    /// # Errors
    /// [`SceneError::UnknownMesh`] for a stale id.
    pub fn set_mode(&mut self, id: MeshId, mode: UpdateMode) -> Result<()> {
        self.drop_field_unit();
        let entry = self.entry_mut(id)?;
        entry.mode = mode;
        entry.after_change();
        self.run_eager(Some(&[id]));
        Ok(())
    }

    /// When the mesh's BVH is brought up to date (see [`Scene::set_mode`]).
    ///
    /// # Errors
    /// [`SceneError::UnknownMesh`] for a stale id.
    pub fn mode(&self, id: MeshId) -> Result<UpdateMode> {
        Ok(self.entry(id)?.mode)
    }

    /// Brings the mesh's BVH, and its normals if they are on, up to date
    /// now, whatever its mode. Eager fields involving the mesh that were
    /// left stale (for example by this BVH being a stale Manual one) then
    /// catch up, unless Eager field updates are deferred (see
    /// [`Scene::set_defer_fields`]): they then stay due. Every stale section
    /// entry of the mesh catches up too, whatever its mode.
    ///
    /// # Errors
    /// [`SceneError::UnknownMesh`], or a BVH or memory error from the update
    /// of the BVH or the normals (both are attempted). On error they keep
    /// their pending changes. Then the first section error (for example out
    /// of memory); such entries stay stale.
    pub fn update(&mut self, id: MeshId) -> Result<()> {
        self.drop_field_unit();
        let entry = self.entry_mut(id)?;
        let bvh = entry.update_bvh();
        let normals = entry.update_normals();
        bvh.and(normals)?;
        self.run_eager_fields(Some(&[id]));
        self.run_sections(|_| true, Some(&[id]))
    }

    /// Brings every Lazy BVH up to date, and every Eager one left stale by a
    /// failed update, and the same for the normals (see
    /// [`Scene::set_normals`]); then does the same for the fields, which
    /// follow the mode of the mesh they are on (see
    /// [`Scene::update_fields`]), and for the section entries, which follow
    /// the mode of their mesh (see [`Scene::update_sections`]). Manual BVHs,
    /// and fields and section entries on Manual meshes, are left alone.
    ///
    /// # Errors
    /// The first BVH, memory or field error, for example
    /// [`SceneError::StaleBvh`] for a field measured to a stale Manual mesh:
    /// such a field makes every `flush` return `StaleBvh` until that BVH is
    /// brought up to date with [`Scene::update`]. Every mesh and field is
    /// still attempted; those that failed keep their pending changes.
    pub fn flush(&mut self) -> Result<()> {
        self.drop_field_unit();
        let mut first = Ok(());
        for (_, entry) in self.entries.iter_mut() {
            if entry.mode != UpdateMode::Manual {
                let bvh = entry.update_bvh();
                let normals = entry.update_normals();
                if first.is_ok() {
                    first = bvh.and(normals);
                }
            }
        }
        let r = self.run_fields(|mode| mode != UpdateMode::Manual, None);
        if first.is_ok() {
            first = r;
        }
        let r = self.run_sections(|mode| mode != UpdateMode::Manual, None);
        if first.is_ok() {
            first = r;
        }
        first
    }

    /// Everything that happened to the meshes since the last call, one entry
    /// per affected mesh in id order, then resets every report of the
    /// default subscriber. Other subscribers keep theirs (see
    /// [`Scene::subscribe`]).
    ///
    /// A mesh added and removed between two calls is not reported, and
    /// neither is a mesh whose changes cancel out (for example vertices added
    /// and removed again).
    pub fn take_changes(&mut self) -> Vec<MeshChanges> {
        self.drop_field_unit();
        // The default subscriber is always first.
        self.take_at(0)
    }

    /// Adds a consumer of change reports and returns its id. It starts with
    /// a clean report for every mesh, so it sees only what happens from now
    /// on, except for colours: a mesh that already has a colouring starts
    /// with `colors_dirty: None`, so the subscriber reads every colour once.
    /// It drains its reports with [`Scene::take_changes_for`]. Every
    /// subscriber is told about the same changes, merged the same way.
    /// A subscriber that never drains keeps accumulating reports (merged
    /// change sets and removals) until it is drained or unsubscribed.
    pub fn subscribe(&mut self) -> SubscriberId {
        self.drop_field_unit();
        let id = SubscriberId(self.next_subscriber);
        self.next_subscriber += 1;
        for (_, entry) in self.entries.iter_mut() {
            let mut report = Report::clean();
            if entry.coloring.is_some() {
                report.colors_dirty = None;
            }
            entry.reports.push(report);
        }
        // A parked mesh's reports are replaced when it is restored.
        for entry in self.entries.parked_mut() {
            entry.reports.push(Report::clean());
        }
        self.subscribers.push(Subscriber {
            id,
            removed: Vec::new(),
        });
        id
    }

    /// Removes a subscriber and drops its pending reports. Its id is
    /// rejected from then on.
    ///
    /// # Errors
    /// [`SceneError::InvalidInput`] for an unknown or already removed id, or
    /// for the default subscriber (which backs [`Scene::take_changes`]).
    pub fn unsubscribe(&mut self, id: SubscriberId) -> Result<()> {
        self.drop_field_unit();
        if id == SubscriberId::DEFAULT {
            return Err(SceneError::InvalidInput(
                "the default subscriber cannot be removed",
            ));
        }
        let i = self.subscriber_index(id)?;
        self.subscribers.remove(i);
        for (_, entry) in self.entries.iter_mut() {
            entry.reports.remove(i);
        }
        for entry in self.entries.parked_mut() {
            entry.reports.remove(i);
        }
        Ok(())
    }

    /// [`Scene::take_changes`] for subscriber `id`: everything that happened
    /// to the meshes since its last call (or since it subscribed), one entry
    /// per affected mesh in id order, then resets its reports.
    ///
    /// # Errors
    /// [`SceneError::InvalidInput`] for an unknown or removed subscriber.
    pub fn take_changes_for(&mut self, id: SubscriberId) -> Result<Vec<MeshChanges>> {
        self.drop_field_unit();
        let i = self.subscriber_index(id)?;
        Ok(self.take_at(i))
    }

    fn subscriber_index(&self, id: SubscriberId) -> Result<usize> {
        self.subscribers
            .binary_search_by_key(&id, |s| s.id)
            .map_err(|_| SceneError::InvalidInput("unknown or removed subscriber"))
    }

    /// Drains the reports of the subscriber at index `i`.
    fn take_at(&mut self, i: usize) -> Vec<MeshChanges> {
        let mut out = std::mem::take(&mut self.subscribers[i].removed);
        for (id, entry) in self.entries.iter_mut() {
            let r = &mut entry.reports[i];
            if r.is_clean() {
                *r = Report::clean();
            } else {
                out.push(r.take(id, false));
            }
        }
        out.sort_by_key(|c| c.id);
        out
    }

    /// Adds a channel to the mesh, filled with its default value. Not
    /// undoable, as in the store; reported in
    /// [`MeshChanges::channels_written`]. Names starting with `field:` are
    /// reserved for the scene's fields.
    ///
    /// # Errors
    /// [`SceneError::InvalidInput`] for a reserved name,
    /// [`SceneError::UnknownMesh`], or the store's error (for example a
    /// duplicate name). The scene is unchanged on error.
    pub fn add_channel(&mut self, id: MeshId, desc: ChannelDesc) -> Result<()> {
        self.drop_field_unit();
        check_name(&desc.name)?;
        let entry = self.entry_mut(id)?;
        let name = desc.name.clone();
        entry.mesh.add_channel(desc)?;
        entry.report_channel(&name);
        Ok(())
    }

    /// Records the mesh's rest sizes for
    /// [`split_stretched`](fast_mesh_ops::stretch::split_stretched); see
    /// [`capture_rest_sizes`](fast_mesh_ops::stretch::capture_rest_sizes). Not
    /// an edit: no undo step and no change report, since no geometry changed
    /// and nothing draws this channel. With `only_if_missing`, valid rest sizes
    /// stay as they are ([`ensure_rest_sizes`](fast_mesh_ops::stretch::ensure_rest_sizes)).
    ///
    /// # Errors
    /// [`SceneError::UnknownMesh`], or [`SceneError::Ops`] when memory runs out.
    pub fn capture_rest_sizes(&mut self, id: MeshId, only_if_missing: bool) -> Result<()> {
        self.drop_field_unit();
        let entry = self.entry_mut(id)?;
        if only_if_missing {
            fast_mesh_ops::stretch::ensure_rest_sizes(&mut entry.mesh)?;
        } else {
            fast_mesh_ops::stretch::capture_rest_sizes(&mut entry.mesh)?;
        }
        Ok(())
    }

    /// Arms a lazy `O(1)` stroke-start position and smooth-normal snapshot on
    /// mesh `id` for subsequent [`Scene::dab`] calls (`InflateMethod::StrokeNormal`
    /// and `GrabOptions { from_stroke: true }`).
    ///
    /// Not an edit: records no undo step and reports no change. With
    /// `only_if_missing`, an already-active stroke snapshot stays as it is.
    /// Non-[`Scene::split_stretched`] topology edits, [`Scene::undo`],
    /// [`Scene::redo`], [`Scene::cancel_step`], and [`Scene::compact`]
    /// invalidate the snapshot cleanly; [`Scene::cancel_step_to_mark`] brings
    /// back the one of the mark.
    ///
    /// # Errors
    /// [`SceneError::UnknownMesh`] for a stale id.
    pub fn capture_stroke_state(&mut self, id: MeshId, only_if_missing: bool) -> Result<()> {
        self.drop_field_unit();
        let entry = self.entry_mut(id)?;
        entry.stroke.begin(&mut entry.mesh, only_if_missing);
        Ok(())
    }

    /// Runs [`split_stretched`](fast_mesh_ops::stretch::split_stretched) on
    /// mesh `id` as one undoable edit while carrying any active
    /// [`Scene::capture_stroke_state`] snapshot across newly split midpoint
    /// vertices in `O(splits)`.
    ///
    /// # Errors
    /// As for [`Scene::edit`] with [`fast_mesh_ops::stretch::split_stretched`].
    pub fn split_stretched(
        &mut self,
        id: MeshId,
        options: &StretchOptions,
    ) -> Result<StretchReport> {
        self.drop_field_unit();
        let entry = self.entries.get_mut(id).ok_or(SceneError::UnknownMesh)?;

        let valid_opts = options.region.radius.is_finite()
            && options.region.radius > 0.0
            && options.region.center.iter().all(|c| c.is_finite())
            && options.limit.is_finite()
            && options.limit > 1.0
            && options.sharp_angle > 0.0
            && options.sharp_angle <= 180.0
            && entry.mesh.channel(REST_SIZE_CHANNEL).is_some();

        if entry.stroke.epoch != 0 && valid_opts {
            entry.mesh.ensure_incidence()?;
            let mut seeds: Vec<VertexId> = Vec::new();
            let bvh_ok = if entry.mode == UpdateMode::Manual && !entry.is_current() {
                false
            } else {
                entry.update_bvh().is_ok()
                    && vertices_in(
                        &entry.mesh,
                        &entry.bvh,
                        &QueryRegion::Sphere {
                            center: options.region.center,
                            radius: options.region.radius,
                        },
                        &mut seeds,
                    )
                    .is_ok()
            };
            if !bvh_ok {
                seeds.clear();
                let r2 = f64::from(options.region.radius) * f64::from(options.region.radius);
                let c = options.region.center.map(f64::from);
                let positions = entry.mesh.positions();
                for (v, p) in positions.iter().enumerate() {
                    let vid = v as VertexId;
                    if !entry.mesh.is_vertex_alive(vid) {
                        continue;
                    }
                    let dx = f64::from(p[0]) - c[0];
                    let dy = f64::from(p[1]) - c[1];
                    let dz = f64::from(p[2]) - c[2];
                    if dx * dx + dy * dy + dz * dz <= r2 {
                        try_reserve_extra(&mut seeds, 1)?;
                        seeds.push(vid);
                    }
                }
            }
            entry
                .stroke
                .capture_region_with_one_ring(&entry.mesh, &seeds)?;
        }

        self.history.reserve()?;
        let mut tx = entry.mesh.begin_edit();
        let report = fast_mesh_ops::stretch::split_stretched(&mut tx, options)?;
        let prepared = if entry.stroke.epoch != 0 && !report.vertices.is_empty() {
            Some(
                entry
                    .stroke
                    .prepare_splits(tx.mesh().vertex_slots(), &report.vertices)?,
            )
        } else {
            None
        };
        let patch = tx.commit()?;
        if patch.is_empty() {
            return Ok(report);
        }
        entry.stroke.forget(&patch.changes().vertices_added);
        if let Some(prep) = &prepared {
            entry
                .stroke
                .apply_splits_reserved(entry.mesh.positions(), &report.vertices, prep);
        }
        entry.record_changes_keeping_stroke(patch.changes());
        self.history
            .record(&mut self.entries, Change::Edit(id, patch));
        if let Some(entry) = self.entries.get_mut(id) {
            entry.after_change();
        }
        self.run_eager(Some(&[id]));
        Ok(report)
    }

    /// Builds the mesh's vertex index if it is not cached, so that an operation
    /// run next can follow it instead of scanning every triangle.
    ///
    /// # Errors
    /// [`SceneError::UnknownMesh`], or the store's error when memory runs out.
    pub fn ensure_incidence(&mut self, id: MeshId) -> Result<()> {
        self.drop_field_unit();
        self.entry_mut(id)?.mesh.ensure_incidence()?;
        Ok(())
    }

    /// Removes a channel from the mesh and returns its description. Not
    /// undoable, as in the store; reported in
    /// [`MeshChanges::channels_written`]. Recorded patches skip the removed
    /// channel from then on, so undo and redo will not restore the values of
    /// a removed source channel.
    ///
    /// # Errors
    /// [`SceneError::InvalidInput`] for a reserved name (starting with
    /// `field:`), [`SceneError::UnknownMesh`], or the store's error for an
    /// unknown name.
    pub fn remove_channel(&mut self, id: MeshId, name: &str) -> Result<ChannelDesc> {
        self.drop_field_unit();
        check_name(name)?;
        let entry = self.entry_mut(id)?;
        let desc = entry.mesh.remove_channel(name)?;
        entry.report_channel(name);
        Ok(desc)
    }

    /// Writable values of a derived channel. Writes are not undoable, as in
    /// the store. The call itself is reported in
    /// [`MeshChanges::channels_written`], since the slice may be written
    /// after it returns.
    ///
    /// # Errors
    /// [`SceneError::InvalidInput`] for a reserved name (starting with
    /// `field:`), [`SceneError::UnknownMesh`], or the store's error for an
    /// unknown or non-derived channel.
    pub fn derived_channel_mut(&mut self, id: MeshId, name: &str) -> Result<&mut [f32]> {
        self.drop_field_unit();
        check_name(name)?;
        let entry = self.entry_mut(id)?;
        // Look the channel up first, so a failed call reports nothing.
        entry.mesh.derived_channel_mut(name)?;
        entry.report_channel(name);
        Ok(entry.mesh.derived_channel_mut(name)?)
    }

    /// Removes the mesh's dead slots and renumbers the rest (see
    /// [`Mesh::compact`]). The mesh's recorded patches no longer apply, so
    /// its edit entries leave the undo and redo stacks and an open step;
    /// steps left empty are dropped. Its placement entries stay valid and
    /// are kept. Nothing is released: the reserved slots no longer exist.
    /// Its BVH is rebuilt whatever its mode, and the next
    /// [`Scene::take_changes`] reports it as fully changed (`changes: None`,
    /// `colors_dirty: None`, `normals_dirty: None`). Its field channels and
    /// colours are remapped with it, and its normals recomputed in full,
    /// whatever its mode; the fields involving it are recomputed in full on
    /// their next update, and so are its section entries.
    ///
    /// If the rebuild (or the normals) fails, compaction still succeeds and
    /// the BVH (or the normals) stays pending, as after a failed Eager
    /// update in [`Scene::edit`].
    ///
    /// # Errors
    /// [`SceneError::UnknownMesh`], or a store error from the compaction; the
    /// scene is then unchanged.
    pub fn compact(&mut self, id: MeshId) -> Result<Remap> {
        self.drop_field_unit();
        let entry = self.entries.get_mut(id).ok_or(SceneError::UnknownMesh)?;
        let remap = entry.mesh.compact()?;
        entry.stroke.invalidate_on_mesh(&mut entry.mesh);
        // The slots of dropped patches no longer exist: nothing to release.
        self.history.forget(id, None);
        self.collision.drop_rest_state(id);
        // Every slot id changed; the BVH update rebuilds from scratch because
        // the mesh's epoch changed, whatever the pending changes say.
        entry.pending = Some(ChangeSet::default());
        entry.report_everything();
        let _ = entry.update_bvh();
        // The slot count changed under the normals: recompute them now.
        let _ = entry.update_normals();
        // The field channels were remapped with the mesh; so are the colours
        // and the fields' nearest targets.
        entry.recolor_all();
        for f in self.fields.iter_mut().filter(|f| f.desc.on == id) {
            let old = std::mem::take(&mut f.nearest);
            let mut nearest = Vec::new();
            // Without the memory, it stays empty (every slot "none") until
            // the field's next update, which recomputes every vertex.
            if nearest.try_reserve_exact(entry.mesh.vertex_slots()).is_ok() {
                nearest.resize(entry.mesh.vertex_slots(), u32::MAX);
                for (v, n) in old.into_iter().enumerate() {
                    if let Some(w) = remap.vertex(v as VertexId) {
                        nearest[w as usize] = n;
                    }
                }
            }
            f.nearest = nearest;
        }
        self.run_eager(Some(&[id]));
        Ok(remap)
    }

    pub(crate) fn entry(&self, id: MeshId) -> Result<&Entry> {
        self.entries.get(id).ok_or(SceneError::UnknownMesh)
    }

    /// The mesh behind `id`.
    ///
    /// # Errors
    /// [`SceneError::UnknownMesh`] for a stale id.
    pub fn mesh(&self, id: MeshId) -> Result<&Mesh> {
        Ok(&self.entry(id)?.mesh)
    }

    /// The ids of all meshes, in index order.
    pub fn ids(&self) -> impl Iterator<Item = MeshId> {
        self.entries.iter().map(|(id, _)| id)
    }

    /// The id of the live mesh with this [`MeshId::index`] and
    /// [`MeshId::generation`], or `None` when there is none (never added,
    /// or removed). For ids passed back across an FFI boundary: a stale or
    /// made-up pair cannot become a live id.
    pub fn mesh_id(&self, index: u32, generation: u32) -> Option<MeshId> {
        self.entries.live_id(index, generation)
    }

    /// Where the mesh sits in the world.
    ///
    /// # Errors
    /// [`SceneError::UnknownMesh`] for a stale id.
    pub fn placement(&self, id: MeshId) -> Result<Placement> {
        Ok(self.entry(id)?.placement)
    }

    /// Moves the mesh. Stores the placement, reports it as
    /// `placement_changed` and records the old and new value in the history
    /// (in the open step, or as a step of its own), which drops the redo
    /// stack. Setting the current placement again records and reports
    /// nothing. No BVH is touched; Eager fields and section entries
    /// involving the mesh are updated (a failure leaves them stale).
    ///
    /// Within an open step, consecutive placement changes of the same mesh
    /// merge into one entry that keeps the first old value and the last new
    /// one, so a drag of any length records one entry and undo still
    /// restores the placement from before the drag. Any other entry in
    /// between (an edit, or another mesh's placement) starts a new entry.
    ///
    /// # Errors
    /// [`SceneError::UnknownMesh`], [`SceneError::InvalidInput`] when the
    /// rotation is not a proper rotation or the scale is not finite and
    /// positive, or [`SceneError::Store`] when there is no memory to record
    /// it. The scene is unchanged on error.
    pub fn set_placement(&mut self, id: MeshId, placement: Placement) -> Result<()> {
        self.drop_field_unit();
        placement.validate()?;
        let entry = self.entries.get_mut(id).ok_or(SceneError::UnknownMesh)?;
        let old = entry.placement;
        if old == placement {
            return Ok(());
        }
        self.history.reserve()?;
        entry.placement = placement;
        entry.report_placement();
        self.history
            .record_placement(&mut self.entries, id, old, placement);
        self.run_eager(Some(&[id]));
        Ok(())
    }

    /// Whether the mesh's BVH is up to date with the mesh.
    ///
    /// # Errors
    /// [`SceneError::UnknownMesh`] for a stale id.
    pub fn is_current(&self, id: MeshId) -> Result<bool> {
        Ok(self.entry(id)?.is_current())
    }

    /// The box around the vertices the live triangles use, in the mesh's
    /// stored local coordinates, or `None` without live triangles. Dead
    /// slots keep stale positions, and a live vertex no live triangle uses
    /// is not drawn either, so neither widens it.
    ///
    /// # Errors
    /// [`SceneError::UnknownMesh`] for a stale id.
    pub fn bounds(&self, id: MeshId) -> Result<Option<Aabb>> {
        let mesh = self.mesh(id)?;
        let positions = mesh.positions();
        let mut out = Aabb::EMPTY;
        for t in 0..mesh.triangle_slots() as u32 {
            // Dead slots read `0, 0, 0`, which would pull in vertex 0, so
            // only alive triangles count.
            if let Some(tri) = mesh.triangle(t) {
                out.grow(&Aabb::of_triangle(positions, tri));
            }
        }
        if out.is_empty() {
            Ok(None)
        } else {
            Ok(Some(out))
        }
    }

    /// Makes the BVHs a query needs current (§15.4): those of `only`, or of
    /// every mesh when `None`. Every non-Manual BVH among them is updated
    /// (Lazy ones, and Eager ones left stale by a failed update); then a
    /// stale Manual BVH, including one flagged for a rebuild, fails the
    /// query with [`SceneError::StaleBvh`] for the lowest such id. Ids in
    /// `only` must be known.
    ///
    /// # Errors
    /// The first BVH or memory error from an update, then
    /// [`SceneError::StaleBvh`].
    pub(crate) fn prepare(&mut self, only: Option<&[MeshId]>) -> Result<()> {
        let mut stale: Option<MeshId> = None;
        let mut bring = |id: MeshId, entry: &mut Entry| {
            if entry.mode != UpdateMode::Manual {
                entry.update_bvh()?;
            } else if !entry.is_current() && stale.is_none_or(|s| id < s) {
                stale = Some(id);
            }
            Ok::<(), SceneError>(())
        };
        match only {
            None => {
                for (id, entry) in self.entries.iter_mut() {
                    bring(id, entry)?;
                }
            }
            // By id, not by a search of `only` for every mesh of the scene.
            Some(ids) => {
                for &id in ids {
                    if let Some(entry) = self.entries.get_mut(id) {
                        bring(id, entry)?;
                    }
                }
            }
        }
        match stale {
            Some(id) => Err(SceneError::StaleBvh(id)),
            None => Ok(()),
        }
    }
}

/// The channel-name prefix reserved for the scene's fields.
pub(crate) const FIELD_PREFIX: &str = "field:";

/// Rejects a channel name in the reserved `field:` namespace.
fn check_name(name: &str) -> Result<()> {
    if name.starts_with(FIELD_PREFIX) {
        return Err(SceneError::InvalidInput(
            "channel names starting with `field:` are reserved",
        ));
    }
    Ok(())
}

/// Test-only fault injection for the Scene's calls into lower crates, whose
/// own fault hooks are crate-private.
#[cfg(test)]
pub(crate) mod fault {
    use std::cell::Cell;

    use fast_mesh_bvh::BvhError;
    use fast_mesh_store::StoreError;

    thread_local! {
        /// Calls to `Bvh::update` left before the one that fails.
        static BVH_UPDATE: Cell<Option<u32>> = const { Cell::new(None) };
    }

    /// Makes the `n`th coming `Bvh::update` call (1 = the next) fail with
    /// `OutOfMemory` without reaching the BVH. Fires once.
    pub(crate) fn fail_bvh_update_on(n: u32) {
        assert!(n > 0);
        BVH_UPDATE.with(|c| c.set(Some(n - 1)));
    }

    thread_local! {
        /// Patch apply/revert calls counted since the first pending fault.
        static PATCH_CALLS: Cell<u32> = const { Cell::new(0) };
        /// Bit `k` set: call `k` (counted in `PATCH_CALLS`) fails.
        static PATCH_FAILS: Cell<u64> = const { Cell::new(0) };
    }

    /// Makes the `n`th coming patch apply or revert of a history entry
    /// (1 = the next) fail with the store's `OutOfMemory` without reaching
    /// the store. Fires once; several calls arm several failures, each
    /// counted from now.
    pub(crate) fn fail_patch_on(n: u32) {
        let at = PATCH_CALLS.with(Cell::get) + n;
        assert!(n > 0 && at < 64);
        PATCH_FAILS.with(|f| f.set(f.get() | 1 << at));
    }

    /// Checked just before every patch apply or revert of a history entry.
    pub(crate) fn before_patch() -> Result<(), StoreError> {
        let fails = PATCH_FAILS.with(Cell::get);
        if fails == 0 {
            return Ok(());
        }
        let call = PATCH_CALLS.with(|c| {
            c.set(c.get() + 1);
            c.get()
        });
        if fails & 1 << call == 0 {
            return Ok(());
        }
        let left = fails & !(1 << call);
        PATCH_FAILS.with(|f| f.set(left));
        if left == 0 {
            PATCH_CALLS.with(|c| c.set(0));
        }
        Err(StoreError::OutOfMemory)
    }

    thread_local! {
        /// Rebuilds of a BVH flagged for one (after `Corrupted`).
        static REBUILDS: Cell<u32> = const { Cell::new(0) };
    }

    /// Counts one rebuild of a flagged BVH.
    pub(crate) fn count_rebuild() {
        REBUILDS.with(|c| c.set(c.get() + 1));
    }

    /// Rebuilds of flagged BVHs on this thread since the last call.
    pub(crate) fn take_rebuilds() -> u32 {
        REBUILDS.with(|c| c.replace(0))
    }

    /// Checked just before every `Bvh::update` call.
    pub(crate) fn before_bvh_update() -> Result<(), BvhError> {
        BVH_UPDATE.with(|c| match c.get() {
            Some(0) => {
                c.set(None);
                Err(BvhError::OutOfMemory)
            }
            Some(n) => {
                c.set(Some(n - 1));
                Ok(())
            }
            None => Ok(()),
        })
    }

    thread_local! {
        /// History reservations left before the one that fails.
        static RESERVE: Cell<Option<u32>> = const { Cell::new(None) };
    }

    /// Makes the `n`th coming history reservation (1 = the next) fail with
    /// `OutOfMemory`. Fires once.
    pub(crate) fn fail_reserve_on(n: u32) {
        assert!(n > 0);
        RESERVE.with(|c| c.set(Some(n - 1)));
    }

    /// Checked just before every history reservation.
    pub(crate) fn before_reserve() -> Result<(), StoreError> {
        RESERVE.with(|c| match c.get() {
            Some(0) => {
                c.set(None);
                Err(StoreError::OutOfMemory)
            }
            Some(n) => {
                c.set(Some(n - 1));
                Ok(())
            }
            None => Ok(()),
        })
    }

    thread_local! {
        /// `find_contacts` narrow phases left before the one that fails.
        static CONTACT: Cell<Option<u32>> = const { Cell::new(None) };
    }

    /// Makes the `n`th coming `find_contacts` narrow phase (1 = the next)
    /// fail with `OutOfMemory`. Fires once.
    pub(crate) fn fail_contact_on(n: u32) {
        assert!(n > 0);
        CONTACT.with(|c| c.set(Some(n - 1)));
    }

    /// Checked just before every `find_contacts` narrow phase.
    pub(crate) fn before_contact() -> Result<(), StoreError> {
        CONTACT.with(|c| match c.get() {
            Some(0) => {
                c.set(None);
                Err(StoreError::OutOfMemory)
            }
            Some(n) => {
                c.set(Some(n - 1));
                Ok(())
            }
            None => Ok(()),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tri() -> Mesh {
        Mesh::from_buffers(&[0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0], &[0, 1, 2]).unwrap()
    }

    #[test]
    fn stale_ids_are_rejected() {
        let mut scene = Scene::new(SceneOptions::default());
        let a = scene.add_mesh(tri(), MeshOptions::default()).unwrap();
        assert!(scene.mesh(a).is_ok());
        assert!(scene.remove_mesh(a).is_ok());
        assert_eq!(scene.mesh(a).err(), Some(SceneError::UnknownMesh));
        assert_eq!(scene.placement(a).err(), Some(SceneError::UnknownMesh));
        assert_eq!(
            scene.set_placement(a, Placement::IDENTITY),
            Err(SceneError::UnknownMesh)
        );
        assert_eq!(scene.is_current(a).err(), Some(SceneError::UnknownMesh));
        assert_eq!(scene.remove_mesh(a).err(), Some(SceneError::UnknownMesh));
        // The slot is reused, but the old id still does not match.
        let b = scene.add_mesh(tri(), MeshOptions::default()).unwrap();
        assert_ne!(a, b);
        assert_eq!(scene.mesh(a).err(), Some(SceneError::UnknownMesh));
        assert!(scene.mesh(b).is_ok());
    }

    #[test]
    fn mesh_id_from_parts_only_for_live_meshes() {
        let mut scene = Scene::new(SceneOptions::default());
        let a = scene.add_mesh(tri(), MeshOptions::default()).unwrap();
        assert_eq!(scene.mesh_id(a.index(), a.generation()), Some(a));
        assert_eq!(scene.mesh_id(a.index(), a.generation() + 1), None);
        assert_eq!(scene.mesh_id(a.index() + 1, 0), None);
        scene.remove_mesh(a).unwrap();
        assert_eq!(scene.mesh_id(a.index(), a.generation()), None);
        // The reused slot answers only for its new generation.
        let b = scene.add_mesh(tri(), MeshOptions::default()).unwrap();
        assert_eq!(b.index(), a.index());
        assert_eq!(scene.mesh_id(b.index(), b.generation()), Some(b));
        assert_eq!(scene.mesh_id(a.index(), a.generation()), None);
    }

    #[test]
    fn ids_iterate_in_index_order() {
        let mut scene = Scene::new(SceneOptions::default());
        let ids: Vec<_> = (0..4)
            .map(|_| scene.add_mesh(tri(), MeshOptions::default()).unwrap())
            .collect();
        scene.remove_mesh(ids[1]).unwrap();
        assert_eq!(scene.ids().collect::<Vec<_>>(), [ids[0], ids[2], ids[3]]);
        let again = scene.add_mesh(tri(), MeshOptions::default()).unwrap();
        // Reuses index 1, so it iterates between ids[0] and ids[2].
        assert_eq!(
            scene.ids().collect::<Vec<_>>(),
            [ids[0], again, ids[2], ids[3]]
        );
    }

    #[test]
    fn placement_round_trip_and_validation() {
        let mut scene = Scene::new(SceneOptions::default());
        let bad = Placement {
            translation: [f64::NAN, 0.0, 0.0],
            ..Placement::IDENTITY
        };
        let opts = MeshOptions {
            placement: bad,
            ..MeshOptions::default()
        };
        assert!(matches!(
            scene.add_mesh(tri(), opts),
            Err(SceneError::InvalidInput(_))
        ));
        assert_eq!(scene.ids().count(), 0);
        let id = scene.add_mesh(tri(), MeshOptions::default()).unwrap();
        let moved = Placement {
            translation: [1.0, 2.0, 3.0],
            ..Placement::IDENTITY
        };
        scene.set_placement(id, moved).unwrap();
        assert_eq!(scene.placement(id), Ok(moved));
        assert!(scene.set_placement(id, bad).is_err());
        assert_eq!(scene.placement(id), Ok(moved));
        assert_eq!(scene.is_current(id), Ok(true));
    }

    #[test]
    fn scaled_placement_undoes_and_rejects_bad_scales() {
        let mut scene = Scene::new(SceneOptions::default());
        let id = scene.add_mesh(tri(), MeshOptions::default()).unwrap();
        scene.take_changes();
        let scaled = Placement {
            translation: [1.0, 2.0, 3.0],
            scale: [2.0, 0.5, 1.0],
            ..Placement::IDENTITY
        };
        scene.set_placement(id, scaled).unwrap();
        assert_eq!(scene.placement(id), Ok(scaled));
        assert!(scene.take_changes()[0].placement_changed);
        // Undo restores the identity scale; redo brings the scaled one back.
        assert_eq!(scene.undo(), Ok(true));
        assert_eq!(scene.placement(id), Ok(Placement::IDENTITY));
        assert_eq!(scene.redo(), Ok(true));
        assert_eq!(scene.placement(id), Ok(scaled));
        // A drag's consecutive scales merge into one history entry.
        scene.begin_step();
        scene
            .set_placement(
                id,
                Placement {
                    scale: [3.0, 0.5, 1.0],
                    ..scaled
                },
            )
            .unwrap();
        scene
            .set_placement(
                id,
                Placement {
                    scale: [4.0, 0.5, 1.0],
                    ..scaled
                },
            )
            .unwrap();
        scene.end_step().unwrap();
        assert_eq!(scene.undo(), Ok(true));
        assert_eq!(scene.placement(id), Ok(scaled));
        // Zero, negative and non-finite scales are rejected.
        for scale in [
            [0.0, 1.0, 1.0],
            [1.0, -1.0, 1.0],
            [f64::NAN, 1.0, 1.0],
            [1.0, f64::INFINITY, 1.0],
        ] {
            let bad = Placement {
                scale,
                ..Placement::IDENTITY
            };
            assert!(
                matches!(
                    scene.set_placement(id, bad),
                    Err(SceneError::InvalidInput(_))
                ),
                "scale {scale:?}"
            );
            assert_eq!(scene.placement(id), Ok(scaled));
        }
    }

    #[test]
    fn mode_getter_follows_set_mode() {
        let mut scene = Scene::new(SceneOptions::default());
        let id = scene.add_mesh(tri(), MeshOptions::default()).unwrap();
        assert_eq!(scene.mode(id), Ok(UpdateMode::Eager));
        scene.set_mode(id, UpdateMode::Lazy).unwrap();
        assert_eq!(scene.mode(id), Ok(UpdateMode::Lazy));
        scene.set_mode(id, UpdateMode::Manual).unwrap();
        assert_eq!(scene.mode(id), Ok(UpdateMode::Manual));
        scene.remove_mesh(id).unwrap();
        assert_eq!(scene.mode(id).err(), Some(SceneError::UnknownMesh));
    }

    #[test]
    fn bounds_cover_live_triangles_only() {
        let mut scene = Scene::new(SceneOptions::default());
        let id = scene.add_mesh(tri(), MeshOptions::default()).unwrap();
        let b = scene.bounds(id).unwrap().unwrap();
        assert_eq!(b.min, [0.0, 0.0, 0.0]);
        assert_eq!(b.max, [1.0, 1.0, 0.0]);
        // A live vertex no live triangle uses does not widen them.
        scene
            .edit(id, |tx| tx.add_vertices(&[[50.0, 50.0, 50.0]]))
            .unwrap();
        let b = scene.bounds(id).unwrap().unwrap();
        assert_eq!((b.min, b.max), ([0.0, 0.0, 0.0], [1.0, 1.0, 0.0]));
        // Without live triangles there are no bounds, whatever the slots hold.
        scene.edit(id, |tx| tx.remove_triangles(&[0])).unwrap();
        assert_eq!(scene.bounds(id), Ok(None));
        scene.remove_mesh(id).unwrap();
        assert_eq!(scene.bounds(id).err(), Some(SceneError::UnknownMesh));
    }

    #[test]
    fn lazy_and_manual_adds_defer_the_bvh_build() {
        let mut scene = Scene::new(SceneOptions::default());
        let deferred = |mode| MeshOptions {
            mode,
            defer_bvh: true,
            ..MeshOptions::default()
        };
        // Without the flag, and for Eager with it, the BVH builds up front.
        let eager = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        assert_eq!(scene.is_current(eager), Ok(true));
        let eager_flagged = scene
            .add_mesh(grid(2), deferred(UpdateMode::Eager))
            .unwrap();
        assert_eq!(scene.is_current(eager_flagged), Ok(true));
        let lazy = scene.add_mesh(grid(4), deferred(UpdateMode::Lazy)).unwrap();
        // No BVH was built: not current, and the raw BVH is refused.
        assert_eq!(scene.mode(lazy), Ok(UpdateMode::Lazy));
        assert_eq!(scene.is_current(lazy), Ok(false));
        assert_eq!(scene.bvh(lazy).err(), Some(SceneError::StaleBvh(lazy)));
        // A query builds the Lazy BVH on demand.
        let hit = scene
            .raycast(
                [2.0, 2.0, 10.0],
                [0.0, 0.0, -1.0],
                &crate::SceneRayOptions::default(),
            )
            .unwrap();
        assert!(hit.is_some());
        assert_eq!(scene.is_current(lazy), Ok(true));
        assert!(scene.bvh(lazy).is_ok());
        // Manual waits for an explicit `update`.
        let manual = scene
            .add_mesh(grid(4), deferred(UpdateMode::Manual))
            .unwrap();
        assert_eq!(scene.is_current(manual), Ok(false));
        scene.update(manual).unwrap();
        assert_eq!(scene.is_current(manual), Ok(true));
        let manual2 = scene
            .add_mesh(grid(2), deferred(UpdateMode::Manual))
            .unwrap();
        scene.set_mode(manual2, UpdateMode::Eager).unwrap();
        assert_eq!(scene.is_current(manual2), Ok(true));
        assert_valid(&scene, lazy);
        assert_valid(&scene, manual);
        assert_valid(&scene, manual2);
    }

    /// A flat `n` x `n` grid of quads, two triangles each.
    fn grid(n: u32) -> Mesh {
        let mut pos = Vec::new();
        for y in 0..=n {
            for x in 0..=n {
                pos.extend_from_slice(&[x as f32, y as f32, 0.0]);
            }
        }
        let mut idx = Vec::new();
        for y in 0..n {
            for x in 0..n {
                let a = y * (n + 1) + x;
                let b = a + 1;
                let c = a + n + 1;
                idx.extend_from_slice(&[a, b, c, b, c + 1, c]);
            }
        }
        Mesh::from_buffers(&pos, &idx).unwrap()
    }

    fn with_mode(mode: UpdateMode) -> MeshOptions {
        MeshOptions {
            mode,
            ..MeshOptions::default()
        }
    }

    fn lift(scene: &mut Scene, id: MeshId, v: u32, z: f32) {
        scene
            .edit(id, |tx| {
                let p = tx.mesh().position(v).unwrap();
                tx.set_positions(&[v], &[[p[0], p[1], z]])
            })
            .unwrap();
    }

    /// An entry of the application: the edits before and after it are not
    /// folded into one patch.
    fn note(scene: &mut Scene) {
        scene.record_entry(HistoryEntry::default()).unwrap();
    }

    fn assert_valid(scene: &Scene, id: MeshId) {
        let e = scene.entries.get(id).unwrap();
        e.bvh.validate(&e.mesh).unwrap();
    }

    #[test]
    fn eager_bvh_stays_current() {
        let mut scene = Scene::new(SceneOptions::default());
        let id = scene.add_mesh(grid(4), MeshOptions::default()).unwrap();
        let r = scene
            .edit(id, |tx| {
                tx.set_positions(&[6], &[[1.0, 1.0, 2.0]]).map(|()| 7)
            })
            .unwrap();
        assert_eq!(r, 7);
        assert_eq!(scene.is_current(id), Ok(true));
        assert_valid(&scene, id);
        assert!(scene.entries.get(id).unwrap().pending.is_none());
        assert_eq!(scene.history.undo_len(), 1);
    }

    #[test]
    fn failed_edit_changes_nothing() {
        let mut scene = Scene::new(SceneOptions::default());
        let id = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        scene.take_changes();
        let before = scene.mesh(id).unwrap().revision();
        let err = scene.edit(id, |tx| {
            tx.set_positions(&[0], &[[5.0, 5.0, 5.0]])?;
            tx.remove_vertices(&[1])
        });
        assert!(matches!(err, Err(SceneError::Store(_))));
        assert_eq!(scene.mesh(id).unwrap().revision(), before);
        assert_eq!(scene.mesh(id).unwrap().position(0), Some([0.0, 0.0, 0.0]));
        assert_eq!(scene.history.undo_len(), 0);
        assert!(scene.take_changes().is_empty());
        assert_eq!(scene.is_current(id), Ok(true));
        scene.remove_mesh(id).unwrap();
        assert_eq!(
            scene.edit(id, |_| Ok::<(), StoreError>(())).err(),
            Some(SceneError::UnknownMesh)
        );
    }

    #[test]
    fn lazy_waits_for_flush() {
        let mut scene = Scene::new(SceneOptions::default());
        let id = scene
            .add_mesh(grid(4), with_mode(UpdateMode::Lazy))
            .unwrap();
        lift(&mut scene, id, 6, 1.0);
        assert_eq!(scene.is_current(id), Ok(false));
        scene.flush().unwrap();
        assert_eq!(scene.is_current(id), Ok(true));
        assert_valid(&scene, id);
    }

    #[test]
    fn manual_waits_for_update() {
        let mut scene = Scene::new(SceneOptions::default());
        let id = scene
            .add_mesh(grid(4), with_mode(UpdateMode::Manual))
            .unwrap();
        lift(&mut scene, id, 6, 1.0);
        assert_eq!(scene.is_current(id), Ok(false));
        scene.flush().unwrap();
        assert_eq!(scene.is_current(id), Ok(false));
        scene.update(id).unwrap();
        assert_eq!(scene.is_current(id), Ok(true));
        assert_valid(&scene, id);
        // Switching to Eager brings a stale BVH up to date.
        lift(&mut scene, id, 7, 1.0);
        assert_eq!(scene.is_current(id), Ok(false));
        scene.set_mode(id, UpdateMode::Eager).unwrap();
        assert_eq!(scene.is_current(id), Ok(true));
        scene.remove_mesh(id).unwrap();
        assert_eq!(
            scene.set_mode(id, UpdateMode::Lazy),
            Err(SceneError::UnknownMesh)
        );
        assert_eq!(scene.update(id), Err(SceneError::UnknownMesh));
    }

    #[test]
    fn pending_changes_merge_across_commits() {
        let mut scene = Scene::new(SceneOptions::default());
        let id = scene
            .add_mesh(grid(6), with_mode(UpdateMode::Lazy))
            .unwrap();
        lift(&mut scene, id, 8, 1.5);
        scene
            .edit(id, |tx| tx.remove_triangles(&[0, 1, 5]))
            .unwrap();
        let added = scene
            .edit(id, |tx| {
                let v = tx.add_vertices(&[[3.5, 3.5, 2.0]])?;
                tx.add_triangles(&[[v[0], 10, 11], [v[0], 11, 18]])
            })
            .unwrap();
        lift(&mut scene, id, 8, -0.5);
        scene
            .edit(id, |tx| {
                tx.remove_triangles(&[added[1]])?;
                tx.set_triangles(&[7], &[[0, 1, 2]])
            })
            .unwrap();
        assert_eq!(scene.history.undo_len(), 5);
        assert_eq!(scene.is_current(id), Ok(false));
        scene.flush().unwrap();
        assert_eq!(scene.is_current(id), Ok(true));
        assert_valid(&scene, id);
        let e = scene.entries.get(id).unwrap();
        let fresh = Bvh::build(&e.mesh, &BuildOptions::default()).unwrap();
        for (lo, hi) in [
            ([-1.0, -1.0, -1.0], [7.0, 7.0, 3.0]),
            ([0.5, 0.5, -1.0], [2.5, 2.5, 3.0]),
            ([2.0, 2.0, 0.5], [4.0, 4.0, 2.5]),
            ([3.0, 0.0, -1.0], [3.2, 6.0, 0.0]),
        ] {
            let (mut a, mut b) = (Vec::new(), Vec::new());
            e.bvh.query_aabb(&e.mesh, lo, hi, &mut a);
            fresh.query_aabb(&e.mesh, lo, hi, &mut b);
            a.sort_unstable();
            b.sort_unstable();
            assert!(!b.is_empty());
            assert_eq!(a, b);
        }
    }

    #[test]
    fn eager_update_failure_leaves_bvh_pending() {
        let mut scene = Scene::new(SceneOptions::default());
        let id = scene.add_mesh(grid(4), MeshOptions::default()).unwrap();
        fault::fail_bvh_update_on(1);
        lift(&mut scene, id, 6, 1.0);
        assert_eq!(scene.mesh(id).unwrap().position(6), Some([1.0, 1.0, 1.0]));
        assert_eq!(scene.history.undo_len(), 1);
        assert_eq!(scene.is_current(id), Ok(false));
        assert!(scene.entries.get(id).unwrap().pending.is_some());
        // A second failing edit merges into the pending changes.
        fault::fail_bvh_update_on(1);
        lift(&mut scene, id, 12, 1.0);
        assert_eq!(scene.is_current(id), Ok(false));
        scene.update(id).unwrap();
        assert_eq!(scene.is_current(id), Ok(true));
        assert!(scene.entries.get(id).unwrap().pending.is_none());
        assert_valid(&scene, id);
        // A failing explicit update reports the error and keeps the changes.
        fault::fail_bvh_update_on(1);
        lift(&mut scene, id, 7, 1.0);
        fault::fail_bvh_update_on(1);
        assert_eq!(
            scene.update(id),
            Err(SceneError::Bvh(fast_mesh_bvh::BvhError::OutOfMemory))
        );
        assert_eq!(scene.is_current(id), Ok(false));
        // Treated as Lazy until updated: flush picks it up.
        scene.flush().unwrap();
        assert_eq!(scene.is_current(id), Ok(true));
        assert_valid(&scene, id);
    }

    #[test]
    fn take_changes_reports_and_resets() {
        let mut scene = Scene::new(SceneOptions::default());
        let a = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        let b = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        let first = scene.take_changes();
        assert_eq!(first.len(), 2);
        assert_eq!(first[0].id, a);
        assert_eq!(first[1].id, b);
        assert!(first.iter().all(|c| c.added && c.changes.is_none()));
        assert!(scene.take_changes().is_empty());

        lift(&mut scene, b, 4, 1.0);
        lift(&mut scene, b, 1, 1.0);
        let moved = Placement {
            translation: [1.0, 0.0, 0.0],
            ..Placement::IDENTITY
        };
        scene.set_placement(a, moved).unwrap();
        scene.set_placement(a, Placement::IDENTITY).unwrap();
        let ch = scene.take_changes();
        assert_eq!(ch.len(), 2);
        assert_eq!(ch[0].id, a);
        assert!(ch[0].placement_changed && !ch[0].added && !ch[0].removed);
        assert_eq!(ch[0].changes.as_ref().map(ChangeSet::is_empty), Some(true));
        assert_eq!(ch[1].id, b);
        assert!(!ch[1].placement_changed);
        assert_eq!(ch[1].changes.as_ref().unwrap().vertices_moved, [1, 4]);
        assert!(scene.take_changes().is_empty());

        // An empty edit is neither recorded nor reported.
        let recorded = scene.history.undo_len();
        scene.edit(a, |_| Ok::<(), StoreError>(())).unwrap();
        assert_eq!(scene.history.undo_len(), recorded);
        assert!(scene.take_changes().is_empty());

        // Removal is reported, with the changes made before it.
        lift(&mut scene, a, 0, 1.0);
        scene.remove_mesh(a).unwrap();
        let ch = scene.take_changes();
        assert_eq!(ch.len(), 1);
        assert_eq!(ch[0].id, a);
        assert!(ch[0].removed && !ch[0].added);
        assert_eq!(ch[0].changes.as_ref().unwrap().vertices_moved, [0]);
        assert!(scene.take_changes().is_empty());
    }

    #[test]
    fn added_then_removed_is_not_reported() {
        let mut scene = Scene::new(SceneOptions::default());
        let keep = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        scene.take_changes();
        let gone = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        lift(&mut scene, gone, 0, 1.0);
        scene.remove_mesh(gone).unwrap();
        assert!(scene.take_changes().is_empty());

        // Vertices added and removed again between two calls are not reported.
        let v = scene
            .edit(keep, |tx| tx.add_vertices(&[[9.0, 9.0, 9.0]]))
            .unwrap();
        scene.edit(keep, |tx| tx.remove_vertices(&v)).unwrap();
        let ch = scene.take_changes();
        assert!(ch.is_empty(), "{ch:?}");
    }

    #[test]
    fn compact_reports_everything() {
        let mut scene = Scene::new(SceneOptions::default());
        let id = scene.add_mesh(grid(3), MeshOptions::default()).unwrap();
        scene.take_changes();
        scene.edit(id, |tx| tx.remove_triangles(&[0])).unwrap();
        scene.edit(id, |tx| tx.remove_vertices(&[0])).unwrap();
        let remap = scene.compact(id).unwrap();
        assert_eq!(remap.vertex(0), None);
        assert_eq!(remap.vertex(1), Some(0));
        assert_eq!(remap.triangle(0), None);
        assert_eq!(remap.triangle(1), Some(0));
        assert_eq!(scene.mesh(id).unwrap().vertex_slots(), 15);
        assert_eq!(scene.is_current(id), Ok(true));
        assert_valid(&scene, id);
        let ch = scene.take_changes();
        assert_eq!(ch.len(), 1);
        assert!(ch[0].changes.is_none() && !ch[0].added);
        assert!(scene.take_changes().is_empty());
        // Even a Manual mesh gets its BVH rebuilt.
        let m = scene
            .add_mesh(grid(2), with_mode(UpdateMode::Manual))
            .unwrap();
        scene.edit(m, |tx| tx.remove_triangles(&[3])).unwrap();
        scene.compact(m).unwrap();
        assert_eq!(scene.is_current(m), Ok(true));
        assert_valid(&scene, m);
    }

    #[test]
    fn channel_wrappers() {
        let mut scene = Scene::new(SceneOptions::default());
        let id = scene.add_mesh(grid(1), MeshOptions::default()).unwrap();
        scene
            .add_channel(id, ChannelDesc::derived("curv", 1))
            .unwrap();
        scene.derived_channel_mut(id, "curv").unwrap()[2] = 4.0;
        assert_eq!(scene.mesh(id).unwrap().channel("curv").unwrap()[2], 4.0);
        assert!(matches!(
            scene.add_channel(id, ChannelDesc::derived("curv", 1)),
            Err(SceneError::Store(_))
        ));
        assert_eq!(scene.remove_channel(id, "curv").unwrap().name, "curv");
        assert!(scene.derived_channel_mut(id, "curv").is_err());
        assert_eq!(scene.is_current(id), Ok(true));
    }

    fn z(scene: &Scene, id: MeshId, v: u32) -> f32 {
        scene.mesh(id).unwrap().position(v).unwrap()[2]
    }

    fn moved(x: f64) -> Placement {
        Placement {
            translation: [x, 0.0, 0.0],
            ..Placement::IDENTITY
        }
    }

    #[test]
    fn step_groups_edits_across_meshes() {
        let mut scene = Scene::new(SceneOptions::default());
        let a = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        let b = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        assert!(!scene.can_undo() && !scene.can_redo());
        scene.begin_step();
        lift(&mut scene, a, 0, 1.0);
        lift(&mut scene, b, 1, 2.0);
        scene.set_placement(a, moved(3.0)).unwrap();
        lift(&mut scene, a, 0, 4.0);
        assert!(scene.can_undo());
        scene.end_step().unwrap();
        assert_eq!(scene.history.undo_len(), 1);
        scene.take_changes();

        assert_eq!(scene.undo(), Ok(true));
        assert_eq!((z(&scene, a, 0), z(&scene, b, 1)), (0.0, 0.0));
        assert_eq!(scene.placement(a), Ok(Placement::IDENTITY));
        assert!(!scene.can_undo() && scene.can_redo());
        let ch = scene.take_changes();
        assert_eq!(ch.len(), 2);
        assert!(ch[0].placement_changed);
        assert_eq!(ch[0].changes.as_ref().unwrap().vertices_moved, [0]);
        assert_eq!(ch[1].changes.as_ref().unwrap().vertices_moved, [1]);
        assert_eq!(scene.undo(), Ok(false));

        assert_eq!(scene.redo(), Ok(true));
        assert_eq!((z(&scene, a, 0), z(&scene, b, 1)), (4.0, 2.0));
        assert_eq!(scene.placement(a), Ok(moved(3.0)));
        assert!(scene.can_undo() && !scene.can_redo());
        assert_eq!(scene.redo(), Ok(false));
        assert_valid(&scene, a);
        assert_valid(&scene, b);
    }

    #[test]
    fn implicit_steps_per_operation() {
        let mut scene = Scene::new(SceneOptions::default());
        let a = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        let b = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        lift(&mut scene, a, 0, 1.0);
        lift(&mut scene, b, 0, 1.0);
        scene.set_placement(a, moved(1.0)).unwrap();
        // Empty edits, unchanged placements and empty steps record nothing.
        scene.edit(a, |_| Ok::<(), StoreError>(())).unwrap();
        scene.set_placement(a, moved(1.0)).unwrap();
        scene.begin_step();
        scene.end_step().unwrap();
        assert_eq!(scene.history.undo_len(), 3);
        scene.take_changes();

        assert_eq!(scene.undo(), Ok(true));
        assert_eq!(scene.placement(a), Ok(Placement::IDENTITY));
        assert_eq!((z(&scene, a, 0), z(&scene, b, 0)), (1.0, 1.0));
        let ch = scene.take_changes();
        assert_eq!(ch.len(), 1);
        assert!(ch[0].placement_changed);
        assert_eq!(ch[0].changes.as_ref().map(ChangeSet::is_empty), Some(true));
        assert_eq!(scene.undo(), Ok(true));
        assert_eq!((z(&scene, a, 0), z(&scene, b, 0)), (1.0, 0.0));
        assert_eq!(scene.undo(), Ok(true));
        assert_eq!(z(&scene, a, 0), 0.0);
        assert_eq!(scene.undo(), Ok(false));

        // Nested steps: only the outermost end closes the step.
        scene.begin_step();
        scene.begin_step();
        lift(&mut scene, a, 1, 1.0);
        scene.end_step().unwrap();
        lift(&mut scene, b, 1, 1.0);
        scene.end_step().unwrap();
        assert_eq!(scene.end_step(), Err(SceneError::StepNotOpen));
        assert_eq!(scene.history.undo_len(), 1);
        assert_eq!(scene.undo(), Ok(true));
        assert_eq!((z(&scene, a, 1), z(&scene, b, 1)), (0.0, 0.0));
    }

    #[test]
    fn undo_closes_open_step() {
        let mut scene = Scene::new(SceneOptions::default());
        let a = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        lift(&mut scene, a, 4, 9.0);
        scene.begin_step();
        lift(&mut scene, a, 0, 1.0);
        lift(&mut scene, a, 0, 2.0);
        assert_eq!(scene.undo(), Ok(true));
        assert_eq!((z(&scene, a, 0), z(&scene, a, 4)), (0.0, 9.0));
        assert_eq!(scene.end_step(), Err(SceneError::StepNotOpen));
        assert_eq!(scene.redo(), Ok(true));
        assert_eq!(z(&scene, a, 0), 2.0);
        // redo and clear_history close an open step too.
        scene.begin_step();
        assert_eq!(scene.redo(), Ok(false));
        assert_eq!(scene.end_step(), Err(SceneError::StepNotOpen));
        scene.begin_step();
        lift(&mut scene, a, 1, 1.0);
        scene.clear_history().unwrap();
        assert_eq!(scene.end_step(), Err(SceneError::StepNotOpen));
        assert!(!scene.can_undo() && !scene.can_redo());
        assert_eq!(z(&scene, a, 1), 1.0);
    }

    #[test]
    fn cancel_step_reverts_open_entries() {
        let mut scene = Scene::new(SceneOptions::default());
        let a = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        lift(&mut scene, a, 4, 9.0);
        assert_eq!(scene.cancel_step(), Err(SceneError::StepNotOpen));
        scene.take_changes();
        scene.begin_step();
        scene.begin_step();
        lift(&mut scene, a, 0, 1.0);
        scene.set_placement(a, moved(2.0)).unwrap();
        let v = scene
            .edit(a, |tx| tx.add_vertices(&[[5.0, 5.0, 5.0]]))
            .unwrap();
        scene.cancel_step().unwrap();
        // Cancel discards the whole step, however deeply nested.
        assert_eq!(scene.end_step(), Err(SceneError::StepNotOpen));
        assert_eq!(scene.cancel_step(), Err(SceneError::StepNotOpen));
        assert_eq!((z(&scene, a, 0), z(&scene, a, 4)), (0.0, 9.0));
        assert_eq!(scene.placement(a), Ok(Placement::IDENTITY));
        assert!(!scene.mesh(a).unwrap().is_vertex_alive(v[0]));
        assert_eq!(scene.history.undo_len(), 1);
        assert!(!scene.can_redo());
        assert_valid(&scene, a);
        let ch = scene.take_changes();
        assert_eq!(ch.len(), 1);
        assert!(ch[0].placement_changed);
        // The cancelled vertex's slot was released, so it is reused.
        let again = scene
            .edit(a, |tx| tx.add_vertices(&[[6.0, 6.0, 6.0]]))
            .unwrap();
        assert_eq!(again, v);
    }

    #[test]
    fn cancel_step_to_mark_reverts_what_came_after_it_only() {
        let mut scene = Scene::new(SceneOptions::default());
        let a = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        scene.mark_step();
        assert_eq!(scene.cancel_step_to_mark(), Err(SceneError::StepNotOpen));
        scene.begin_step();
        scene.begin_step();
        lift(&mut scene, a, 0, 1.0);
        let kept = scene.history.bytes();
        scene.mark_step();
        lift(&mut scene, a, 0, 2.0);
        lift(&mut scene, a, 4, 3.0);
        let v = scene
            .edit(a, |tx| tx.add_vertices(&[[5.0, 5.0, 5.0]]))
            .unwrap();
        scene.take_changes();
        scene.cancel_step_to_mark().unwrap();
        assert_eq!((z(&scene, a, 0), z(&scene, a, 4)), (1.0, 0.0));
        assert!(!scene.mesh(a).unwrap().is_vertex_alive(v[0]));
        assert_valid(&scene, a);
        assert_eq!(scene.take_changes().len(), 1);
        assert_eq!(scene.history.bytes(), kept);
        // Nothing after the mark: nothing happens.
        scene.cancel_step_to_mark().unwrap();
        assert_eq!(z(&scene, a, 0), 1.0);
        // The step goes on, as deep as it was, and is undone as one.
        lift(&mut scene, a, 8, 4.0);
        assert_eq!(scene.end_step(), Ok(false));
        assert_eq!(scene.end_step(), Ok(true));
        assert_eq!(scene.undo_count(), 1);
        scene.undo().unwrap();
        assert_eq!((z(&scene, a, 0), z(&scene, a, 8)), (0.0, 0.0));
        scene.redo().unwrap();
        assert_eq!((z(&scene, a, 0), z(&scene, a, 8)), (1.0, 4.0));
        // The mark went with its step. Without one the whole content goes,
        // and the step stays open, empty.
        scene.begin_step();
        lift(&mut scene, a, 1, 7.0);
        scene.cancel_step_to_mark().unwrap();
        assert_eq!(z(&scene, a, 1), 0.0);
        assert_eq!(scene.end_step(), Ok(false));
        assert_eq!(scene.undo_count(), 1);
    }

    /// Dabs of a stroke: many edits of the same vertices in one step.
    #[test]
    fn a_step_folds_the_edits_of_a_mesh_in_a_row() {
        let mut scene = Scene::new(SceneOptions::default());
        let a = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        let b = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        lift(&mut scene, a, 0, 0.5);
        let one = scene.history.bytes();
        scene.begin_step();
        for k in 1..=40 {
            lift(&mut scene, a, 0, k as f32);
            // One patch, and one more for what came after the latest mark.
            assert!(scene.history.bytes() <= one + 2 * one);
            if k % 10 == 0 {
                scene.mark_step();
                assert_eq!(scene.history.bytes(), one + one);
            }
        }
        // Another mesh is not one patch with it, and ends the run.
        lift(&mut scene, b, 0, 7.0);
        lift(&mut scene, a, 0, 41.0);
        lift(&mut scene, a, 1, 1.0);
        assert_eq!(scene.end_step(), Ok(true));
        assert_eq!(scene.history.bytes(), one + one + one + 2 * one);
        scene.take_changes();
        scene.undo().unwrap();
        assert_eq!((z(&scene, a, 0), z(&scene, a, 1)), (0.5, 0.0));
        assert_eq!(z(&scene, b, 0), 0.0);
        let ch = scene.take_changes();
        let moved = |k: usize| ch[k].changes.as_ref().unwrap().vertices_moved.clone();
        assert_eq!((moved(0), moved(1)), (vec![0, 1], vec![0]));
        scene.redo().unwrap();
        assert_eq!((z(&scene, a, 0), z(&scene, a, 1)), (41.0, 1.0));
        assert_eq!(z(&scene, b, 0), 7.0);
    }

    /// A slot that a step makes and takes back is free as soon as the edits
    /// are one patch: a long stroke that refines the mesh does not grow it.
    #[test]
    fn a_folded_step_reuses_the_slots_it_gave_up() {
        let mut scene = Scene::new(SceneOptions::default());
        let a = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        let slots = scene.mesh(a).unwrap().vertex_slots();
        scene.begin_step();
        for _ in 0..20 {
            let v = scene
                .edit(a, |tx| tx.add_vertices(&[[5.0, 5.0, 5.0]]))
                .unwrap();
            scene.edit(a, |tx| tx.remove_vertices(&v)).unwrap();
        }
        assert!(scene.mesh(a).unwrap().vertex_slots() <= slots + 2);
        scene.end_step().unwrap();
        let free = scene.mesh(a).unwrap().free_vertex_slots().len();
        assert_eq!(slots + free, scene.mesh(a).unwrap().vertex_slots());
        assert_eq!(scene.undo(), Ok(true));
        assert_eq!(scene.redo(), Ok(true));
        assert_valid(&scene, a);
    }

    /// Edits that are taken back leave their slots to the mesh, and nothing to
    /// the step.
    #[test]
    fn a_step_does_not_grow_by_what_it_took_back() {
        let mut scene = Scene::new(SceneOptions::default());
        let a = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        lift(&mut scene, a, 0, 0.5);
        let one = scene.history.bytes();
        scene.begin_step();
        lift(&mut scene, a, 0, 1.0);
        for k in 0..10 {
            scene.mark_step();
            scene
                .edit(a, |tx| tx.add_vertices(&[[5.0; 3]; 1000]))
                .unwrap();
            scene.cancel_step_to_mark().unwrap();
            lift(&mut scene, a, 0, k as f32);
        }
        // What came before the first of them, and what came since.
        assert!(scene.history.bytes() <= one + 3 * one);
        assert_eq!(scene.end_step(), Ok(true));
        assert_eq!(scene.history.bytes(), one + 2 * one);
        scene.undo().unwrap();
        assert_eq!(z(&scene, a, 0), 0.5);
        scene.redo().unwrap();
        assert_eq!(z(&scene, a, 0), 9.0);
        assert_valid(&scene, a);
    }

    #[test]
    fn new_step_clears_redo() {
        let mut scene = Scene::new(SceneOptions::default());
        let a = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        let b = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        let v = scene
            .edit(a, |tx| tx.add_vertices(&[[5.0, 5.0, 5.0]]))
            .unwrap();
        lift(&mut scene, a, 1, 1.0);
        scene.undo().unwrap();
        scene.undo().unwrap();
        assert!(scene.can_redo());
        // An empty step keeps the redo stack.
        scene.begin_step();
        scene.end_step().unwrap();
        assert!(scene.can_redo());
        // A recorded entry, even on another mesh, drops it.
        lift(&mut scene, b, 0, 1.0);
        assert!(!scene.can_redo());
        assert_eq!(scene.redo(), Ok(false));
        assert_eq!(z(&scene, a, 1), 0.0);
        // The dropped redo released the slot its add had created.
        let again = scene
            .edit(a, |tx| tx.add_vertices(&[[6.0, 6.0, 6.0]]))
            .unwrap();
        assert_eq!(again, v);
        // A placement change drops the redo stack too.
        scene.undo().unwrap();
        assert!(scene.can_redo());
        scene.set_placement(b, moved(1.0)).unwrap();
        assert!(!scene.can_redo());
    }

    #[test]
    fn step_undo_is_atomic() {
        let mut scene = Scene::new(SceneOptions::default());
        let a = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        let b = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        scene.begin_step();
        lift(&mut scene, a, 0, 1.0);
        scene.set_placement(b, moved(1.0)).unwrap();
        lift(&mut scene, b, 1, 2.0);
        scene.end_step().unwrap();
        scene.take_changes();
        let revs = |s: &Scene| (s.mesh(a).unwrap().revision(), s.mesh(b).unwrap().revision());
        let before = revs(&scene);
        let oom = Err(SceneError::Store(StoreError::OutOfMemory));

        // Undo reverts b first, then a: the second mesh's revert fails, so
        // b's revert is re-applied.
        fault::fail_patch_on(2);
        assert_eq!(scene.undo(), oom);
        assert_eq!(revs(&scene), before);
        assert_eq!((z(&scene, a, 0), z(&scene, b, 1)), (1.0, 2.0));
        assert_eq!(scene.placement(b), Ok(moved(1.0)));
        assert!(scene.can_undo() && !scene.can_redo());
        assert_eq!(scene.history.undo_len(), 1);
        assert!(scene.take_changes().is_empty());
        assert_eq!(
            (scene.is_current(a), scene.is_current(b)),
            (Ok(true), Ok(true))
        );
        assert_valid(&scene, a);
        assert_valid(&scene, b);

        // A failure on the very first entry changes nothing either.
        fault::fail_patch_on(1);
        assert_eq!(scene.undo(), oom);
        assert_eq!(revs(&scene), before);

        assert_eq!(scene.undo(), Ok(true));
        assert_eq!((z(&scene, a, 0), z(&scene, b, 1)), (0.0, 0.0));
        let undone = revs(&scene);
        scene.take_changes();

        // Redo applies a, then b: b's apply fails, so a is reverted again.
        fault::fail_patch_on(2);
        assert_eq!(scene.redo(), oom);
        assert_eq!(revs(&scene), undone);
        assert_eq!((z(&scene, a, 0), z(&scene, b, 1)), (0.0, 0.0));
        assert_eq!(scene.placement(b), Ok(Placement::IDENTITY));
        assert!(!scene.can_undo() && scene.can_redo());
        assert!(scene.take_changes().is_empty());
        assert_eq!(scene.redo(), Ok(true));
        assert_eq!((z(&scene, a, 0), z(&scene, b, 1)), (1.0, 2.0));

        // Cancelling an open step is all-or-nothing as well.
        scene.begin_step();
        lift(&mut scene, a, 2, 1.0);
        lift(&mut scene, b, 2, 1.0);
        fault::fail_patch_on(2);
        let oom = Err(SceneError::Store(StoreError::OutOfMemory));
        assert_eq!(scene.cancel_step(), oom);
        assert_eq!((z(&scene, a, 2), z(&scene, b, 2)), (1.0, 1.0));
        scene.cancel_step().unwrap();
        assert_eq!((z(&scene, a, 2), z(&scene, b, 2)), (0.0, 0.0));

        // And so is cancelling the end of one, which then goes on as it was.
        scene.begin_step();
        lift(&mut scene, a, 0, 5.0);
        scene.mark_step();
        lift(&mut scene, a, 2, 1.0);
        lift(&mut scene, b, 2, 1.0);
        let held = scene.history.bytes();
        fault::fail_patch_on(2);
        assert_eq!(scene.cancel_step_to_mark(), oom);
        assert_eq!((z(&scene, a, 2), z(&scene, b, 2)), (1.0, 1.0));
        assert_eq!(scene.history.bytes(), held);
        scene.cancel_step_to_mark().unwrap();
        assert_eq!((z(&scene, a, 2), z(&scene, b, 2)), (0.0, 0.0));
        assert_eq!(z(&scene, a, 0), 5.0);
        scene.cancel_step().unwrap();
        assert_eq!(z(&scene, a, 0), 1.0);
    }

    #[test]
    fn failed_recovery_reports_corrupted() {
        let mut scene = Scene::new(SceneOptions::default());
        let a = scene
            .add_mesh(grid(2), with_mode(UpdateMode::Lazy))
            .unwrap();
        let b = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        let c = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        scene.begin_step();
        lift(&mut scene, a, 0, 1.0);
        scene.set_placement(c, moved(1.0)).unwrap();
        lift(&mut scene, b, 1, 2.0);
        scene.end_step().unwrap();
        scene.flush().unwrap();
        scene.take_changes();
        let rev_a = scene.mesh(a).unwrap().revision();
        // Undo order: b, c, a. Call 2 (a's revert) fails, then call 3 (b's
        // recovery apply) too, so b stays reverted and a unchanged.
        fault::fail_patch_on(2);
        fault::fail_patch_on(3);
        assert_eq!(scene.undo(), Err(SceneError::Corrupted));
        assert_eq!(scene.mesh(a).unwrap().revision(), rev_a);
        assert_eq!((z(&scene, a, 0), z(&scene, b, 1)), (1.0, 0.0));

        // Every mesh with an edit in the step is reported fully changed; the
        // placement-only mesh is reported as moved, since its placement may
        // be left at either value (here recovery put it back).
        let ch = scene.take_changes();
        assert_eq!(ch.iter().map(|c| c.id).collect::<Vec<_>>(), [a, b, c]);
        assert!(ch[..2].iter().all(|c| c.changes.is_none()));
        assert!(ch[2].placement_changed);
        assert_eq!(ch[2].changes.as_ref().map(ChangeSet::is_empty), Some(true));
        assert_eq!(scene.placement(c), Ok(moved(1.0)));
        // b (Eager) was rebuilt right away. a (Lazy) waits for a rebuild,
        // even though its revision still matches its BVH.
        assert_eq!(scene.is_current(b), Ok(true));
        assert_valid(&scene, b);
        assert_eq!(scene.is_current(a), Ok(false));
        scene.flush().unwrap();
        assert_eq!(scene.is_current(a), Ok(true));
        assert_valid(&scene, a);
        assert!(!scene.entries.get(a).unwrap().rebuild);

        // The caller recovers with clear_history; editing goes on normally.
        scene.clear_history().unwrap();
        assert!(!scene.can_undo() && !scene.can_redo());
        lift(&mut scene, b, 2, 1.0);
        assert_eq!(scene.undo(), Ok(true));
        assert_eq!(z(&scene, b, 2), 0.0);
        assert_valid(&scene, b);
    }

    /// A step that fails with `Corrupted` is dropped from its stack, so the
    /// same failure does not repeat; editing goes on without a
    /// `clear_history`.
    #[test]
    fn corrupted_step_is_dropped() {
        let mut scene = Scene::new(SceneOptions::default());
        let a = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        scene.begin_step();
        lift(&mut scene, a, 0, 1.0);
        note(&mut scene);
        lift(&mut scene, a, 1, 2.0);
        scene.end_step().unwrap();
        scene.take_changes();
        // Undo order: vertex 1, then vertex 0. Call 2 (vertex 0's revert)
        // fails, then call 3 (vertex 1's recovery apply) too.
        fault::fail_patch_on(2);
        fault::fail_patch_on(3);
        assert_eq!(scene.undo(), Err(SceneError::Corrupted));
        // The mesh is still reported fully changed, but the failed step is
        // gone: nothing is left to undo, and its bytes are released.
        let ch = scene.take_changes();
        assert_eq!(ch.len(), 1);
        assert!(ch[0].changes.is_none());
        assert!(!scene.can_undo() && !scene.can_redo());
        assert_eq!(scene.history.bytes(), 0);
        // The failed step's meshes dropped their cached world boxes; the
        // next query repopulates them.
        assert!(scene.entries.get(a).unwrap().wbox.is_none());
        scene
            .raycast(
                [0.0, 0.0, 5.0],
                [0.0, 0.0, -1.0],
                &crate::SceneRayOptions::default(),
            )
            .unwrap();
        assert!(scene.entries.get(a).unwrap().wbox.is_some());
        lift(&mut scene, a, 2, 1.0);
        assert_eq!(scene.undo(), Ok(true));
        assert_eq!(z(&scene, a, 2), 0.0);
    }

    /// A redo that fails with `Corrupted` drops its step from the redo stack.
    #[test]
    fn corrupted_redo_step_is_dropped() {
        let mut scene = Scene::new(SceneOptions::default());
        let a = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        scene.begin_step();
        lift(&mut scene, a, 0, 1.0);
        note(&mut scene);
        lift(&mut scene, a, 1, 2.0);
        scene.end_step().unwrap();
        assert_eq!(scene.undo(), Ok(true));
        assert_eq!((z(&scene, a, 0), z(&scene, a, 1)), (0.0, 0.0));
        scene.take_changes();
        // Redo order: vertex 0, then vertex 1. Call 2 (vertex 1's apply)
        // fails, then call 3 (vertex 0's recovery revert) too.
        fault::fail_patch_on(2);
        fault::fail_patch_on(3);
        assert_eq!(scene.redo(), Err(SceneError::Corrupted));
        let ch = scene.take_changes();
        assert_eq!(ch.len(), 1);
        assert!(ch[0].changes.is_none());
        assert!(!scene.can_undo() && !scene.can_redo());
        assert_eq!(scene.history.bytes(), 0);
        lift(&mut scene, a, 2, 1.0);
        assert_eq!(scene.undo(), Ok(true));
        assert_eq!(z(&scene, a, 2), 0.0);
    }

    /// Cancelling an open step that fails with `Corrupted` discards it.
    #[test]
    fn corrupted_cancel_discards_the_open_step() {
        let mut scene = Scene::new(SceneOptions::default());
        let a = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        scene.begin_step();
        lift(&mut scene, a, 0, 1.0);
        note(&mut scene);
        lift(&mut scene, a, 1, 2.0);
        scene.take_changes();
        fault::fail_patch_on(2);
        fault::fail_patch_on(3);
        assert_eq!(scene.cancel_step(), Err(SceneError::Corrupted));
        let ch = scene.take_changes();
        assert_eq!(ch.len(), 1);
        assert!(ch[0].changes.is_none());
        // The open step is gone, not left open.
        assert_eq!(scene.end_step(), Err(SceneError::StepNotOpen));
        assert!(!scene.can_undo() && !scene.can_redo());
        assert_eq!(scene.history.bytes(), 0);
        lift(&mut scene, a, 2, 1.0);
        assert_eq!(scene.undo(), Ok(true));
    }

    /// So does cancelling the end of one: the whole step goes, and the slots
    /// its earlier edits held are free again.
    #[test]
    fn corrupted_cancel_to_mark_discards_the_open_step() {
        let mut scene = Scene::new(SceneOptions::default());
        let a = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        let b = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        scene.begin_step();
        let v = scene
            .edit(a, |tx| tx.add_vertices(&[[5.0, 5.0, 5.0]]))
            .unwrap();
        scene.edit(a, |tx| tx.remove_vertices(&v)).unwrap();
        scene.mark_step();
        lift(&mut scene, a, 0, 1.0);
        lift(&mut scene, b, 1, 2.0);
        scene.take_changes();
        fault::fail_patch_on(2);
        fault::fail_patch_on(3);
        assert_eq!(scene.cancel_step_to_mark(), Err(SceneError::Corrupted));
        assert_eq!(scene.end_step(), Err(SceneError::StepNotOpen));
        assert!(!scene.can_undo() && !scene.can_redo());
        assert_eq!(scene.history.bytes(), 0);
        let again = scene
            .edit(a, |tx| tx.add_vertices(&[[6.0, 6.0, 6.0]]))
            .unwrap();
        assert_eq!(again, v);
        lift(&mut scene, a, 2, 1.0);
        assert_eq!(scene.undo(), Ok(true));
    }

    /// Undoing an open step that fails with `Corrupted` discards it.
    #[test]
    fn corrupted_undo_of_open_step_discards_it() {
        let mut scene = Scene::new(SceneOptions::default());
        let a = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        scene.begin_step();
        lift(&mut scene, a, 0, 1.0);
        note(&mut scene);
        lift(&mut scene, a, 1, 2.0);
        scene.take_changes();
        fault::fail_patch_on(2);
        fault::fail_patch_on(3);
        assert_eq!(scene.undo(), Err(SceneError::Corrupted));
        let ch = scene.take_changes();
        assert_eq!(ch.len(), 1);
        assert!(ch[0].changes.is_none());
        assert_eq!(scene.end_step(), Err(SceneError::StepNotOpen));
        assert!(!scene.can_undo() && !scene.can_redo());
        assert_eq!(scene.history.bytes(), 0);
        lift(&mut scene, a, 2, 1.0);
        assert_eq!(scene.undo(), Ok(true));
    }

    /// A dropped `Corrupted` step releases the slots of the patches whose
    /// end state the failed run determines, and keeps the rest reserved.
    #[test]
    fn corrupted_step_releases_only_known_slots() {
        let mut scene = Scene::new(SceneOptions::default());
        let a = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        scene.begin_step();
        // A removes triangle 0; B and C remove triangles 1 and 2; D adds a
        // vertex (slot 9: the grid's slots are all taken).
        for t in 0..3 {
            scene.edit(a, |tx| tx.remove_triangles(&[t])).unwrap();
            note(&mut scene);
        }
        let v = scene
            .edit(a, |tx| tx.add_vertices(&[[9.0, 9.0, 9.0]]))
            .unwrap()[0];
        assert_eq!(v, 9);
        scene.end_step().unwrap();
        scene.take_changes();
        // Undo order: D, C, B, A. Call 3 (B's revert) fails, then call 4
        // (C's recovery apply) too: D is reverted and stays so, C and B
        // are left unknown, and A never ran.
        fault::fail_patch_on(3);
        fault::fail_patch_on(4);
        assert_eq!(scene.undo(), Err(SceneError::Corrupted));
        assert!(!scene.can_undo());
        let mesh = scene.mesh(a).unwrap();
        assert!(mesh.free_vertex_slots().contains(&9));
        assert!(mesh.free_triangle_slots().contains(&0));
        assert!(!mesh.free_triangle_slots().contains(&1));
        assert!(!mesh.free_triangle_slots().contains(&2));
    }

    /// A failed recovery rebuilds each touched Eager BVH once, however many
    /// entries its mesh has in the step, and reports a placement the
    /// recovery never got back to.
    #[test]
    fn corrupted_step_rebuilds_once_and_reports_placements() {
        let mut scene = Scene::new(SceneOptions::default());
        let a = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        let b = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        let c = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        scene.begin_step();
        for k in 0..3 {
            lift(&mut scene, a, k, 1.0);
            lift(&mut scene, b, k, 1.0);
        }
        scene.set_placement(c, moved(1.0)).unwrap();
        scene.end_step().unwrap();
        scene.take_changes();
        fault::take_rebuilds();
        // Undo order: c's placement, then b (call 1), then a (call 2, fails).
        // Recovery re-applies b (call 3, fails), so c stays reverted.
        fault::fail_patch_on(2);
        fault::fail_patch_on(3);
        assert_eq!(scene.undo(), Err(SceneError::Corrupted));
        assert_eq!(scene.placement(c), Ok(Placement::IDENTITY));
        // Six edit entries on two Eager meshes: two rebuilds, not six.
        assert_eq!(fault::take_rebuilds(), 2);
        for id in [a, b] {
            assert_eq!(scene.is_current(id), Ok(true));
            assert_valid(&scene, id);
        }
        let ch = scene.take_changes();
        assert_eq!(ch.iter().map(|c| c.id).collect::<Vec<_>>(), [a, b, c]);
        assert!(ch[..2].iter().all(|c| c.changes.is_none()));
        assert!(ch[2].placement_changed);
        assert_eq!(ch[2].changes.as_ref().map(ChangeSet::is_empty), Some(true));
    }

    /// Ctrl+Z on an open step larger than the whole budget undoes it; only
    /// then is it dropped from the redo stack to meet the budget.
    #[test]
    fn undo_of_over_budget_open_step_still_undoes() {
        let mut scene = Scene::new(SceneOptions {
            history_budget: 1000,
        });
        let a = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        let b = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        // The reported repro: 20 placements of one mesh in an open step.
        scene.begin_step();
        for k in 1..=20 {
            scene.set_placement(a, moved(f64::from(k))).unwrap();
        }
        assert!(scene.can_undo());
        assert_eq!(scene.undo(), Ok(true));
        assert_eq!(scene.placement(a), Ok(Placement::IDENTITY));
        assert_eq!(scene.end_step(), Err(SceneError::StepNotOpen));

        // Entries on alternating meshes: 20 x 192 bytes, far over budget.
        lift(&mut scene, a, 4, 3.0);
        scene.begin_step();
        for k in 1..=10 {
            scene.set_placement(a, moved(f64::from(k))).unwrap();
            scene.set_placement(b, moved(f64::from(-k))).unwrap();
        }
        assert!(scene.history.bytes() > 1000);
        assert!(scene.can_undo());
        scene.take_changes();
        assert_eq!(scene.undo(), Ok(true));
        assert_eq!(scene.placement(a), Ok(Placement::IDENTITY));
        assert_eq!(scene.placement(b), Ok(Placement::IDENTITY));
        assert_eq!(scene.end_step(), Err(SceneError::StepNotOpen));
        let ch = scene.take_changes();
        assert_eq!(ch.len(), 2);
        assert!(ch.iter().all(|c| c.placement_changed));
        // Recording evicted the older edit step; meeting the budget after the
        // undo dropped the undone step from the redo stack.
        assert!(!scene.can_undo() && !scene.can_redo());
        assert_eq!(scene.history.bytes(), 0);
        assert_eq!(z(&scene, a, 4), 3.0);

        // An open step within budget stays redoable after the undo.
        scene.begin_step();
        scene.set_placement(b, moved(2.0)).unwrap();
        assert_eq!(scene.undo(), Ok(true));
        assert!(scene.can_redo());
        assert_eq!(scene.redo(), Ok(true));
        assert_eq!(scene.placement(b), Ok(moved(2.0)));
    }

    /// Setting the current placement again is neither recorded nor
    /// reported.
    #[test]
    fn unchanged_placement_is_not_reported() {
        let mut scene = Scene::new(SceneOptions::default());
        let a = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        scene.take_changes();
        scene.set_placement(a, Placement::IDENTITY).unwrap();
        assert!(scene.take_changes().is_empty());
        assert!(!scene.can_undo());
        scene.set_placement(a, moved(1.0)).unwrap();
        scene.take_changes();
        scene.set_placement(a, moved(1.0)).unwrap();
        assert!(scene.take_changes().is_empty());
        assert_eq!(scene.history.undo_len(), 1);
    }

    /// A drag inside an open step records one placement entry per run.
    #[test]
    fn placement_runs_coalesce_in_open_step() {
        let mut scene = Scene::new(SceneOptions::default());
        let a = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        let b = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        let bytes = crate::history::PLACEMENT_BYTES;

        // 300 frames of a drag: one entry, one entry's bytes.
        scene.begin_step();
        for k in 1..=300 {
            scene.set_placement(a, moved(f64::from(k))).unwrap();
        }
        assert_eq!(scene.history.bytes(), bytes);
        scene.end_step().unwrap();
        assert_eq!(step_bytes(&scene), [bytes]);
        assert_eq!(scene.undo(), Ok(true));
        assert_eq!(scene.placement(a), Ok(Placement::IDENTITY));
        assert_eq!(scene.redo(), Ok(true));
        assert_eq!(scene.placement(a), Ok(moved(300.0)));

        // An edit or another mesh's placement between them breaks the run.
        scene.begin_step();
        scene.set_placement(a, moved(1.0)).unwrap();
        scene.set_placement(a, moved(2.0)).unwrap();
        lift(&mut scene, a, 0, 1.0);
        scene.set_placement(a, moved(3.0)).unwrap();
        scene.set_placement(b, moved(4.0)).unwrap();
        scene.set_placement(a, moved(5.0)).unwrap();
        scene.set_placement(a, moved(6.0)).unwrap();
        scene.end_step().unwrap();
        let last = *step_bytes(&scene).last().unwrap();
        let edit = last - 4 * bytes;
        assert!(edit > 0 && edit != bytes, "{last}");
        // Undo goes back through every run to the placement before the step.
        assert_eq!(scene.undo(), Ok(true));
        assert_eq!(scene.placement(a), Ok(moved(300.0)));
        assert_eq!(scene.placement(b), Ok(Placement::IDENTITY));
        assert_eq!(z(&scene, a, 0), 0.0);
        assert_eq!(scene.redo(), Ok(true));
        assert_eq!(scene.placement(a), Ok(moved(6.0)));
        assert_eq!(scene.placement(b), Ok(moved(4.0)));

        // Without an open step every placement is a step of its own.
        let before = scene.history.undo_len();
        scene.set_placement(a, moved(7.0)).unwrap();
        scene.set_placement(a, moved(8.0)).unwrap();
        assert_eq!(scene.history.undo_len(), before + 2);

        // Cancelling a coalesced drag puts the placement back.
        scene.begin_step();
        for k in 0..10 {
            scene.set_placement(b, moved(f64::from(k) + 0.5)).unwrap();
        }
        scene.cancel_step().unwrap();
        assert_eq!(scene.placement(b), Ok(moved(4.0)));

        // A drag back to where it started still leaves one entry, whose
        // undo is reported as a placement change.
        scene.begin_step();
        scene.set_placement(b, moved(9.0)).unwrap();
        scene.set_placement(b, moved(4.0)).unwrap();
        scene.end_step().unwrap();
        scene.take_changes();
        assert_eq!(scene.undo(), Ok(true));
        assert_eq!(scene.placement(b), Ok(moved(4.0)));
        let ch = scene.take_changes();
        assert_eq!(ch.len(), 1);
        assert!(ch[0].placement_changed);
    }

    /// A failed undo or redo leaves the open step open and unchanged.
    #[test]
    fn failed_undo_or_redo_keeps_open_step() {
        let mut scene = Scene::new(SceneOptions::default());
        let a = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        let oom = Err(SceneError::Store(StoreError::OutOfMemory));

        // A non-empty open step: its own undo fails.
        lift(&mut scene, a, 0, 1.0);
        scene.begin_step();
        lift(&mut scene, a, 1, 1.0);
        fault::fail_patch_on(1);
        assert_eq!(scene.undo(), oom);
        assert_eq!((z(&scene, a, 0), z(&scene, a, 1)), (1.0, 1.0));
        lift(&mut scene, a, 2, 1.0);
        assert_eq!(scene.end_step(), Ok(true));
        assert_eq!(scene.history.undo_len(), 2);
        assert_eq!(scene.undo(), Ok(true));
        assert_eq!((z(&scene, a, 1), z(&scene, a, 2)), (0.0, 0.0));

        // An empty open step: the undo of the latest closed step fails.
        scene.begin_step();
        fault::fail_patch_on(1);
        assert_eq!(scene.undo(), oom);
        assert_eq!(scene.end_step(), Ok(false));
        assert_eq!(z(&scene, a, 0), 1.0);

        // An empty open step: the redo fails.
        scene.begin_step();
        fault::fail_patch_on(1);
        assert_eq!(scene.redo(), oom);
        assert_eq!(scene.end_step(), Ok(false));
        assert_eq!((z(&scene, a, 1), z(&scene, a, 2)), (0.0, 0.0));
        assert_eq!(scene.redo(), Ok(true));
        assert_eq!((z(&scene, a, 1), z(&scene, a, 2)), (1.0, 1.0));
    }

    /// A failed history reservation leaves an edit or placement change undone.
    #[test]
    fn failed_reservation_changes_nothing() {
        let mut scene = Scene::new(SceneOptions::default());
        let a = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        lift(&mut scene, a, 0, 1.0);
        scene.take_changes();
        let oom: Result<()> = Err(SceneError::Store(StoreError::OutOfMemory));

        // The edit fails before its transaction starts: the mesh, the
        // reports and the history are unchanged.
        fault::fail_reserve_on(1);
        assert_eq!(
            scene.edit(a, |tx| tx.set_positions(&[1], &[[1.0, 0.0, 2.0]])),
            oom
        );
        assert_eq!((z(&scene, a, 0), z(&scene, a, 1)), (1.0, 0.0));
        assert!(scene.take_changes().is_empty());
        assert_eq!(scene.history.undo_len(), 1);

        // The placement change fails before anything is recorded either.
        fault::fail_reserve_on(1);
        assert_eq!(scene.set_placement(a, moved(1.0)), oom);
        assert_eq!(scene.placement(a), Ok(Placement::IDENTITY));
        assert!(scene.take_changes().is_empty());
        assert_eq!(scene.history.undo_len(), 1);

        // The hook fires once: later edits record normally.
        lift(&mut scene, a, 1, 2.0);
        assert_eq!(z(&scene, a, 1), 2.0);
        assert_eq!(scene.history.undo_len(), 2);
        assert_eq!(scene.undo(), Ok(true));
        assert_eq!(z(&scene, a, 1), 0.0);
    }

    /// Bytes of each undo step, oldest first.
    fn step_bytes(scene: &Scene) -> Vec<usize> {
        scene.history.undo_step_bytes().collect()
    }

    #[test]
    fn budget_evicts_oldest_steps_and_releases_slots() {
        let remove_three = |scene: &mut Scene, id: MeshId| {
            for t in 0..3 {
                scene.edit(id, |tx| tx.remove_triangles(&[t])).unwrap();
            }
        };
        let mut probe = Scene::new(SceneOptions::default());
        let p = probe.add_mesh(grid(3), MeshOptions::default()).unwrap();
        remove_three(&mut probe, p);
        let sizes = step_bytes(&probe);
        assert_eq!(sizes.len(), 3);
        assert!(sizes.iter().all(|&s| s > 0));

        // Room for the newest two steps only.
        let mut scene = Scene::new(SceneOptions {
            history_budget: sizes[1] + sizes[2],
        });
        let id = scene.add_mesh(grid(3), MeshOptions::default()).unwrap();
        remove_three(&mut scene, id);
        assert_eq!(step_bytes(&scene), sizes[1..]);
        assert_eq!(scene.history.bytes(), sizes[1] + sizes[2]);
        // The evicted step released the slot it had freed; the others not.
        assert_eq!(scene.mesh(id).unwrap().free_triangle_slots(), [0]);
        assert_eq!(scene.undo(), Ok(true));
        assert_eq!(scene.undo(), Ok(true));
        assert_eq!(scene.undo(), Ok(false));
        let m = scene.mesh(id).unwrap();
        assert!(!m.is_triangle_alive(0) && m.is_triangle_alive(1) && m.is_triangle_alive(2));
        // The released slot is reused by the next add.
        let t = scene.edit(id, |tx| tx.add_triangles(&[[0, 1, 4]])).unwrap();
        assert_eq!(t, [0]);

        // With no budget, every step is evicted as soon as it closes.
        let mut zero = Scene::new(SceneOptions { history_budget: 0 });
        let id = zero.add_mesh(grid(3), MeshOptions::default()).unwrap();
        zero.begin_step();
        zero.edit(id, |tx| tx.remove_triangles(&[4])).unwrap();
        assert!(zero.can_undo());
        zero.end_step().unwrap();
        assert!(!zero.can_undo());
        assert_eq!(zero.history.bytes(), 0);
        assert_eq!(zero.mesh(id).unwrap().free_triangle_slots(), [4]);

        // clear_history releases what the stacks reserved.
        let mut scene = Scene::new(SceneOptions::default());
        let id = scene.add_mesh(grid(3), MeshOptions::default()).unwrap();
        scene.edit(id, |tx| tx.remove_triangles(&[2])).unwrap();
        let v = scene
            .edit(id, |tx| tx.add_vertices(&[[9.0, 9.0, 9.0]]))
            .unwrap();
        scene.undo().unwrap();
        scene.clear_history().unwrap();
        assert!(!scene.can_undo() && !scene.can_redo());
        assert_eq!(scene.history.bytes(), 0);
        let m = scene.mesh(id).unwrap();
        assert_eq!(m.free_triangle_slots(), [2]);
        assert_eq!(m.free_vertex_slots(), v);

        // A placement entry counts a constant.
        scene.set_placement(id, moved(1.0)).unwrap();
        assert_eq!(scene.history.bytes(), crate::history::PLACEMENT_BYTES);
    }

    #[test]
    fn history_survives_remove_and_compact() {
        let mut scene = Scene::new(SceneOptions::default());
        let a = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        let b = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        let c = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        scene.begin_step();
        lift(&mut scene, a, 0, 1.0);
        scene.edit(b, |tx| tx.remove_triangles(&[0])).unwrap();
        lift(&mut scene, c, 0, 1.0);
        scene.end_step().unwrap();
        lift(&mut scene, b, 1, 1.0);
        let vb = scene
            .edit(b, |tx| tx.add_vertices(&[[7.0, 7.0, 7.0]]))
            .unwrap();
        scene.undo().unwrap();
        assert_eq!(scene.history.undo_len(), 2);

        // b leaves: its entries go, the step left empty with them, and the
        // slots they reserved (undo and redo side) are released.
        let mb = scene.remove_mesh(b).unwrap();
        assert_eq!(mb.free_triangle_slots(), [0]);
        assert_eq!(mb.free_vertex_slots(), vb);
        assert_eq!(scene.history.undo_len(), 1);
        assert!(!scene.can_redo());

        // c compacts: its edit entries go (nothing to release), and the
        // step left empty with them; its placement entry stays.
        lift(&mut scene, c, 1, 1.0);
        scene.set_placement(c, moved(1.0)).unwrap();
        assert_eq!(scene.history.undo_len(), 3);
        scene.compact(c).unwrap();
        assert_eq!(scene.history.undo_len(), 2);
        assert_eq!(scene.undo(), Ok(true));
        assert_eq!(scene.placement(c), Ok(Placement::IDENTITY));
        assert_eq!(scene.undo(), Ok(true));
        assert_eq!(z(&scene, a, 0), 0.0);
        assert_eq!((z(&scene, c, 0), z(&scene, c, 1)), (1.0, 1.0));
        assert_eq!(scene.undo(), Ok(false));
        assert_eq!(scene.redo(), Ok(true));
        assert_eq!(z(&scene, a, 0), 1.0);
        assert_eq!(scene.redo(), Ok(true));
        assert_eq!(scene.placement(c), Ok(moved(1.0)));

        // Removing a mesh while a step is open drops its open entries.
        scene.begin_step();
        lift(&mut scene, a, 1, 1.0);
        lift(&mut scene, c, 2, 1.0);
        scene.remove_mesh(c).unwrap();
        scene.end_step().unwrap();
        assert_eq!(scene.undo(), Ok(true));
        assert_eq!(z(&scene, a, 1), 0.0);
        assert_eq!(scene.history.undo_len(), 1);
        assert_valid(&scene, a);
    }

    /// Undo can bring the mesh back to the revision a stale BVH was built
    /// for: the BVH is current while `pending` is still `Some`. A later edit
    /// and update must still leave a valid BVH that answers like a fresh one.
    #[test]
    fn manual_bvh_current_by_revision_with_pending_changes() {
        let mut scene = Scene::new(SceneOptions::default());
        let m = scene
            .add_mesh(grid(4), with_mode(UpdateMode::Manual))
            .unwrap();
        lift(&mut scene, m, 6, 1.0);
        assert_eq!(scene.is_current(m), Ok(false));
        scene.undo().unwrap();
        assert_eq!(scene.is_current(m), Ok(true));
        assert!(scene.entries.get(m).unwrap().pending.is_some());

        lift(&mut scene, m, 7, 2.0);
        assert_eq!(scene.is_current(m), Ok(false));
        scene.update(m).unwrap();
        assert_eq!(scene.is_current(m), Ok(true));
        assert_valid(&scene, m);

        let points = [[1.0, 1.0, 3.0], [2.5, 1.5, -1.0], [0.0, 4.0, 0.5]];
        let e = scene.entries.get(m).unwrap();
        let fresh = Bvh::build(&e.mesh, &BuildOptions::default()).unwrap();
        let wants = points.map(|p| {
            fast_mesh_query::closest_point(
                &e.mesh,
                &fresh,
                p,
                &fast_mesh_query::ClosestOptions::default(),
            )
            .unwrap()
            .map(|h| (h.triangle, h.distance))
        });
        for (p, want) in points.into_iter().zip(wants) {
            let got = scene
                .closest_point_on(m, p.map(f64::from), &crate::SceneClosestOptions::default())
                .unwrap()
                .map(|h| (h.hit.triangle, h.hit.distance));
            assert_eq!(got, want);
        }
    }

    #[test]
    fn undo_updates_bvhs_per_mode() {
        let mut scene = Scene::new(SceneOptions::default());
        let e = scene.add_mesh(grid(4), MeshOptions::default()).unwrap();
        let l = scene
            .add_mesh(grid(4), with_mode(UpdateMode::Lazy))
            .unwrap();
        let m = scene
            .add_mesh(grid(4), with_mode(UpdateMode::Manual))
            .unwrap();
        scene.begin_step();
        for id in [e, l, m] {
            lift(&mut scene, id, 6, 1.0);
        }
        scene.end_step().unwrap();
        scene.flush().unwrap();
        scene.update(m).unwrap();
        scene.take_changes();

        let check = |scene: &mut Scene| {
            assert_eq!(scene.is_current(e), Ok(true));
            assert_eq!(scene.is_current(l), Ok(false));
            assert_eq!(scene.is_current(m), Ok(false));
            let ch = scene.take_changes();
            assert_eq!(ch.len(), 3);
            assert!(
                ch.iter()
                    .all(|c| c.changes.as_ref().unwrap().vertices_moved == [6])
            );
            scene.flush().unwrap();
            assert_eq!(scene.is_current(l), Ok(true));
            assert_eq!(scene.is_current(m), Ok(false));
            scene.update(m).unwrap();
            for id in [e, l, m] {
                assert_valid(scene, id);
            }
        };
        scene.undo().unwrap();
        check(&mut scene);
        scene.redo().unwrap();
        check(&mut scene);

        // A failing Eager update does not fail the undo (§15.1).
        fault::fail_bvh_update_on(1);
        assert_eq!(scene.undo(), Ok(true));
        assert_eq!(scene.is_current(e), Ok(false));
        assert!(scene.entries.get(e).unwrap().pending.is_some());
        scene.flush().unwrap();
        assert_eq!(scene.is_current(e), Ok(true));
        assert_valid(&scene, e);
    }

    #[test]
    fn two_subscribers_each_get_all_changes() {
        let mut scene = Scene::new(SceneOptions::default());
        let a = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        let b = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        // A new subscriber does not see the adds made before it.
        let s = scene.subscribe();
        assert_eq!(scene.take_changes_for(s), Ok(Vec::new()));
        assert_eq!(scene.take_changes().len(), 2);

        lift(&mut scene, a, 4, 1.0);
        scene.set_placement(b, moved(1.0)).unwrap();
        let mine = scene.take_changes();
        assert_eq!(mine.len(), 2);
        // Draining the default subscriber leaves the other one's reports.
        lift(&mut scene, a, 1, 1.0);
        let theirs = scene.take_changes_for(s).unwrap();
        assert_eq!(theirs.len(), 2);
        assert_eq!(theirs[0].id, a);
        assert_eq!(theirs[0].changes.as_ref().unwrap().vertices_moved, [1, 4]);
        assert_eq!(theirs[0].colors_dirty, Some(Vec::new()));
        assert!(theirs[0].fields_changed.is_empty());
        assert!(theirs[1].placement_changed && theirs[1].id == b);
        let mine = scene.take_changes();
        assert_eq!(mine.len(), 1);
        assert_eq!(mine[0].changes.as_ref().unwrap().vertices_moved, [1]);

        // Removals, compaction and new meshes reach every subscriber.
        let s2 = scene.subscribe();
        assert_ne!(s, s2);
        let c = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        scene.compact(b).unwrap();
        scene.remove_mesh(a).unwrap();
        for got in [
            scene.take_changes(),
            scene.take_changes_for(s).unwrap(),
            scene.take_changes_for(s2).unwrap(),
        ] {
            assert_eq!(got.len(), 3, "{got:?}");
            assert!(got[0].id == a && got[0].removed);
            assert!(got[1].id == b && got[1].changes.is_none() && !got[1].added);
            assert!(got[2].id == c && got[2].added);
        }
        assert!(scene.take_changes_for(s2).unwrap().is_empty());
    }

    /// Whether a removal is reported depends on each subscriber's own report:
    /// one that saw the add gets `removed`, one that did not gets nothing.
    #[test]
    fn add_then_remove_is_per_subscriber() {
        let mut scene = Scene::new(SceneOptions::default());
        let s = scene.subscribe();
        let id = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        let added = scene.take_changes_for(s).unwrap();
        assert!(added[0].added && added[0].colors_dirty.is_none());
        lift(&mut scene, id, 0, 1.0);
        scene.remove_mesh(id).unwrap();
        let got = scene.take_changes_for(s).unwrap();
        assert_eq!(got.len(), 1);
        assert!(got[0].id == id && got[0].removed && !got[0].added);
        assert_eq!(got[0].changes.as_ref().unwrap().vertices_moved, [0]);
        assert!(scene.take_changes().is_empty());
    }

    #[test]
    fn unsubscribed_id_rejected() {
        let mut scene = Scene::new(SceneOptions::default());
        let a = scene.add_mesh(grid(2), MeshOptions::default()).unwrap();
        scene.take_changes();
        let s = scene.subscribe();
        let keep = scene.subscribe();
        scene.unsubscribe(s).unwrap();
        assert!(matches!(
            scene.take_changes_for(s),
            Err(SceneError::InvalidInput(_))
        ));
        assert!(matches!(
            scene.unsubscribe(s),
            Err(SceneError::InvalidInput(_))
        ));
        // The others keep working, and a removal still cannot fail.
        lift(&mut scene, a, 0, 1.0);
        scene.remove_mesh(a).unwrap();
        assert_eq!(scene.take_changes_for(keep).unwrap().len(), 1);
        assert_eq!(scene.take_changes().len(), 1);
        // Ids are never reused.
        assert!(scene.subscribe() != s);
    }

    #[test]
    fn channel_writes_are_reported() {
        let mut scene = Scene::new(SceneOptions::default());
        let id = scene.add_mesh(grid(1), MeshOptions::default()).unwrap();
        let s = scene.subscribe();
        scene.take_changes();
        scene
            .add_channel(id, ChannelDesc::derived("curv", 1))
            .unwrap();
        scene
            .add_channel(id, ChannelDesc::derived("other", 1))
            .unwrap();
        scene.derived_channel_mut(id, "curv").unwrap()[0] = 1.0;
        scene.derived_channel_mut(id, "curv").unwrap()[1] = 1.0;
        let ch = scene.take_changes();
        assert_eq!(ch.len(), 1);
        assert_eq!(ch[0].channels_written, ["curv", "other"]);
        assert_eq!(ch[0].changes.as_ref().map(ChangeSet::is_empty), Some(true));
        assert!(!ch[0].placement_changed && !ch[0].added);
        scene.remove_channel(id, "other").unwrap();
        // Failed calls report nothing.
        assert!(scene.derived_channel_mut(id, "nope").is_err());
        assert!(scene.remove_channel(id, "nope").is_err());
        assert_eq!(scene.take_changes()[0].channels_written, ["other"]);
        assert!(scene.take_changes().is_empty());
        assert_eq!(
            scene.take_changes_for(s).unwrap()[0].channels_written,
            ["curv", "other"]
        );
    }

    #[test]
    fn field_prefix_is_reserved() {
        let mut scene = Scene::new(SceneOptions::default());
        let id = scene.add_mesh(grid(1), MeshOptions::default()).unwrap();
        scene.take_changes();
        assert!(matches!(
            scene.add_channel(id, ChannelDesc::derived("field:d", 1)),
            Err(SceneError::InvalidInput(_))
        ));
        assert!(scene.mesh(id).unwrap().channel("field:d").is_none());
        assert!(matches!(
            scene.remove_channel(id, "field:d"),
            Err(SceneError::InvalidInput(_))
        ));
        assert!(matches!(
            scene.derived_channel_mut(id, "field:d"),
            Err(SceneError::InvalidInput(_))
        ));
        assert!(scene.take_changes().is_empty());
        // Only the exact prefix is reserved.
        scene
            .add_channel(id, ChannelDesc::derived("fields", 1))
            .unwrap();
    }

    /// A wavy `n × n` grid sheet.
    fn sheet(n: u32) -> Mesh {
        let mut positions = Vec::new();
        for y in 0..=n {
            for x in 0..=n {
                let (fx, fy) = (x as f32 * 0.1, y as f32 * 0.1);
                positions.extend([fx, fy, (fx * 3.1).sin() * (fy * 1.7).cos() * 0.2]);
            }
        }
        let mut indices = Vec::new();
        for y in 0..n {
            for x in 0..n {
                let a = y * (n + 1) + x;
                indices.extend([a, a + 1, a + n + 2, a, a + n + 2, a + n + 1]);
            }
        }
        Mesh::from_buffers(&positions, &indices).unwrap()
    }

    #[test]
    fn mesh_built_in_steps_matches_add_mesh() {
        // Twins: one adds the sheet at once; the other builds it in steps
        // while the scene changes (another mesh moved and edited, a removal
        // freeing a slot before), then adds it.
        let opts = MeshOptions {
            placement: Placement {
                rotation: [[0.0, -1.0, 0.0], [1.0, 0.0, 0.0], [0.0, 0.0, 1.0]],
                translation: [0.5, 0.1, -0.2],
                ..Placement::IDENTITY
            },
            ..MeshOptions::default()
        };
        for budget in [1, 97, 5000, usize::MAX] {
            let mut twins: Vec<(Scene, MeshId)> = (0..2)
                .map(|_| {
                    let mut scene = Scene::new(SceneOptions::default());
                    let gone = scene.add_mesh(tri(), MeshOptions::default()).unwrap();
                    let other = scene.add_mesh(sheet(6), MeshOptions::default()).unwrap();
                    scene.remove_mesh(gone).unwrap();
                    scene.take_changes();
                    (scene, other)
                })
                .collect();
            let mut build = MeshBuild::new(sheet(30), opts).unwrap();
            let mut steps = 0;
            while !build.step(budget).unwrap() {
                steps += 1;
                if steps == 3 {
                    let (scene, other) = &mut twins[1];
                    scene
                        .set_placement(
                            *other,
                            Placement {
                                translation: [0.0, 0.0, 0.3],
                                ..Placement::IDENTITY
                            },
                        )
                        .unwrap();
                    scene
                        .edit(*other, |tx| tx.set_positions(&[0], &[[0.0, 0.0, 0.1]]))
                        .unwrap();
                }
            }
            if steps < 3 {
                let (scene, other) = &mut twins[1];
                scene
                    .set_placement(
                        *other,
                        Placement {
                            translation: [0.0, 0.0, 0.3],
                            ..Placement::IDENTITY
                        },
                    )
                    .unwrap();
                scene
                    .edit(*other, |tx| tx.set_positions(&[0], &[[0.0, 0.0, 0.1]]))
                    .unwrap();
            }
            if budget == 1 {
                assert!(steps > 100, "{steps}");
            }
            let built = twins[1].0.add_mesh_built(build).unwrap();
            let (scene, other) = &mut twins[0];
            scene
                .set_placement(
                    *other,
                    Placement {
                        translation: [0.0, 0.0, 0.3],
                        ..Placement::IDENTITY
                    },
                )
                .unwrap();
            scene
                .edit(*other, |tx| tx.set_positions(&[0], &[[0.0, 0.0, 0.1]]))
                .unwrap();
            let added = scene.add_mesh(sheet(30), opts).unwrap();
            assert_eq!(added, built, "the same slot");
            let [(a, _), (b, _)] = &mut twins[..] else {
                unreachable!()
            };
            assert_eq!(a.take_changes(), b.take_changes());
            let (ba, bb) = (a.bvh(added).unwrap(), b.bvh(built).unwrap());
            assert_eq!((ba.node_count(), ba.depth()), (bb.node_count(), bb.depth()));
            assert_eq!(ba.root_bounds(), bb.root_bounds());
            bb.validate(b.mesh(built).unwrap()).unwrap();
            for k in 0..20 {
                let p = [0.1 * f64::from(k) - 0.5, 0.15 * f64::from(k), 0.3];
                let o = crate::SceneClosestOptions::default();
                assert_eq!(
                    a.closest_point(p, &o).unwrap(),
                    b.closest_point(p, &o).unwrap()
                );
            }
        }
        // An invalid placement is refused before anything is built.
        let bad = MeshOptions {
            placement: Placement {
                rotation: [[2.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]],
                translation: [0.0; 3],
                ..Placement::IDENTITY
            },
            ..MeshOptions::default()
        };
        assert!(matches!(
            MeshBuild::new(tri(), bad),
            Err(SceneError::InvalidInput(_))
        ));
    }

    #[test]
    fn invalid_bvh_policy_is_refused_before_the_build() {
        let bad = MeshOptions {
            bvh_policy: UpdatePolicy {
                full_rebuild_fraction: 2.0,
                ..UpdatePolicy::default()
            },
            ..MeshOptions::default()
        };
        // `add_mesh` rejects the policy like the build would, without building.
        let mut scene = Scene::new(SceneOptions::default());
        assert!(matches!(
            scene.add_mesh(tri(), bad),
            Err(SceneError::Bvh(_))
        ));
        assert!(scene.ids().next().is_none());
        // So does a stepped build, before its first step.
        assert!(matches!(
            MeshBuild::new(tri(), bad),
            Err(SceneError::Bvh(_))
        ));
    }

    #[test]
    fn mesh_built_with_normals_in_steps_matches_add_mesh_and_set_normals() {
        // Twins: one adds the sheet and turns its normals on; the other
        // computes the normals in the build's steps, outside the scene, and
        // adds it with them already on. Same normals bit for bit, same
        // reports, and turning them on again changes nothing.
        let bits =
            |n: &[[f32; 3]]| -> Vec<u32> { n.iter().flatten().map(|x| x.to_bits()).collect() };
        let opts = MeshOptions::default();
        let plain_steps = {
            let mut build = MeshBuild::new(sheet(30), opts).unwrap();
            let mut steps = 0;
            while !build.step(97).unwrap() {
                steps += 1;
            }
            steps
        };
        // `None`: the build is added without a step (the add finishes it).
        for budget in [Some(1), Some(97), Some(5000), Some(usize::MAX), None] {
            let mut a = Scene::new(SceneOptions::default());
            let mut b = Scene::new(SceneOptions::default());
            let added = a.add_mesh(sheet(30), opts).unwrap();
            a.set_normals(added, true).unwrap();
            let mut build = MeshBuild::new(sheet(30), opts).unwrap();
            build.set_normals(true);
            if let Some(budget) = budget {
                let mut steps = 0;
                while !build.step(budget).unwrap() {
                    steps += 1;
                }
                assert!(build.is_done());
                if budget == 97 {
                    assert!(
                        steps > plain_steps,
                        "{steps} vs {plain_steps}: normals take steps"
                    );
                }
            }
            let built = b.add_mesh_built(build).unwrap();
            assert_eq!(added, built);
            assert_eq!(a.take_changes(), b.take_changes(), "{budget:?}");
            assert_eq!(
                bits(a.normals(added).unwrap().unwrap()),
                bits(b.normals(built).unwrap().unwrap()),
                "{budget:?}"
            );
            b.set_normals(built, true).unwrap();
            assert!(b.take_changes().is_empty(), "already on");
            // They follow an edit alike (the triangle snapshot is the same).
            for s in [&mut a, &mut b] {
                s.edit(added, |tx| {
                    tx.remove_triangles(&[3])?;
                    tx.set_positions(&[40], &[[0.5, 0.5, 0.4]])
                })
                .unwrap();
            }
            assert_eq!(a.take_changes(), b.take_changes());
            assert_eq!(
                bits(a.normals(added).unwrap().unwrap()),
                bits(b.normals(built).unwrap().unwrap())
            );
        }
        // Turned off again before the add: no normals, as from `add_mesh`.
        let mut b = Scene::new(SceneOptions::default());
        let mut build = MeshBuild::new(sheet(4), opts).unwrap();
        build.set_normals(true);
        build.set_normals(false);
        let id = b.add_mesh_built(build).unwrap();
        assert_eq!(b.normals(id).unwrap(), None);
    }
}
