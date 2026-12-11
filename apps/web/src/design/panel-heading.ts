// SPDX-License-Identifier: AGPL-3.0-or-later

import { createContext, useContext } from 'react';

/**
 * #3650, owner ruling 2026-12-10: on a screen of sections (Instance), a
 * section is headed by its panel's own `h2`, not by its list label repeated
 * above that heading.
 *
 * Every panel that can head a section opens with an `h2` whose props come
 * from {@link usePanelHeading}. Outside a section they are the panel's own
 * id and nothing else. Inside the section that is chosen, the FIRST panel
 * heading drawn — the section's {@link PanelSection.owner} — takes the
 * section's focus props instead (the list–detail layout's selected-heading
 * id), so choosing the section moves focus to it. The panel's
 * `aria-labelledby` follows the id it is given. The heading's `ref` tells the
 * section when it is drawn or taken away — a panel draws it only once it has
 * read, or never — without the section having to render again first.
 */
export const PANEL_HEADING_ATTRIBUTE = 'data-oyl-panel-heading';

/** The id and focus a chosen section's heading carries. */
export interface SectionFocus {
  readonly id: string;
  readonly tabIndex: -1;
}

/** What a section tells the panels in it. */
export interface PanelSection {
  /**
   * The own id of the first panel heading drawn in the section, read from the
   * page: `undefined` while no panel in it has drawn one.
   */
  readonly owner: string | undefined;
  /** The section's focus props: `undefined` while another section is chosen. */
  readonly focus: SectionFocus | undefined;
  /** Called as a panel heading in the section is drawn or taken away. */
  readonly headingsChanged: () => void;
}

export const PanelSectionContext = createContext<PanelSection | undefined>(undefined);

/** The props of a panel's opening `h2`. */
export interface PanelHeadingProps {
  readonly id: string;
  readonly tabIndex?: -1;
  readonly 'data-oyl-panel-heading': string;
  readonly ref?: () => void;
}

/**
 * The props for a panel's opening `h2` whose own id is `ownId`: the chosen
 * section's focus props when this heading is the one that heads it, its own
 * id otherwise. Its `id` is what the panel's `aria-labelledby` names.
 */
export function usePanelHeading(ownId: string): PanelHeadingProps {
  const section = useContext(PanelSectionContext);
  if (section === undefined) return { id: ownId, 'data-oyl-panel-heading': ownId };
  const { focus, owner, headingsChanged } = section;
  return {
    ...(focus !== undefined && owner === ownId ? focus : { id: ownId }),
    'data-oyl-panel-heading': ownId,
    ref: headingsChanged,
  };
}
