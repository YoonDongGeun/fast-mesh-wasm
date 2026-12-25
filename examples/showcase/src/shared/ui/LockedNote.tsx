// Why buttons of a panel are off: the mesh that they would change is locked. It
// can be unlocked right there. Shows nothing for a mesh that is not.
import { Icon } from "./Icons";

export function LockedNote<T extends { readonly name: string; readonly locked: boolean }>(props: {
  item: T | null | undefined;
  /** `null` while it cannot be done. */
  onUnlock: ((item: T) => void) | null;
}) {
  const { item, onUnlock } = props;
  return item?.locked ? (
    <div className="locked-note" role="note" data-locked-note={item.name}>
      <Icon name="lock" size={13} />
      <span>"{item.name}" is locked, so it stays as it is.</span>
      <button type="button" className="small" disabled={onUnlock === null} onClick={() => onUnlock?.(item)}>
        Unlock
      </button>
    </div>
  ) : null;
}
