// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The *Advanced* disclosure — #3641.
 *
 * Over a fixture page (one `main`, one `h1`, the disclosure holding two
 * controls), since no product screen uses it yet: #3643, #3644 and #3647 put
 * it on screens. What it is drawn as — the 48 px row, the wrap at twice the
 * text size, the sticky header — is `browser/controls.browser.spec.ts`
 * §"#3641"; jsdom performs no layout.
 *
 * Whether it is open is read back through a NEWLY MOUNTED component over the
 * same storage, which is the path a rider's next visit takes; asserting on the
 * instance that was toggled would pass with nothing remembered at all.
 */

import { afterEach, describe, expect, it } from 'vitest';

import {
  accessibleName,
  auditAccessibility,
  formatViolations,
  tabbableElements,
} from '../a11y/audit';
import type { PreferenceStorage } from '../game/hud/announce-preference';
import { activateWithKeyboard, mount, settle, type Mounted } from '../testing/mount';
import { AdvancedOptions } from './AdvancedOptions';
import { readAdvancedOpen } from './advanced-preference';
import { ScreenHelp } from './ScreenHelp';
import { SectionHeading } from './SectionHelp';

const CONTAINS = 'riding position, wind and a preview with no trainer';

function memoryStorage(): PreferenceStorage {
  const rows = new Map<string, string>();
  return {
    getItem: (key) => rows.get(key) ?? null,
    setItem: (key, value) => {
      rows.set(key, value);
    },
  };
}

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  document.body.replaceChildren();
});

function Page({
  storage,
  changed = 0,
  forceOpen,
}: {
  readonly storage: PreferenceStorage;
  readonly changed?: number;
  readonly forceOpen?: boolean;
}) {
  return (
    <main>
      <h1>A fixture page</h1>
      <p>What a rider came to do comes first.</p>
      <AdvancedOptions
        id="pre-ride"
        contains={CONTAINS}
        changed={changed}
        storage={storage}
        forceOpen={forceOpen}
      >
        <label>
          <input type="checkbox" /> Show a preview with no trainer
        </label>
        <label>
          Wind <input type="number" />
        </label>
      </AdvancedOptions>
    </main>
  );
}

function details(): HTMLDetailsElement {
  const found = document.querySelector<HTMLDetailsElement>('details.oyl-advanced');
  expect(found, 'no Advanced disclosure on the page').not.toBeNull();
  return found as HTMLDetailsElement;
}

function summary(): HTMLElement {
  const found = details().querySelector<HTMLElement>(':scope > summary');
  expect(found, 'the disclosure has no summary').not.toBeNull();
  return found as HTMLElement;
}

function summaryText(): string {
  return (summary().textContent ?? '').replace(/\s+/g, ' ').trim();
}

function expectClean(where: string): void {
  const violations = auditAccessibility(document);
  expect(violations.length === 0 ? '' : `${where}\n${formatViolations(violations)}`).toBe('');
}

describe('the Advanced disclosure (#3641)', () => {
  it('is a native details with the issue’s markup, and its summary claims nothing of its own', async () => {
    mounted = await mount(<Page storage={memoryStorage()} changed={1} />);
    const element = details();
    expect(element.tagName).toBe('DETAILS');
    expect(element.getAttribute('data-oyl-advanced')).toBe('pre-ride');
    const head = summary();
    expect(head.className).toBe('oyl-advanced__summary');
    expect(head.querySelector('.oyl-advanced__label')?.textContent).toBe('Advanced');
    expect(head.querySelector('.oyl-advanced__changed')?.textContent).toBe(' · 1 changed');
    for (const attribute of ['aria-expanded', 'role', 'aria-controls']) {
      expect(head.hasAttribute(attribute), `the summary carries ${attribute}`).toBe(false);
    }
    expect(head.querySelector('h1, h2, h3, h4, h5, h6, [role="heading"]')).toBeNull();
    expect(element.querySelector(':scope > .oyl-advanced__panel')).not.toBeNull();
  });

  it('is closed on first render with nothing stored', async () => {
    mounted = await mount(<Page storage={memoryStorage()} />);
    expect(details().open).toBe(false);
  });

  it('says what is inside, and how many are changed only when some are', async () => {
    mounted = await mount(<Page storage={memoryStorage()} />);
    expect(summaryText()).toBe(`Advanced: ${CONTAINS}`);
    expect(details().querySelector('.oyl-advanced__changed')).toBeNull();
    mounted.unmount();
    mounted = await mount(<Page storage={memoryStorage()} changed={2} />);
    expect(summaryText()).toBe(`Advanced: ${CONTAINS} · 2 changed`);
  });

  it('with one changed and closed, the summary’s accessible text says so', async () => {
    mounted = await mount(<Page storage={memoryStorage()} changed={1} />);
    expect(details().open).toBe(false);
    expect(accessibleName(summary())).toContain('1 changed');
    expect(summary().closest('[aria-live]')).toBeNull();
  });

  it('keeps its controls in the page while closed', async () => {
    mounted = await mount(<Page storage={memoryStorage()} />);
    expect(details().open).toBe(false);
    expect(details().querySelectorAll('.oyl-advanced__panel input')).toHaveLength(2);
    expect(details().textContent).toContain('Show a preview with no trainer');
  });

  it('opens on first render of a NEW mount when this device left it open', async () => {
    const storage = memoryStorage();
    mounted = await mount(<Page storage={storage} />);
    await activateWithKeyboard(summary());
    expect(details().open).toBe(true);
    mounted.unmount();
    document.body.replaceChildren();

    mounted = await mount(<Page storage={storage} />);
    expect(details().open, 'the open state did not survive a remount').toBe(true);

    // And closing it is remembered the same way.
    await activateWithKeyboard(summary());
    expect(details().open).toBe(false);
    mounted.unmount();
    document.body.replaceChildren();
    mounted = await mount(<Page storage={storage} />);
    expect(details().open).toBe(false);
  });

  it('still opens on a device that refuses the write, and the next mount is closed', async () => {
    const refusing: PreferenceStorage = {
      getItem: () => null,
      setItem: () => {
        throw new DOMException('full', 'QuotaExceededError');
      },
    };
    mounted = await mount(<Page storage={refusing} />);
    await activateWithKeyboard(summary());
    expect(details().open).toBe(true);
    mounted.unmount();
    document.body.replaceChildren();
    mounted = await mount(<Page storage={refusing} />);
    expect(details().open).toBe(false);
  });

  it('leaves focus on the summary when toggled, and the first control inside is the next stop', async () => {
    mounted = await mount(<Page storage={memoryStorage()} />);
    const head = summary();
    await activateWithKeyboard(head);
    await settle();
    expect(details().open).toBe(true);
    expect(document.activeElement).toBe(head);
    const stops = tabbableElements(document);
    const at = stops.indexOf(head);
    expect(at).toBeGreaterThanOrEqual(0);
    expect(stops[at + 1]).toBe(details().querySelector('.oyl-advanced__panel input'));

    await activateWithKeyboard(head);
    expect(details().open).toBe(false);
    expect(document.activeElement).toBe(head);
    // Closed, nothing inside is a stop.
    expect(tabbableElements(document).filter((each) => details().contains(each))).toEqual([head]);
  });

  it('opens while forced, writes nothing, stays open once the force ends, and lets the rider close it (#3647)', async () => {
    const storage = memoryStorage();
    mounted = await mount(<Page storage={storage} forceOpen />);
    expect(details().open, 'forced on first render').toBe(true);
    expect(readAdvancedOpen(storage, 'pre-ride')).toBe(false);
    // The problem is fixed: still open for this visit, and nothing written.
    await mounted.rerender(<Page storage={storage} forceOpen={false} />);
    expect(details().open).toBe(true);
    expect(readAdvancedOpen(storage, 'pre-ride')).toBe(false);
    // The rider closes it, and it stays closed while nothing forces it.
    await activateWithKeyboard(summary());
    expect(details().open).toBe(false);
    expect(readAdvancedOpen(storage, 'pre-ride')).toBe(false);
    // A new problem opens it again; the rider may close it over the problem.
    await mounted.rerender(<Page storage={storage} forceOpen />);
    expect(details().open).toBe(true);
    await activateWithKeyboard(summary());
    expect(details().open, 'the rider was overruled').toBe(false);
    await mounted.rerender(<Page storage={storage} forceOpen />);
    expect(details().open).toBe(false);
  });

  it('passes the audit closed and open', async () => {
    mounted = await mount(<Page storage={memoryStorage()} changed={1} />);
    expectClean('closed');
    await activateWithKeyboard(summary());
    expect(details().open).toBe(true);
    expectClean('open');
  });
});

/**
 * One per page at most, and never inside another disclosure that tucks
 * things: another `AdvancedOptions`, a section's ⓘ or a screen's ⓘ. The rule
 * is here as something a test counts, and the fixtures below prove it can fail.
 */
function advancedPlacementFaults(root: ParentNode): string[] {
  const all = [...root.querySelectorAll('.oyl-advanced')];
  const faults: string[] = [];
  if (all.length > 1) faults.push(`${String(all.length)} Advanced disclosures on one page`);
  for (const each of all) {
    const holder = each.parentElement?.closest('.oyl-advanced, .oyl-section-help, .oyl-help');
    if (holder !== null && holder !== undefined) {
      faults.push(`an Advanced disclosure inside .${holder.classList[0] ?? ''}`);
    }
  }
  return faults;
}

describe('where an Advanced disclosure may go (#3641)', () => {
  const inside = (
    <AdvancedOptions id="pre-ride" contains="wind" changed={0} storage={memoryStorage()}>
      <label>
        Wind <input type="number" />
      </label>
    </AdvancedOptions>
  );

  it('finds nothing wrong with one on a page, at the page’s level', async () => {
    mounted = await mount(<Page storage={memoryStorage()} />);
    expect(advancedPlacementFaults(document)).toEqual([]);
  });

  it('finds one inside another', async () => {
    mounted = await mount(
      <main>
        <h1>Nested</h1>
        <AdvancedOptions
          id="settings-ride-screen"
          contains="the ride screen"
          changed={0}
          storage={memoryStorage()}
        >
          {inside}
        </AdvancedOptions>
      </main>,
    );
    expect(advancedPlacementFaults(document)).toEqual([
      '2 Advanced disclosures on one page',
      'an Advanced disclosure inside .oyl-advanced',
    ]);
  });

  it('finds one inside a section’s ⓘ', async () => {
    mounted = await mount(
      <main>
        <h1>Help</h1>
        <SectionHeading level={2} help={inside}>
          A section
        </SectionHeading>
      </main>,
    );
    expect(advancedPlacementFaults(document)).toEqual([
      'an Advanced disclosure inside .oyl-section-help',
    ]);
  });

  it('finds one inside a screen’s ⓘ', async () => {
    mounted = await mount(
      <main>
        <h1>Help</h1>
        <ScreenHelp title="Help" paragraphs={['A paragraph.']} />
      </main>,
    );
    const panel = document.querySelector('.oyl-help__panel');
    expect(panel).not.toBeNull();
    const advanced = document.createElement('details');
    advanced.className = 'oyl-advanced';
    panel?.append(advanced);
    expect(advancedPlacementFaults(document)).toEqual(['an Advanced disclosure inside .oyl-help']);
  });
});
