use crate::channel::Channel;
use crate::column::{ColumnPatch, try_reserve_exact};
use crate::{Mesh, Result, StoreError, TriangleId, VertexId};

/// What an edit, undo or redo changed. All lists are sorted and free of duplicates.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ChangeSet {
    pub vertices_added: Vec<VertexId>,
    pub vertices_removed: Vec<VertexId>,
    /// Existing vertices whose position changed. In a set produced by
    /// [`ChangeSet::merge`], such a vertex may also have changed values in any
    /// channel, so treat it as dirty for all channels.
    pub vertices_moved: Vec<VertexId>,
    pub triangles_added: Vec<TriangleId>,
    pub triangles_removed: Vec<TriangleId>,
    /// Existing triangles whose vertex ids changed.
    pub triangles_changed: Vec<TriangleId>,
    /// Source channels written for existing vertices: (channel name, vertex ids).
    pub channels: Vec<(String, Vec<VertexId>)>,
    /// Channels that went away or came back whole (a
    /// [`crate::Transaction::drop_channel`], its undo or redo), sorted by name:
    /// read [`Mesh::channel`] for where they stand now. Their values are not
    /// listed in [`ChangeSet::channels`].
    pub channels_toggled: Vec<String>,
}

impl ChangeSet {
    /// True when triangles were added, removed or rewritten.
    pub fn topology_changed(&self) -> bool {
        !(self.triangles_added.is_empty()
            && self.triangles_removed.is_empty()
            && self.triangles_changed.is_empty())
    }

    pub fn is_empty(&self) -> bool {
        !self.topology_changed()
            && self.vertices_added.is_empty()
            && self.vertices_removed.is_empty()
            && self.vertices_moved.is_empty()
            && self.channels.iter().all(|(_, v)| v.is_empty())
            && self.channels_toggled.is_empty()
    }

    /// Folds `later`, the change set of an edit (or undo or redo) made after `self`,
    /// into `self`, so that `self` describes the net effect of both. Per slot:
    ///
    /// - added, then removed: reported as neither;
    /// - removed, then added again (slot reuse): reported as moved (vertex) or changed
    ///   (triangle), because the slot was alive before and is alive after;
    /// - moved and changed are unions, minus slots that end up added or removed;
    /// - channel lists are unioned per channel name, minus vertices that end up added
    ///   or removed. A reused (removed, then added) vertex is added to every channel
    ///   list named in either input, because its slot got brand-new contents. Names
    ///   are kept even when their list ends up empty.
    ///
    /// A slot that was written and then restored to its original value stays in the
    /// moved, changed and channel lists; the lists are supersets of the real
    /// differences. All lists stay sorted, duplicate-free and disjoint.
    ///
    /// In a merged set, a vertex in `vertices_moved` may have changed values in any
    /// channel (a reused slot may differ in channels no input named), so consumers
    /// must treat it as dirty for all channels.
    ///
    /// Both sets must satisfy the `ChangeSet` invariants: every list sorted and
    /// duplicate-free, added, removed and moved/changed disjoint, and channel lists
    /// free of added and removed vertices. Sets returned by this crate do.
    pub fn merge(&mut self, later: &ChangeSet) {
        for cs in [&*self, later] {
            let strictly_sorted = |l: &Vec<u32>| l.windows(2).all(|w| w[0] < w[1]);
            debug_assert!(
                strictly_sorted(&cs.vertices_added)
                    && strictly_sorted(&cs.vertices_removed)
                    && strictly_sorted(&cs.vertices_moved)
                    && strictly_sorted(&cs.triangles_added)
                    && strictly_sorted(&cs.triangles_removed)
                    && strictly_sorted(&cs.triangles_changed)
                    && cs.channels.iter().all(|(_, v)| strictly_sorted(v)),
                "change set lists must be sorted and duplicate-free"
            );
        }
        let (vertices_added, vertices_removed, reborn_v) = merge_slots(
            &self.vertices_added,
            &self.vertices_removed,
            &later.vertices_added,
            &later.vertices_removed,
        );
        let (triangles_added, triangles_removed, reborn_t) = merge_slots(
            &self.triangles_added,
            &self.triangles_removed,
            &later.triangles_added,
            &later.triangles_removed,
        );
        let ended = union(&vertices_added, &vertices_removed);
        let moved = union(
            &union(&self.vertices_moved, &later.vertices_moved),
            &reborn_v,
        );
        self.vertices_moved = difference(&moved, &ended);
        let ended_t = union(&triangles_added, &triangles_removed);
        let changed = union(
            &union(&self.triangles_changed, &later.triangles_changed),
            &reborn_t,
        );
        self.triangles_changed = difference(&changed, &ended_t);

        for (name, ids) in &later.channels {
            match self.channels.iter_mut().find(|(n, _)| n == name) {
                Some((_, mine)) => *mine = union(mine, ids),
                None => self.channels.push((name.clone(), ids.clone())),
            }
        }
        for (_, ids) in &mut self.channels {
            *ids = difference(ids, &ended);
        }
        for (_, ids) in &mut self.channels {
            *ids = union(ids, &reborn_v);
        }

        for name in &later.channels_toggled {
            if let Err(at) = self.channels_toggled.binary_search(name) {
                self.channels_toggled.insert(at, name.clone());
            }
        }

        self.vertices_added = vertices_added;
        self.vertices_removed = vertices_removed;
        self.triangles_added = triangles_added;
        self.triangles_removed = triangles_removed;
    }

    fn inverted(mut self) -> Self {
        std::mem::swap(&mut self.vertices_added, &mut self.vertices_removed);
        std::mem::swap(&mut self.triangles_added, &mut self.triangles_removed);
        self
    }
}

/// Sorted union of two sorted, duplicate-free lists.
fn union(a: &[u32], b: &[u32]) -> Vec<u32> {
    let mut out = Vec::with_capacity(a.len() + b.len());
    let (mut i, mut j) = (0, 0);
    while i < a.len() && j < b.len() {
        match a[i].cmp(&b[j]) {
            std::cmp::Ordering::Less => {
                out.push(a[i]);
                i += 1;
            }
            std::cmp::Ordering::Greater => {
                out.push(b[j]);
                j += 1;
            }
            std::cmp::Ordering::Equal => {
                out.push(a[i]);
                i += 1;
                j += 1;
            }
        }
    }
    out.extend_from_slice(&a[i..]);
    out.extend_from_slice(&b[j..]);
    out
}

/// Elements of `a` that are not in `b` (both sorted, duplicate-free).
fn difference(a: &[u32], b: &[u32]) -> Vec<u32> {
    let mut j = 0;
    a.iter()
        .copied()
        .filter(|&x| {
            while j < b.len() && b[j] < x {
                j += 1;
            }
            !(j < b.len() && b[j] == x)
        })
        .collect()
}

/// Elements of both `a` and `b` (both sorted, duplicate-free).
fn common(a: &[u32], b: &[u32]) -> Vec<u32> {
    difference(a, &difference(a, b))
}

/// Net added and removed slots of two consecutive change sets, plus the slots that
/// were removed and then added again.
fn merge_slots(
    add1: &[u32],
    rem1: &[u32],
    add2: &[u32],
    rem2: &[u32],
) -> (Vec<u32>, Vec<u32>, Vec<u32>) {
    let added = union(&difference(add1, rem2), &difference(add2, rem1));
    let removed = union(&difference(rem1, add2), &difference(rem2, add1));
    let reborn = common(rem1, add2);
    (added, removed, reborn)
}

/// Which slots of a [`Patch`] to release, see [`Patch::release`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PatchSide {
    /// The patch sits on an undo stack: release the slots it removed.
    Undoable,
    /// The patch was undone and sits on a redo stack: release the slots it created.
    Redoable,
}

/// Whether an externally held [`Patch`]'s edit is currently applied to the mesh,
/// see [`Mesh::release_patch_slots`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PatchState {
    /// The patch's edit is applied (as on an undo stack): release the slots it removed.
    Applied,
    /// The patch was undone (as on a redo stack): release the slots it created.
    Undone,
}

/// The recorded effect of one committed transaction. Re-apply it with
/// [`Patch::apply`] (redo) or undo it with [`Patch::revert`].
///
/// A patch only applies to the mesh that produced it, at the matching revision:
/// `revert` needs the mesh exactly as the commit left it, `apply` needs it exactly as
/// it was before the commit.
#[derive(Debug, Clone)]
pub struct Patch {
    pub(crate) mesh_uid: u64,
    pub(crate) epoch: u32,
    pub(crate) base_revision: u64,
    pub(crate) revision: u64,
    pub(crate) positions: ColumnPatch<[f32; 3]>,
    pub(crate) triangles: ColumnPatch<[u32; 3]>,
    pub(crate) vertex_live: ColumnPatch<u64>,
    pub(crate) triangle_live: ColumnPatch<u64>,
    pub(crate) vertex_refs: ColumnPatch<u32>,
    /// Per source channel, keyed by channel id (not name).
    pub(crate) channel_data: Vec<(u64, ColumnPatch<f32>)>,
    /// Ids of the channels this edit dropped: hidden when applied, back when
    /// reverted.
    pub(crate) dropped_channels: Vec<u64>,
    /// Bytes of the dropped channels' values, kept on the mesh for this patch.
    pub(crate) dropped_bytes: usize,
    /// The channel id the next added channel would have got when this patch was
    /// recorded: a channel at or past it is newer than the patch.
    pub(crate) channels_before: u64,
    pub(crate) changes: ChangeSet,
}

impl Patch {
    /// The changes this patch makes when applied.
    pub fn changes(&self) -> &ChangeSet {
        &self.changes
    }

    /// True when the transaction changed nothing.
    pub fn is_empty(&self) -> bool {
        self.base_revision == self.revision
    }

    /// Mesh revision before the commit.
    pub fn base_revision(&self) -> u64 {
        self.base_revision
    }

    /// Mesh revision after the commit.
    pub fn revision(&self) -> u64 {
        self.revision
    }

    /// Approximate heap memory held by this patch.
    pub fn byte_size(&self) -> usize {
        let c = &self.changes;
        let ids = c.vertices_added.len()
            + c.vertices_removed.len()
            + c.vertices_moved.len()
            + c.triangles_added.len()
            + c.triangles_removed.len()
            + c.triangles_changed.len()
            + c.channels.iter().map(|(_, v)| v.len()).sum::<usize>();
        self.positions.byte_size()
            + self.triangles.byte_size()
            + self.vertex_live.byte_size()
            + self.triangle_live.byte_size()
            + self.vertex_refs.byte_size()
            + self
                .channel_data
                .iter()
                .map(|(_, p)| 8 + p.byte_size())
                .sum::<usize>()
            + ids * 4
            + self.dropped_bytes
    }

    /// Re-applies the patch (redo). The mesh must be at [`Patch::base_revision`].
    /// If memory runs out, the mesh is left unchanged.
    pub fn apply(&self, mesh: &mut Mesh) -> Result<ChangeSet> {
        self.check(mesh, self.base_revision)?;
        // Phase A (the only fallible step): reserve capacity on every column. This
        // never changes a length, so a failure leaves the mesh exactly as it was.
        let vertex_slots = mesh.positions.len().max(self.positions.required_len());
        mesh.positions
            .try_reserve_to(self.positions.required_len())?;
        mesh.triangles
            .try_reserve_to(self.triangles.required_len())?;
        mesh.vertex_live
            .try_reserve_to(self.vertex_live.required_len())?;
        mesh.triangle_live
            .try_reserve_to(self.triangle_live.required_len())?;
        mesh.vertex_refs
            .try_reserve_to(self.vertex_refs.required_len())?;
        for c in &mut mesh.channels {
            c.data.try_reserve_to(self.channel_len(c, vertex_slots))?;
        }

        // Phase B: grow within the reserved capacity. Only adds dead slots.
        mesh.positions
            .resize_reserved(self.positions.required_len(), [0.0; 3]);
        mesh.triangles
            .resize_reserved(self.triangles.required_len(), [0; 3]);
        mesh.vertex_live
            .resize_reserved(self.vertex_live.required_len(), 0);
        mesh.triangle_live
            .resize_reserved(self.triangle_live.required_len(), 0);
        mesh.vertex_refs
            .resize_reserved(self.vertex_refs.required_len(), 0);
        for c in &mut mesh.channels {
            let len = self.channel_len(c, vertex_slots);
            c.data.resize_reserved(len, c.desc.default);
        }

        // Phase C: write. From here on nothing can fail (the incidence index is
        // dropped instead if it cannot follow).
        self.forget_newer_bound_channels(mesh);
        let c = &self.changes;
        let ids = [
            &c.triangles_added[..],
            &c.triangles_removed[..],
            &c.triangles_changed[..],
        ];
        mesh.with_incidence(|inc, m| inc.remove_alive(m, &ids));
        self.positions.apply(&mut mesh.positions);
        self.triangles.apply(&mut mesh.triangles);
        self.vertex_live.apply(&mut mesh.vertex_live);
        self.triangle_live.apply(&mut mesh.triangle_live);
        self.vertex_refs.apply(&mut mesh.vertex_refs);
        for (id, p) in &self.channel_data {
            if let Some(i) = mesh.channel_index_by_id(*id) {
                p.apply(&mut mesh.channels[i].data);
            }
        }
        for &id in &self.dropped_channels {
            if let Some(i) = mesh.channel_index_by_id(id) {
                mesh.channels[i].hidden = true;
            }
        }
        mesh.live_vertices = mesh.live_vertices + c.vertices_added.len() - c.vertices_removed.len();
        mesh.live_triangles =
            mesh.live_triangles + c.triangles_added.len() - c.triangles_removed.len();
        mesh.revision = self.revision;
        if c.topology_changed() {
            mesh.adjacency = None;
            mesh.with_incidence(|inc, m| inc.insert_alive(m, &ids));
        }
        Ok(self.changes.clone())
    }

    /// Removes the [`topology_bound`](crate::ChannelDesc::topology_bound)
    /// channels added after this patch was recorded: its undo or redo takes the
    /// mesh to a state they never described.
    fn forget_newer_bound_channels(&self, mesh: &mut Mesh) {
        mesh.channels
            .retain(|c| !(c.desc.topology_bound && c.id >= self.channels_before));
    }

    /// Undoes the patch. The mesh must be at [`Patch::revision`].
    pub fn revert(&self, mesh: &mut Mesh) -> Result<ChangeSet> {
        self.check(mesh, self.revision)?;
        self.forget_newer_bound_channels(mesh);
        let c = &self.changes;
        let ids = [
            &c.triangles_added[..],
            &c.triangles_removed[..],
            &c.triangles_changed[..],
        ];
        mesh.with_incidence(|inc, m| inc.remove_alive(m, &ids));
        self.positions.revert(&mut mesh.positions);
        self.triangles.revert(&mut mesh.triangles);
        self.vertex_live.revert(&mut mesh.vertex_live);
        self.triangle_live.revert(&mut mesh.triangle_live);
        self.vertex_refs.revert(&mut mesh.vertex_refs);
        for (id, p) in &self.channel_data {
            if let Some(i) = mesh.channel_index_by_id(*id) {
                p.revert(&mut mesh.channels[i].data);
            }
        }
        for &id in &self.dropped_channels {
            if let Some(i) = mesh.channel_index_by_id(id) {
                // A channel added since under the same name gives way.
                let name = mesh.channels[i].desc.name.clone();
                if let Some(newer) = mesh.channel_index(&name) {
                    mesh.channels.remove(newer);
                }
                if let Some(i) = mesh.channel_index_by_id(id) {
                    mesh.channels[i].hidden = false;
                }
            }
        }
        mesh.live_vertices = mesh.live_vertices + c.vertices_removed.len() - c.vertices_added.len();
        mesh.live_triangles =
            mesh.live_triangles + c.triangles_removed.len() - c.triangles_added.len();
        mesh.revision = self.base_revision;
        if c.topology_changed() {
            mesh.adjacency = None;
            mesh.with_incidence(|inc, m| inc.insert_alive(m, &ids));
        }
        Ok(self.changes.clone().inverted())
    }

    /// Takes in `later`, the patch of the edit made right after this one, so that
    /// this patch does both at once; `later` is left empty. For edits that are
    /// undone and redone together: apart, each keeps every value it wrote, however
    /// often the same one is written.
    ///
    /// Slots that this patch created and `later` removed go back to the free lists
    /// of `mesh` at once, as if both were one transaction: neither the undo nor the
    /// redo of the merged patch needs them.
    ///
    /// Returns `false`, with both patches as before, when one would hold more than
    /// twice what the two hold: an edit in between that was undone leaves its new
    /// slots behind, and one patch would have a value for each of them.
    ///
    /// Call it while both patches are applied, or both undone, and before either is
    /// released (see [`Patch::release`]).
    ///
    /// # Errors
    /// [`StoreError::PatchMismatch`] when one is of another mesh or `later` does not
    /// follow this patch, [`StoreError::StalePatch`] when the mesh was compacted
    /// since, and [`StoreError::OutOfMemory`]. Both patches are then as before.
    pub fn merge(&mut self, later: &mut Patch, mesh: &mut Mesh) -> Result<bool> {
        if self.mesh_uid != mesh.uid || later.mesh_uid != mesh.uid {
            return Err(StoreError::PatchMismatch);
        }
        if self.epoch != mesh.epoch || later.epoch != mesh.epoch {
            return Err(StoreError::StalePatch);
        }
        if later.base_revision != self.revision {
            return Err(StoreError::PatchMismatch);
        }
        if self.gap_bytes(later) > self.byte_size() + later.byte_size() {
            return Ok(false);
        }
        // Phase A (the only fallible step): the merged vectors, or room for them.
        let positions = self.positions.prepare_merge(&later.positions)?;
        let triangles = self.triangles.prepare_merge(&later.triangles)?;
        let vertex_live = self.vertex_live.prepare_merge(&later.vertex_live)?;
        let triangle_live = self.triangle_live.prepare_merge(&later.triangle_live)?;
        let vertex_refs = self.vertex_refs.prepare_merge(&later.vertex_refs)?;
        let mut channels = Vec::new();
        try_reserve_exact(&mut channels, later.channel_data.len())?;
        for (id, p) in &later.channel_data {
            let mine = self.channel_data.iter_mut().find(|(i, _)| i == id);
            channels.push(match mine {
                Some((_, mine)) => mine.prepare_merge(p)?,
                None => None,
            });
        }
        try_reserve_exact(&mut self.channel_data, later.channel_data.len())?;
        try_reserve_exact(&mut later.dropped_channels, self.dropped_channels.len())?;

        // Phase B: from here on nothing can fail.
        self.positions
            .merge(std::mem::take(&mut later.positions), positions);
        self.triangles
            .merge(std::mem::take(&mut later.triangles), triangles);
        self.vertex_live
            .merge(std::mem::take(&mut later.vertex_live), vertex_live);
        self.triangle_live
            .merge(std::mem::take(&mut later.triangle_live), triangle_live);
        self.vertex_refs
            .merge(std::mem::take(&mut later.vertex_refs), vertex_refs);
        for ((id, p), prepared) in later.channel_data.drain(..).zip(channels) {
            match self.channel_data.iter_mut().find(|(i, _)| *i == id) {
                Some((_, mine)) => mine.merge(p, prepared),
                None => self.channel_data.push((id, p)),
            }
        }
        // An undo brings them back in this order: a channel dropped later may have
        // the name of one dropped earlier, which is then the one that stays.
        later.dropped_channels.append(&mut self.dropped_channels);
        self.dropped_channels = std::mem::take(&mut later.dropped_channels);
        self.dropped_bytes += std::mem::take(&mut later.dropped_bytes);
        let changes = std::mem::take(&mut later.changes);
        mesh.release_vertices(&common(
            &self.changes.vertices_added,
            &changes.vertices_removed,
        ));
        mesh.release_triangles(&common(
            &self.changes.triangles_added,
            &changes.triangles_removed,
        ));
        self.changes.merge(&changes);
        self.revision = later.revision;
        later.base_revision = later.revision;
        Ok(true)
    }

    /// The bytes that a merge with `later` adds to what the two hold.
    fn gap_bytes(&self, later: &Patch) -> usize {
        let channels = later.channel_data.iter().map(|(id, p)| {
            let mine = self.channel_data.iter().find(|(i, _)| i == id);
            mine.map_or(0, |(_, mine)| mine.gap_bytes(p))
        });
        self.positions.gap_bytes(&later.positions)
            + self.triangles.gap_bytes(&later.triangles)
            + self.vertex_live.gap_bytes(&later.vertex_live)
            + self.triangle_live.gap_bytes(&later.triangle_live)
            + self.vertex_refs.gap_bytes(&later.vertex_refs)
            + channels.sum::<usize>()
    }

    /// Returns the slots this patch reserves to the mesh's free lists, for a patch
    /// that is dropped without being undone or redone again: the removed slots for
    /// [`PatchSide::Undoable`], the created slots for [`PatchSide::Redoable`].
    /// Does nothing when the patch is stale (another mesh, or the mesh was compacted),
    /// because its slots no longer exist.
    ///
    /// Call it at most once per patch, and only when the patch is discarded from a
    /// history. Calling it twice, or while a history still holds the patch, corrupts
    /// slot reuse.
    pub fn release(&self, mesh: &mut Mesh, side: PatchSide) {
        if self.mesh_uid != mesh.uid || self.epoch != mesh.epoch {
            return;
        }
        let c = &self.changes;
        match side {
            PatchSide::Undoable => {
                mesh.release_vertices(&c.vertices_removed);
                mesh.release_triangles(&c.triangles_removed);
                // The edit stays for good: so does the drop.
                mesh.channels
                    .retain(|ch| !(ch.hidden && self.dropped_channels.contains(&ch.id)));
            }
            PatchSide::Redoable => {
                mesh.release_vertices(&c.vertices_added);
                mesh.release_triangles(&c.triangles_added);
            }
        }
    }

    /// Length channel `c` needs after [`Patch::apply`]: every vertex slot, and
    /// everything this patch writes to it.
    fn channel_len(&self, c: &Channel, vertex_slots: usize) -> usize {
        let own = self
            .channel_data
            .iter()
            .find(|(id, _)| *id == c.id)
            .map_or(0, |(_, p)| p.required_len());
        own.max(vertex_slots * c.desc.width)
    }

    fn check(&self, mesh: &Mesh, expected_revision: u64) -> Result<()> {
        if self.mesh_uid != mesh.uid {
            return Err(StoreError::PatchMismatch);
        }
        if self.epoch != mesh.epoch {
            return Err(StoreError::StalePatch);
        }
        if mesh.revision != expected_revision {
            return Err(StoreError::PatchMismatch);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use crate::column::fail_allocations_after;
    use crate::{ChangeSet, ChannelDesc, Mesh, Patch, PatchSide, StoreError};

    fn quad() -> Mesh {
        Mesh::from_buffers(
            &[0., 0., 0., 1., 0., 0., 1., 1., 0., 0., 1., 0.],
            &[0, 1, 2, 0, 2, 3],
        )
        .unwrap()
    }

    #[test]
    fn release_matches_history_eviction() {
        let mut m = quad();
        let mut tx = m.begin_edit();
        tx.remove_triangles(&[1]).unwrap();
        tx.remove_vertices(&[3]).unwrap();
        let removal = tx.commit().unwrap();
        assert!(m.free_vertex_slots().is_empty(), "reserved by the patch");
        // The wrong side releases nothing.
        removal.release(&mut m, PatchSide::Redoable);
        assert!(m.free_vertex_slots().is_empty());
        removal.release(&mut m, PatchSide::Undoable);
        assert_eq!(m.free_vertex_slots(), &[3]);
        assert_eq!(m.free_triangle_slots(), &[1]);

        let mut tx = m.begin_edit();
        tx.add_vertices(&[[0.; 3]]).unwrap();
        let creation = tx.commit().unwrap();
        creation.revert(&mut m).unwrap();
        assert!(m.free_vertex_slots().is_empty(), "reserved for redo");
        creation.release(&mut m, PatchSide::Redoable);
        assert_eq!(m.free_vertex_slots(), &[3]);
    }

    #[test]
    fn merge_applies_net_effect_rules() {
        let mut a = ChangeSet {
            vertices_added: vec![5],
            vertices_removed: vec![2],
            vertices_moved: vec![1, 3],
            triangles_added: vec![4],
            triangles_removed: vec![0],
            triangles_changed: vec![1],
            channels: vec![("c".into(), vec![1, 3])],
            channels_toggled: vec![],
        };
        let b = ChangeSet {
            vertices_added: vec![2],
            vertices_removed: vec![3, 5],
            vertices_moved: vec![1],
            triangles_added: vec![0],
            triangles_removed: vec![4],
            triangles_changed: vec![],
            channels: vec![("c".into(), vec![0]), ("d".into(), vec![1])],
            channels_toggled: vec![],
        };
        a.merge(&b);
        assert_eq!(a.vertices_added, Vec::<u32>::new());
        assert_eq!(a.vertices_removed, vec![3]);
        assert_eq!(a.vertices_moved, vec![1, 2]);
        assert_eq!(a.triangles_added, Vec::<u32>::new());
        assert_eq!(a.triangles_removed, Vec::<u32>::new());
        assert_eq!(a.triangles_changed, vec![0, 1]);
        assert_eq!(
            a.channels,
            vec![
                ("c".to_string(), vec![0, 1, 2]),
                ("d".to_string(), vec![1, 2])
            ]
        );
    }

    /// Two edits of a quad with a channel `c` and UVs, in a row: the second
    /// removes a vertex and a triangle the first made, takes back a move and
    /// drops the UVs.
    fn two_edits() -> (Mesh, Patch, Patch) {
        let mut m = quad();
        m.add_channel(ChannelDesc::source("c", 1)).unwrap();
        m.add_uvs(&[0., 0., 1., 0., 1., 1., 0., 1.]).unwrap();
        let mut tx = m.begin_edit();
        let v = tx.add_vertices(&[[5.; 3], [6.; 3]]).unwrap();
        let t = tx.add_triangles(&[[0, 1, v[0]], [1, 2, v[1]]]).unwrap();
        tx.set_positions(&[2, 0], &[[7.; 3], [8.; 3]]).unwrap();
        tx.write_channel("c", &[3], &[3.]).unwrap();
        let first = tx.commit().unwrap();
        assert_eq!((&v[..], &t[..]), (&[4, 5][..], &[2, 3][..]));
        let mut tx = m.begin_edit();
        tx.remove_triangles(&[2, 0]).unwrap();
        tx.remove_vertices(&[4]).unwrap();
        tx.set_positions(&[2, 1], &[[1., 1., 0.], [9.; 3]]).unwrap();
        tx.write_channel("c", &[1, 3], &[1., 4.]).unwrap();
        tx.drop_channel("uv").unwrap();
        let second = tx.commit().unwrap();
        (m, first, second)
    }

    /// What of a mesh can be read, dead slots included.
    #[derive(Debug, PartialEq)]
    struct Contents {
        positions: Vec<[f32; 3]>,
        triangles: Vec<[u32; 3]>,
        c: Vec<f32>,
        uvs: Option<Vec<f32>>,
    }

    fn contents(m: &Mesh) -> Contents {
        Contents {
            positions: m.positions().to_vec(),
            triangles: m.triangles().to_vec(),
            c: m.channel("c").unwrap().to_vec(),
            uvs: m.uvs().map(<[f32]>::to_vec),
        }
    }

    #[test]
    fn merging_two_patches_does_both_at_once() {
        let (mut m, mut first, mut second) = two_edits();
        let bytes = first.byte_size() + second.byte_size();
        let (base, revision) = (first.base_revision(), second.revision());
        let after = contents(&m);
        assert!(m.free_vertex_slots().is_empty() && m.free_triangle_slots().is_empty());
        assert_eq!(first.merge(&mut second, &mut m), Ok(true));
        assert!(second.is_empty() && second.changes().is_empty());
        assert_eq!(second.byte_size(), 0);
        assert!(first.byte_size() < bytes);
        assert_eq!((first.base_revision(), first.revision()), (base, revision));
        // Made and removed again: of use to nobody.
        assert_eq!(m.free_vertex_slots(), &[4]);
        assert_eq!(m.free_triangle_slots(), &[2]);
        let c = first.changes();
        assert_eq!(
            (&c.vertices_added[..], &c.vertices_removed[..]),
            (&[5][..], &[][..])
        );
        assert_eq!(
            (&c.triangles_added[..], &c.triangles_removed[..]),
            (&[3][..], &[0][..])
        );
        assert_eq!(c.vertices_moved, vec![0, 1, 2]);
        assert_eq!(c.channels_toggled, vec!["uv".to_string()]);

        first.revert(&mut m).unwrap();
        assert_eq!((m.vertex_count(), m.triangle_count()), (4, 2));
        assert_eq!(m.position(2), Some([1., 1., 0.]));
        assert_eq!(m.position(1), Some([1., 0., 0.]));
        assert_eq!(&m.channel("c").unwrap()[..4], &[0.; 4]);
        assert_eq!(&m.uvs().unwrap()[..8], &[0., 0., 1., 0., 1., 1., 0., 1.]);
        first.apply(&mut m).unwrap();
        assert_eq!(contents(&m), after);
        first.release(&mut m, PatchSide::Undoable);
        assert_eq!(m.free_triangle_slots(), &[2, 0]);
        assert_eq!(m.channels.len(), 1, "the dropped channel is gone for good");
    }

    #[test]
    fn a_merged_patch_brings_back_the_channel_that_was_there_first() {
        let mut m = quad();
        m.add_uvs(&[1.; 8]).unwrap();
        let drop = |m: &mut Mesh| {
            let mut tx = m.begin_edit();
            tx.drop_channel("uv").unwrap();
            tx.commit().unwrap()
        };
        let mut first = drop(&mut m);
        m.add_uvs(&[2.; 8]).unwrap();
        let mut second = drop(&mut m);
        assert_eq!(first.merge(&mut second, &mut m), Ok(true));
        first.revert(&mut m).unwrap();
        assert_eq!(m.uvs(), Some(&[1.; 8][..]));
        assert_eq!(m.channels.len(), 1);
        first.apply(&mut m).unwrap();
        assert_eq!(m.uvs(), None);
    }

    #[test]
    fn only_patches_in_a_row_on_one_mesh_merge() {
        let (mut m, mut first, mut second) = two_edits();
        let mismatch = Err(StoreError::PatchMismatch);
        assert_eq!(second.merge(&mut first, &mut m), mismatch);
        assert_eq!(first.merge(&mut second, &mut quad()), mismatch);
        let (_, _, mut other) = two_edits();
        assert_eq!(first.merge(&mut other, &mut m), mismatch);
        m.compact().unwrap();
        let stale = Err(StoreError::StalePatch);
        assert_eq!(first.merge(&mut second, &mut m), stale);
    }

    /// An edit in between that was undone leaves its slots behind. One patch
    /// for both others would hold a value for each of them.
    #[test]
    fn patches_with_much_in_between_that_was_undone_stay_apart() {
        for (undone, one) in [(0, true), (2, true), (1000, false)] {
            let mut m = quad();
            m.add_channel(ChannelDesc::source("c", 1)).unwrap();
            let lift = |m: &mut Mesh, z: f32| {
                let mut tx = m.begin_edit();
                tx.set_positions(&[0, 1, 2], &[[0., 0., z], [1., 0., z], [1., 1., z]])
                    .unwrap();
                tx.write_channel("c", &[3], &[z]).unwrap();
                tx.commit().unwrap()
            };
            let mut first = lift(&mut m, 1.);
            let mut tx = m.begin_edit();
            tx.add_vertices(&vec![[5.; 3]; undone]).unwrap();
            let between = tx.commit().unwrap();
            between.revert(&mut m).unwrap();
            between.release(&mut m, PatchSide::Redoable);
            let mut second = lift(&mut m, 2.);
            let bytes = first.byte_size() + second.byte_size();
            let after = contents(&m);

            assert_eq!(first.merge(&mut second, &mut m), Ok(one), "{undone}");
            assert_eq!(second.is_empty(), one, "{undone}");
            assert!(first.byte_size() + second.byte_size() <= 2 * bytes);
            second.revert(&mut m).unwrap();
            assert_eq!(m.position(0).unwrap()[2], if one { 2. } else { 1. });
            first.revert(&mut m).unwrap();
            assert_eq!(m.position(0), Some([0.; 3]));
            first.apply(&mut m).unwrap();
            second.apply(&mut m).unwrap();
            assert_eq!(contents(&m), after);
        }
    }

    #[test]
    fn a_merge_that_runs_out_of_memory_leaves_both_patches() {
        for k in 0.. {
            let (mut m, mut first, mut second) = two_edits();
            let bytes = (first.byte_size(), second.byte_size());
            let after = contents(&m);
            fail_allocations_after(Some(k));
            let result = first.merge(&mut second, &mut m);
            fail_allocations_after(None);
            if result.is_ok() {
                assert!(k > 0);
                break;
            }
            assert_eq!(result, Err(StoreError::OutOfMemory));
            assert_eq!((first.byte_size(), second.byte_size()), bytes);
            assert!(m.free_vertex_slots().is_empty() && m.free_triangle_slots().is_empty());
            second.revert(&mut m).unwrap();
            first.revert(&mut m).unwrap();
            assert_eq!((m.vertex_count(), m.triangle_count()), (4, 2));
            first.apply(&mut m).unwrap();
            second.apply(&mut m).unwrap();
            assert_eq!(contents(&m), after);
        }
    }

    /// Lengths of every column that must stay aligned with the slot counts.
    fn lengths(m: &Mesh) -> Vec<usize> {
        let mut l = vec![
            m.positions.len(),
            m.vertex_refs.len(),
            m.vertex_live.len(),
            m.triangles.len(),
            m.triangle_live.len(),
        ];
        l.extend(m.channels.iter().map(|c| c.data.len()));
        l
    }

    #[test]
    fn apply_that_runs_out_of_memory_leaves_every_column_unchanged() {
        let mut m = quad();
        m.add_channel(ChannelDesc::source("c", 2)).unwrap();
        m.add_channel(ChannelDesc::derived("d", 1)).unwrap();
        let mut tx = m.begin_edit();
        // 4 + 70 vertices: the liveness bitset grows past one word.
        let vs = tx.add_vertices(&[[2.; 3]; 70]).unwrap();
        tx.add_triangles(&[[0, vs[0], vs[1]]]).unwrap();
        tx.write_channel("c", &[0], &[5., 6.]).unwrap();
        let patch = tx.commit().unwrap();
        patch.revert(&mut m).unwrap();
        // Recreate the exact pre-commit layout (revert keeps appended slots allocated).
        m.positions.truncate(4);
        m.vertex_refs.truncate(4);
        m.vertex_live.truncate(1);
        m.triangles.truncate(2);
        m.triangle_live.truncate(1);
        for c in &mut m.channels {
            let w = c.desc.width;
            c.data.truncate(4 * w);
        }
        let before = lengths(&m);
        let revision = m.revision();
        for k in 0.. {
            fail_allocations_after(Some(k));
            let result = patch.apply(&mut m);
            fail_allocations_after(None);
            match result {
                Err(e) => {
                    assert_eq!(e, StoreError::OutOfMemory);
                    assert_eq!(lengths(&m), before, "failed after {k} allocations");
                    assert_eq!(m.revision(), revision);
                    assert_eq!((m.vertex_count(), m.triangle_count()), (4, 2));
                }
                Ok(_) => {
                    assert!(k > 0, "apply needs to allocate");
                    assert_eq!((m.vertex_count(), m.triangle_count()), (74, 3));
                    assert_eq!(lengths(&m), vec![74, 74, 2, 3, 1, 148, 74]);
                    assert_eq!(&m.channel("c").unwrap()[..2], &[5., 6.]);
                    assert_eq!(m.triangle(2), Some([0, vs[0], vs[1]]));
                    break;
                }
            }
        }
    }
}
