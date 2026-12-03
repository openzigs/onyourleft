// SPDX-License-Identifier: AGPL-3.0-or-later

import { useState, type JSX, type ReactNode, type SyntheticEvent } from 'react';

import { deviceStorage, type PreferenceStorage } from '../game/hud/announce-preference';
import { readAdvancedOpen, writeAdvancedOpen, type AdvancedId } from './advanced-preference';

/**
 * A page's rarely changed options behind one row — #3641.
 *
 * `ScreenHelp` and `SectionHelp` tuck EXPLANATION behind an ⓘ; this tucks
 * CONTROLS, so it does not look like help: a full-width row with a marker and
 * words — *"Advanced: riding position, wind and …"* — that names what is
 * inside (a hidden section needs a label that says so) and, when something
 * inside is not at its default, says how many (*"· 1 changed"*), so a rider
 * whose ride feels different can see why without opening it.
 *
 * ## Why a native `<details>`
 *
 * The platform gives it its role, its expanded state, Enter and Space and its
 * place in the tab order; and `a11y/kept-visible.a11y.test.tsx` reads
 * `<details>` to fail a safety or privacy sentence tucked in a closed one —
 * a button with `aria-expanded` and a `hidden` panel would be invisible to
 * that gate. So the summary carries no `aria-expanded`, `role` or
 * `aria-controls`, and never a heading (#666, that test's N5). Its words are
 * one sentence, read whole when the summary is reached: the changed count is
 * ordinary text, not a live region.
 *
 * The children stay MOUNTED while it is closed, which is what `<details>`
 * does: their sentences stay in the page for `route-sentences.a11y.test.tsx`
 * and for find-in-page. Focus stays on the summary when it opens or closes,
 * and the first control inside is the next Tab stop (the APG disclosure
 * pattern, WCAG 2.4.3).
 *
 * ## Remembered on this device
 *
 * Whether it is open is read synchronously in the state initialiser — no
 * flash of the closed row on a page the rider left open — and written on the
 * `toggle` event (`advanced-preference.ts`). A device that refuses the write
 * still opens and closes it for this visit.
 *
 * ## Where it may go
 *
 * At most one per page, never one inside another, and never inside a
 * `SectionHelp` or `ScreenHelp` — `AdvancedOptions.a11y.test.tsx` holds the
 * nesting half. **No safety, privacy or consent sentence goes in here**, the
 * same rule as the ⓘ: those are a view's `*_KEPT_VISIBLE` list.
 */
export interface AdvancedOptionsProps {
  readonly id: AdvancedId;
  /** What is inside, lower case, no full stop: "riding position, wind and a preview with no trainer". */
  readonly contains: string;
  /** How many options inside are not at their default. 0 says nothing. */
  readonly changed: number;
  /** The device's storage; `deviceStorage()` when absent. A test hands in a fake. */
  readonly storage?: PreferenceStorage | undefined;
  readonly children: ReactNode;
}

/** What the summary says after the label, when something inside is not at its default. */
export function advancedChangedText(changed: number): string {
  return changed > 0 ? ` · ${String(changed)} changed` : '';
}

export function AdvancedOptions({
  id,
  contains,
  changed,
  storage,
  children,
}: AdvancedOptionsProps): JSX.Element {
  const [store] = useState(() => storage ?? deviceStorage());
  const [open, setOpen] = useState(() => readAdvancedOpen(store, id));

  const onToggle = (event: SyntheticEvent<HTMLDetailsElement>): void => {
    const next = event.currentTarget.open;
    if (next === open) return;
    setOpen(next);
    writeAdvancedOpen(store, id, next);
  };

  const suffix = advancedChangedText(changed);
  return (
    <details className="oyl-advanced" data-oyl-advanced={id} open={open} onToggle={onToggle}>
      <summary className="oyl-advanced__summary">
        <span className="oyl-advanced__label">Advanced</span>
        <span>: {contains}</span>
        {suffix === '' ? null : <span className="oyl-advanced__changed">{suffix}</span>}
      </summary>
      <div className="oyl-advanced__panel">{children}</div>
    </details>
  );
}
