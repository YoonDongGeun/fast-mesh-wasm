// Edits of a list whose items have ids (the polylines, the mesh groups) as the
// undo history needs them: what an edit changed, and nothing else that was
// changed in the list since, such as a colour that is no undo step.

interface Listed {
  readonly id: number;
}

/** `item` with the fields that differ between `from` and `to` as `to` has them. */
function withChanges<T extends object>(item: T, from: T, to: T): T {
  const keys = new Set([...Object.keys(from), ...Object.keys(to)]) as Set<keyof T>;
  const changed = [...keys].filter((key) => from[key] !== to[key]);
  return changed.length === 0 ? item : { ...item, ...Object.fromEntries(changed.map((key) => [key, to[key]])) };
}

/** `list` with what differs between `from` and `to` as `to` has it: items that went, came or changed. */
export function applyEdit<T extends Listed>(list: readonly T[], from: readonly T[], to: readonly T[]): T[] {
  const before = new Map(from.map((item) => [item.id, item]));
  const after = new Map(to.map((item) => [item.id, item]));
  const kept = list.flatMap((item): T[] => {
    const [a, b] = [before.get(item.id), after.get(item.id)];
    if (a === undefined) {
      return [item];
    }
    return b === undefined ? [] : [withChanges(item, a, b)];
  });
  // Each that came goes after the one it follows in `to`, or first.
  const listed = new Set(kept.map((item) => item.id));
  const came = new Map<number | null, T[]>([[null, []]]);
  let follows: number | null = null;
  for (const item of to) {
    if (listed.has(item.id)) {
      follows = item.id;
    } else if (!before.has(item.id)) {
      came.set(follows, [...(came.get(follows) ?? []), item]);
    }
  }
  return [...(came.get(null) ?? []), ...kept.flatMap((item) => [item, ...(came.get(item.id) ?? [])])];
}
