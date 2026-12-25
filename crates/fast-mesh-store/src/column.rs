//! A growable column of values with an optional write journal.
//!
//! While a journal is active, the first write to each pre-existing index records the
//! old value. `prepare_finish()` and `seal()` turn the journal into a [`ColumnPatch`] that
//! can re-apply or revert the changes; `rollback()` restores the column to its state
//! at `begin()`.

use crate::{Result, StoreError};

pub(crate) struct Column<T> {
    data: Vec<T>,
    /// Bitset of indices already journaled in the current transaction. Kept between
    /// transactions and cleared bit by bit, so beginning a transaction costs nothing.
    touched: Vec<u64>,
    journal: Option<Journal<T>>,
}

struct Journal<T> {
    start_len: usize,
    ids: Vec<u32>,
    old: Vec<T>,
}

/// The recorded effect of one transaction on one column.
#[derive(Debug, Clone)]
pub(crate) enum ColumnPatch<T> {
    /// Per-index old and new values, plus values appended past the old length.
    Sparse {
        ids: Vec<u32>,
        old: Vec<T>,
        new: Vec<T>,
        old_len: usize,
        appended: Vec<T>,
    },
    /// Full copies, used when they are smaller than the sparse form.
    Snapshot { old: Vec<T>, new: Vec<T> },
}

/// The vectors of a [`ColumnPatch`] built by [`Column::prepare_finish`] while the
/// journal is still intact. [`Column::seal`] turns them into the patch infallibly.
pub(crate) enum Prepared<T> {
    Sparse { new: Vec<T>, appended: Vec<T> },
    Snapshot { old: Vec<T>, new: Vec<T> },
}

#[cfg(test)]
thread_local! {
    /// Test-only fault injection: number of fallible reservations that still succeed.
    static ALLOCATIONS_LEFT: std::cell::Cell<Option<usize>> = const { std::cell::Cell::new(None) };
}

/// Makes the `n`-th next fallible reservation on this thread (0-based) and every one
/// after it fail with `OutOfMemory`. `None` turns failures off. While armed,
/// parallel work runs on this thread so the hook sees every reservation.
#[cfg(test)]
pub(crate) fn fail_allocations_after(n: Option<usize>) {
    // Only on arming or disarming: the count must see one `true` per arm.
    let was = ALLOCATIONS_LEFT.with(|c| c.replace(n)).is_some();
    if was != n.is_some() {
        crate::par::set_force_sequential(n.is_some());
    }
}

/// Every fallible reservation passes through here, so tests can make it fail.
fn allocation_allowed() -> Result<()> {
    #[cfg(test)]
    {
        if let Some(n) = ALLOCATIONS_LEFT.with(|c| c.get()) {
            if n == 0 {
                return Err(StoreError::OutOfMemory);
            }
            ALLOCATIONS_LEFT.with(|c| c.set(Some(n - 1)));
        }
    }
    Ok(())
}

/// `Vec::try_reserve` reporting `OutOfMemory`.
pub(crate) fn try_reserve<T>(v: &mut Vec<T>, additional: usize) -> Result<()> {
    allocation_allowed()?;
    v.try_reserve(additional)
        .map_err(|_| StoreError::OutOfMemory)
}

/// `Vec::try_reserve_exact` reporting `OutOfMemory`.
pub(crate) fn try_reserve_exact<T>(v: &mut Vec<T>, additional: usize) -> Result<()> {
    allocation_allowed()?;
    v.try_reserve_exact(additional)
        .map_err(|_| StoreError::OutOfMemory)
}

/// `HashMap::try_reserve` reporting `OutOfMemory`.
pub(crate) fn try_reserve_map<K: Eq + std::hash::Hash, V>(
    m: &mut std::collections::HashMap<K, V>,
    additional: usize,
) -> Result<()> {
    allocation_allowed()?;
    m.try_reserve(additional)
        .map_err(|_| StoreError::OutOfMemory)
}

pub(crate) fn try_vec<T: Clone>(len: usize, value: T) -> Result<Vec<T>> {
    let mut v = Vec::new();
    try_reserve_exact(&mut v, len)?;
    v.resize(len, value);
    Ok(v)
}

/// A copy of `values` allocated fallibly.
pub(crate) fn try_copy<T: Copy>(values: &[T]) -> Result<Vec<T>> {
    let mut v = Vec::new();
    try_reserve_exact(&mut v, values.len())?;
    v.extend_from_slice(values);
    Ok(v)
}

impl<T: Copy + Default> Column<T> {
    pub(crate) fn from_vec(data: Vec<T>) -> Self {
        Self {
            data,
            touched: Vec::new(),
            journal: None,
        }
    }

    pub(crate) fn len(&self) -> usize {
        self.data.len()
    }

    pub(crate) fn as_slice(&self) -> &[T] {
        &self.data
    }

    /// Mutable access that bypasses the journal. Only for data that is not undoable.
    pub(crate) fn as_mut_slice(&mut self) -> &mut [T] {
        debug_assert!(
            self.journal.is_none(),
            "unjournaled write during a transaction"
        );
        &mut self.data
    }

    pub(crate) fn get(&self, i: usize) -> T {
        self.data[i]
    }

    pub(crate) fn begin(&mut self) {
        debug_assert!(self.journal.is_none(), "begin() called twice");
        let words = self.data.len().div_ceil(64);
        if self.touched.len() < words {
            self.touched.resize(words, 0);
        }
        self.journal = Some(Journal {
            start_len: self.data.len(),
            ids: Vec::new(),
            old: Vec::new(),
        });
    }

    pub(crate) fn set(&mut self, i: usize, value: T) {
        if let Some(j) = &mut self.journal
            && i < j.start_len
        {
            let (word, bit) = (i / 64, 1u64 << (i % 64));
            if self.touched[word] & bit == 0 {
                self.touched[word] |= bit;
                j.ids.push(i as u32);
                j.old.push(self.data[i]);
            }
        }
        self.data[i] = value;
    }

    /// Appends a value and returns its index. Appended values are not journaled:
    /// rollback truncates them and patches store them as `appended`.
    pub(crate) fn push(&mut self, value: T) -> Result<usize> {
        try_reserve(&mut self.data, 1)?;
        self.data.push(value);
        Ok(self.data.len() - 1)
    }

    /// Grows the column to `len` with `value`. Never shrinks.
    pub(crate) fn grow_to(&mut self, len: usize, value: T) -> Result<()> {
        self.try_reserve_to(len)?;
        self.resize_reserved(len, value);
        Ok(())
    }

    /// Reserves capacity for `len` values without changing the length.
    pub(crate) fn try_reserve_to(&mut self, len: usize) -> Result<()> {
        let extra = len.saturating_sub(self.data.len());
        try_reserve(&mut self.data, extra)
    }

    /// Grows the column to `len` with `value` within capacity reserved by
    /// [`Column::try_reserve_to`], so it does not allocate. Never shrinks.
    pub(crate) fn resize_reserved(&mut self, len: usize, value: T) {
        if self.data.len() < len {
            debug_assert!(self.data.capacity() >= len, "capacity was not reserved");
            self.data.resize(len, value);
        }
    }

    /// Indices journaled so far in the current transaction, in first-write order and
    /// free of duplicates. Only indices that existed at `begin()` are journaled.
    pub(crate) fn journal_ids(&self) -> &[u32] {
        self.journal.as_ref().map_or(&[], |j| &j.ids)
    }

    /// `(index, value at begin())` for every journaled index, in first-write order.
    pub(crate) fn journal_entries(&self) -> impl Iterator<Item = (u32, T)> + '_ {
        self.journal
            .as_ref()
            .into_iter()
            .flat_map(|j| j.ids.iter().copied().zip(j.old.iter().copied()))
    }

    /// Builds every vector of the patch without touching the journal, so a failure
    /// leaves the transaction intact for rollback.
    pub(crate) fn prepare_finish(&self) -> Result<Prepared<T>> {
        let j = self.journal.as_ref().expect("finish() without begin()");
        let appended_len = self.data.len() - j.start_len;
        let size = std::mem::size_of::<T>();
        let sparse_bytes = j.ids.len() * (4 + 2 * size) + appended_len * size;
        let snapshot_bytes = (j.start_len + self.data.len()) * size;
        if !j.ids.is_empty() && snapshot_bytes < sparse_bytes {
            let mut old = try_copy(&self.data[..j.start_len])?;
            for (k, &i) in j.ids.iter().enumerate() {
                old[i as usize] = j.old[k];
            }
            let new = try_copy(&self.data)?;
            Ok(Prepared::Snapshot { old, new })
        } else {
            let appended = try_copy(&self.data[j.start_len..])?;
            let mut new = Vec::new();
            try_reserve_exact(&mut new, j.ids.len())?;
            new.extend(j.ids.iter().map(|&i| self.data[i as usize]));
            Ok(Prepared::Sparse { new, appended })
        }
    }

    /// Ends the journal and turns prepared vectors into the patch. Cannot fail.
    pub(crate) fn seal(&mut self, prepared: Prepared<T>) -> ColumnPatch<T> {
        let j = self.journal.take().expect("finish() without begin()");
        self.clear_touched(&j.ids);
        match prepared {
            Prepared::Snapshot { old, new } => ColumnPatch::Snapshot { old, new },
            Prepared::Sparse { new, appended } => ColumnPatch::Sparse {
                ids: j.ids,
                old: j.old,
                new,
                old_len: j.start_len,
                appended,
            },
        }
    }

    /// Ends the journal, keeping the changes but recording no patch (for data that
    /// is not undoable, such as derived channels).
    pub(crate) fn end_journal(&mut self) {
        let j = self.journal.take().expect("end_journal() without begin()");
        self.clear_touched(&j.ids);
    }

    /// [`Column::prepare_finish`] then [`Column::seal`]. On failure the journal is
    /// still active.
    #[cfg(test)]
    pub(crate) fn finish(&mut self) -> Result<ColumnPatch<T>> {
        let prepared = self.prepare_finish()?;
        Ok(self.seal(prepared))
    }

    pub(crate) fn capacity(&self) -> usize {
        self.data.capacity()
    }

    /// Test helper: shrinks the column, e.g. to recreate a pre-commit layout.
    #[cfg(test)]
    pub(crate) fn truncate(&mut self, len: usize) {
        self.data.truncate(len);
    }

    pub(crate) fn rollback(&mut self) {
        let j = self.journal.take().expect("rollback() without begin()");
        self.clear_touched(&j.ids);
        for (k, &i) in j.ids.iter().enumerate() {
            self.data[i as usize] = j.old[k];
        }
        self.data.truncate(j.start_len);
    }

    fn clear_touched(&mut self, ids: &[u32]) {
        for &i in ids {
            self.touched[i as usize / 64] &= !(1u64 << (i % 64));
        }
    }
}

/// The entries of a sparse patch in ascending order of index: brushes write
/// theirs in that order, other operations need not.
struct ByIndex<'a> {
    ids: &'a [u32],
    /// `index << 32 | place` per entry, unless `ids` ascends already.
    sorted: Option<Vec<u64>>,
}

impl<'a> ByIndex<'a> {
    fn new(ids: &'a [u32]) -> Result<Self> {
        let sorted = if ids.is_sorted() {
            None
        } else {
            let mut keys = Vec::new();
            try_reserve_exact(&mut keys, ids.len())?;
            keys.extend((0u64..).zip(ids).map(|(k, &i)| u64::from(i) << 32 | k));
            keys.sort_unstable();
            Some(keys)
        };
        Ok(Self { ids, sorted })
    }

    /// The `n`th entry: its index, and its place in the patch.
    fn get(&self, n: usize) -> Option<(u32, usize)> {
        match &self.sorted {
            None => self.ids.get(n).map(|&i| (i, n)),
            Some(keys) => keys.get(n).map(|&k| ((k >> 32) as u32, k as u32 as usize)),
        }
    }
}

/// Calls `f` for every index of `a` or `b`, ascending, with its place in each.
fn each_index(a: &ByIndex, b: &ByIndex, mut f: impl FnMut(u32, Option<usize>, Option<usize>)) {
    let (mut i, mut j) = (0, 0);
    loop {
        let (x, y) = (a.get(i), b.get(j));
        let index = match (x, y) {
            (None, None) => return,
            (Some((p, _)), Some((q, _))) => p.min(q),
            (Some((p, _)), None) | (None, Some((p, _))) => p,
        };
        let (x, y) = (
            x.filter(|e| e.0 == index).map(|e| e.1),
            y.filter(|e| e.0 == index).map(|e| e.1),
        );
        i += usize::from(x.is_some());
        j += usize::from(y.is_some());
        f(index, x, y);
    }
}

impl<T> Default for ColumnPatch<T> {
    /// A patch that changes nothing.
    fn default() -> Self {
        Self::Sparse {
            ids: Vec::new(),
            old: Vec::new(),
            new: Vec::new(),
            old_len: 0,
            appended: Vec::new(),
        }
    }
}

impl<T: Copy + Default> ColumnPatch<T> {
    /// The bytes that a merge with `later` adds to what the two hold: a value
    /// for each slot that a transaction in between appended, which was undone.
    pub(crate) fn gap_bytes(&self, later: &Self) -> usize {
        match later {
            Self::Sparse { old_len, .. } if !self.is_empty() && !later.is_empty() => {
                old_len.saturating_sub(self.required_len()) * std::mem::size_of::<T>()
            }
            _ => 0,
        }
    }

    /// What of [`ColumnPatch::merge`] can fail, `later` being the patch of the
    /// next transaction on the column: the two merged, where that takes
    /// vectors of its own, or else the room this patch needs. No value is
    /// changed.
    pub(crate) fn prepare_merge(&mut self, later: &Self) -> Result<Option<Self>> {
        if self.is_empty() || later.is_empty() {
            return Ok(None);
        }
        match (self, later) {
            (
                Self::Sparse {
                    ids,
                    old,
                    new,
                    old_len,
                    appended,
                },
                Self::Sparse {
                    ids: later_ids,
                    old: later_old,
                    new: later_new,
                    old_len: later_len,
                    appended: later_appended,
                },
            ) => {
                let (a, b) = (ByIndex::new(ids)?, ByIndex::new(later_ids)?);
                // Past `old_len` there was nothing before this patch.
                let first = *old_len;
                let existed = |i: u32| (i as usize) < first;
                let mut count = 0;
                each_index(&a, &b, |i, _, _| count += usize::from(existed(i)));
                let mut merged_ids = Vec::new();
                let mut merged_old = Vec::new();
                let mut merged_new = Vec::new();
                let mut tail = Vec::new();
                try_reserve_exact(&mut merged_ids, count)?;
                try_reserve_exact(&mut merged_old, count)?;
                try_reserve_exact(&mut merged_new, count)?;
                try_reserve_exact(&mut tail, later.required_len() - first)?;
                tail.extend_from_slice(appended);
                // Slots of a transaction in between that was undone.
                tail.resize(later_len - first, T::default());
                tail.extend_from_slice(later_appended);
                each_index(&a, &b, |i, in_a, in_b| {
                    if existed(i) {
                        merged_ids.push(i);
                        merged_old.extend(in_a.map(|k| old[k]).or(in_b.map(|k| later_old[k])));
                        merged_new.extend(in_b.map(|k| later_new[k]).or(in_a.map(|k| new[k])));
                    } else if let Some(k) = in_b {
                        tail[i as usize - first] = later_new[k];
                    }
                });
                Ok(Some(Self::Sparse {
                    ids: merged_ids,
                    old: merged_old,
                    new: merged_new,
                    old_len: first,
                    appended: tail,
                }))
            }
            (Self::Snapshot { new, .. }, Self::Sparse { .. }) => {
                let more = later.required_len() - new.len();
                try_reserve_exact(new, more)?;
                Ok(None)
            }
            (_, Self::Snapshot { .. }) => Ok(None),
        }
    }

    /// Takes in `later`, the patch of the next transaction on the column, so
    /// that this patch does both at once: per index the old value from before
    /// the first, and the new one from after the second. `prepared` is what
    /// [`ColumnPatch::prepare_merge`] returned for the two. Cannot fail.
    pub(crate) fn merge(&mut self, later: Self, prepared: Option<Self>) {
        if let Some(merged) = prepared {
            *self = merged;
            return;
        }
        if later.is_empty() {
            return;
        }
        if self.is_empty() {
            *self = later;
            return;
        }
        match (&mut *self, later) {
            (
                Self::Snapshot { new, .. },
                Self::Sparse {
                    ids,
                    new: values,
                    old_len,
                    appended,
                    ..
                },
            ) => {
                // Slots of a transaction in between that was undone.
                new.resize(old_len, T::default());
                for (&i, &value) in ids.iter().zip(&values) {
                    new[i as usize] = value;
                }
                new.extend_from_slice(&appended);
            }
            (Self::Snapshot { new, .. }, Self::Snapshot { new: last, .. }) => *new = last,
            (
                Self::Sparse {
                    ids, old, old_len, ..
                },
                Self::Snapshot {
                    old: mut before,
                    new,
                },
            ) => {
                before.truncate(*old_len);
                for (&i, &value) in ids.iter().zip(&*old) {
                    before[i as usize] = value;
                }
                *self = Self::Snapshot { old: before, new };
            }
            (Self::Sparse { .. }, Self::Sparse { .. }) => {
                unreachable!("prepare_merge() merges two sparse patches")
            }
        }
    }

    /// Length the column must have before [`ColumnPatch::apply`].
    pub(crate) fn required_len(&self) -> usize {
        match self {
            Self::Sparse {
                old_len, appended, ..
            } => old_len + appended.len(),
            Self::Snapshot { new, .. } => new.len(),
        }
    }

    /// Re-applies the changes. The column must already be `required_len()` long: grow
    /// it first, which is the only step that can fail.
    pub(crate) fn apply(&self, column: &mut Column<T>) {
        debug_assert!(column.len() >= self.required_len());
        match self {
            Self::Sparse {
                ids,
                new,
                old_len,
                appended,
                ..
            } => {
                for (k, &i) in ids.iter().enumerate() {
                    column.data[i as usize] = new[k];
                }
                column.data[*old_len..old_len + appended.len()].copy_from_slice(appended);
            }
            Self::Snapshot { new, .. } => {
                column.data[..new.len()].copy_from_slice(new);
            }
        }
    }

    /// Restores the old values. The column keeps its length: slots appended by the
    /// transaction stay allocated so their ids are never handed out twice, and are
    /// reset to `T::default()` (dead liveness bits, `[0, 0, 0]` triangles).
    pub(crate) fn revert(&self, column: &mut Column<T>) {
        let (old_len, new_len) = match self {
            Self::Sparse {
                ids,
                old,
                old_len,
                appended,
                ..
            } => {
                for (k, &i) in ids.iter().enumerate() {
                    column.data[i as usize] = old[k];
                }
                (*old_len, old_len + appended.len())
            }
            Self::Snapshot { old, new } => {
                column.data[..old.len()].copy_from_slice(old);
                (old.len(), new.len())
            }
        };
        column.data[old_len..new_len].fill(T::default());
    }

    pub(crate) fn is_empty(&self) -> bool {
        match self {
            Self::Sparse { ids, appended, .. } => ids.is_empty() && appended.is_empty(),
            Self::Snapshot { .. } => false,
        }
    }

    pub(crate) fn byte_size(&self) -> usize {
        let size = std::mem::size_of::<T>();
        match self {
            Self::Sparse {
                ids,
                old,
                new,
                appended,
                ..
            } => ids.len() * 4 + (old.len() + new.len() + appended.len()) * size,
            Self::Snapshot { old, new } => (old.len() + new.len()) * size,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn column(values: &[u32]) -> Column<u32> {
        Column::from_vec(values.to_vec())
    }

    #[test]
    fn journals_only_the_first_write_per_index() {
        let mut c = column(&[1, 2, 3]);
        c.begin();
        c.set(1, 20);
        c.set(1, 200);
        match c.finish().unwrap() {
            ColumnPatch::Sparse { ids, old, new, .. } => {
                assert_eq!(ids, vec![1]);
                assert_eq!(old, vec![2]);
                assert_eq!(new, vec![200]);
            }
            ColumnPatch::Snapshot { .. } => panic!("expected sparse patch"),
        }
    }

    #[test]
    fn revert_and_apply_round_trip() {
        let mut c = column(&[1, 2, 3]);
        c.begin();
        c.set(0, 10);
        c.push(4).unwrap();
        let patch = c.finish().unwrap();
        assert_eq!(c.as_slice(), &[10, 2, 3, 4]);
        patch.revert(&mut c);
        assert_eq!(&c.as_slice()[..3], &[1, 2, 3], "old values restored");
        assert_eq!(c.len(), 4, "appended slot stays allocated");
        assert_eq!(c.get(3), 0, "appended slot is reset to the default");
        patch.apply(&mut c);
        assert_eq!(c.as_slice(), &[10, 2, 3, 4]);
    }

    #[test]
    fn apply_after_growth_writes_appended_values() {
        let mut c = column(&[1, 2, 3]);
        c.begin();
        c.set(0, 10);
        c.push(4).unwrap();
        let patch = c.finish().unwrap();
        let mut fresh = column(&[1, 2, 3]);
        fresh.grow_to(patch.required_len(), 0).unwrap();
        patch.apply(&mut fresh);
        assert_eq!(fresh.as_slice(), &[10, 2, 3, 4]);
    }

    #[test]
    fn rollback_restores_values_and_length() {
        let mut c = column(&[1, 2, 3]);
        c.begin();
        c.set(2, 30);
        c.push(4).unwrap();
        c.rollback();
        assert_eq!(c.as_slice(), &[1, 2, 3]);
        // The touched bits were cleared: a new transaction journals index 2 again.
        c.begin();
        c.set(2, 31);
        match c.finish().unwrap() {
            ColumnPatch::Sparse { ids, old, .. } => {
                assert_eq!(ids, vec![2]);
                assert_eq!(old, vec![3]);
            }
            ColumnPatch::Snapshot { .. } => panic!("expected sparse patch"),
        }
    }

    #[test]
    fn rewriting_most_values_switches_to_a_snapshot() {
        let mut c = column(&[0; 100]);
        c.begin();
        for i in 0..100 {
            c.set(i, 1);
        }
        let patch = c.finish().unwrap();
        assert!(matches!(patch, ColumnPatch::Snapshot { .. }));
        patch.revert(&mut c);
        assert_eq!(c.as_slice(), &[0; 100]);
        patch.apply(&mut c);
        assert_eq!(c.as_slice(), &[1; 100]);
    }

    #[test]
    fn a_failed_finish_keeps_the_journal_for_rollback() {
        for snapshot in [false, true] {
            let mut c = column(&[1, 2, 3, 4]);
            c.begin();
            if snapshot {
                for i in 0..4 {
                    c.set(i, 9);
                }
            } else {
                c.set(1, 9);
            }
            c.push(5).unwrap();
            fail_allocations_after(Some(0));
            assert_eq!(c.finish().err(), Some(StoreError::OutOfMemory));
            fail_allocations_after(None);
            c.rollback();
            assert_eq!(c.as_slice(), &[1, 2, 3, 4]);
        }
    }

    /// The patches of two transactions on one column, `between` of them: the
    /// first of `n` values writes `a` (and appends `more`), the second `b`.
    fn two(
        n: usize,
        (a, more): (&[usize], usize),
        undone: usize,
        (b, last): (&[usize], usize),
    ) -> (Column<u32>, ColumnPatch<u32>, ColumnPatch<u32>) {
        let mut c = Column::from_vec((1..=n as u32).collect());
        let write = |c: &mut Column<u32>, ids: &[usize], add: usize, base: u32| {
            c.begin();
            for &i in ids {
                c.set(i, base + i as u32);
            }
            for k in 0..add {
                c.push(base + 50 + k as u32).unwrap();
            }
            c.finish().unwrap()
        };
        let first = write(&mut c, a, more, 100);
        // One that was undone in between leaves its slots behind.
        write(&mut c, &[0], undone, 900).revert(&mut c);
        let second = write(&mut c, b, last, 200);
        (c, first, second)
    }

    #[test]
    fn merging_does_both_at_once() {
        let all: Vec<usize> = (0..6).collect();
        let few = [4, 1];
        let grown = [7, 2, 4, 6];
        // Sparse or a snapshot, first or second; with values appended by the
        // first, by one undone in between and by the second.
        for (a, more) in [(&few[..], 0), (&few, 2), (&all, 0), (&all, 2), (&[], 0)] {
            for undone in [0, 3] {
                let reach = |b: &[usize]| b.iter().all(|&i| i < 6 + more + undone);
                let every: Vec<usize> = (0..6 + more + undone).collect();
                for b in [&[2, 0, 4][..], &grown, &every, &[]] {
                    if !reach(b) {
                        continue;
                    }
                    for last in [0, 1] {
                        let what = format!("{a:?} {more} {undone} {b:?} {last}");
                        let (mut c, first, second) = two(6, (a, more), undone, (b, last));
                        let after = c.as_slice().to_vec();
                        let mut merged = first.clone();
                        let prepared = merged.prepare_merge(&second).unwrap();
                        merged.merge(second.clone(), prepared);
                        assert!(
                            merged.byte_size()
                                <= first.byte_size() + second.byte_size() + 2 * 4 * undone,
                            "{what}"
                        );
                        second.revert(&mut c);
                        first.revert(&mut c);
                        let before = c.as_slice().to_vec();
                        merged.apply(&mut c);
                        assert_eq!(c.as_slice(), after, "{what}");
                        merged.revert(&mut c);
                        assert_eq!(c.as_slice(), before, "{what}");
                    }
                }
            }
        }
    }

    #[test]
    fn preparing_a_merge_that_runs_out_of_memory_changes_no_value() {
        for (a, b) in [(&[4, 1][..], &[2, 1][..]), (&[0, 1, 2, 3, 4, 5], &[2])] {
            let (mut c, mut first, second) = two(6, (a, 1), 0, (b, 1));
            for k in 0.. {
                fail_allocations_after(Some(k));
                let prepared = first.prepare_merge(&second);
                fail_allocations_after(None);
                match prepared {
                    Err(e) => assert_eq!(e, StoreError::OutOfMemory),
                    Ok(_) => {
                        assert!(k > 0);
                        break;
                    }
                }
                second.revert(&mut c);
                first.revert(&mut c);
                assert_eq!(&c.as_slice()[..6], &[1, 2, 3, 4, 5, 6]);
                first.apply(&mut c);
                second.apply(&mut c);
            }
        }
    }

    #[test]
    fn untouched_column_produces_an_empty_patch() {
        let mut c = column(&[1, 2]);
        c.begin();
        let patch = c.finish().unwrap();
        assert!(patch.is_empty());
        assert_eq!(patch.byte_size(), 0);
    }
}
