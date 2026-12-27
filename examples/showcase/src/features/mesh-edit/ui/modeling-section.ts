// What the Modeling panel hands to each of its sections.
import type { Item } from "../../../editor-core/document/types";
import type { LengthUnit } from "../../../shared/ux/units";

export interface ModelingSectionProps {
  /** The mesh the panel is about: the selected one, or else the first. */
  readonly activeItem: Item | null;
  readonly units: LengthUnit;
  /** A command runs, or there is no mesh. */
  readonly disabled: boolean;
  /** All sections are shown, and each has its heading. */
  readonly showHeading: boolean;
}
