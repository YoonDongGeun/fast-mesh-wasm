// Pure volume-matching rule shared between CT UI/overlays and viewport display resolution.

/**
 * The volume the scene shows, if any: the selected mesh's, while the
 * linked MPR state points at the same series. The overlay, the slice
 * quads and the volume box all read this.
 */
export function matchVolume<
  TItem extends { mesh: unknown; volumeId: string | null },
  TMpr extends { volumeId: string },
>(
  items: readonly TItem[],
  selection: TItem["mesh"] | null,
  mpr: TMpr | null,
): { item: TItem; mpr: TMpr; volumeId: string } | null {
  if (selection === null || mpr === null) {
    return null;
  }
  const item = items.find((i) => i.mesh === selection) ?? null;
  if (item === null || item.volumeId === null || mpr.volumeId !== item.volumeId) {
    return null;
  }
  return { item, mpr, volumeId: item.volumeId };
}
