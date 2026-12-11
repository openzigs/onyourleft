// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The menus' Phase 1 look, as the pinned Chromium paints it — #992, the
 * owner's rulings of 2026-10-02 on epic #935.
 *
 * `theme.a11y.test.ts` holds `theme.css` to the tokens and jsdom performs no
 * cascade, so neither can say what a tile or a title is DRAWN as once every
 * rule has met every other. This walks every route in `shell/routes.ts`
 * §`ALL_ROUTES` on the reflow harness's POPULATED page (`reflow.html`, the
 * real `AppShell` over in-memory ports), in both palettes, and reads back:
 *
 * - **every filled tile** — a panel, a list item, an empty state, a Settings
 *   card, a Home ride card — is `surfaceRaised` with NO border and the card
 *   radius (`--oyl-radius-card`, 12 px);
 * - **every tile's fill stands at least ADR 0063 D-3's floor, 1.15:1, off the
 *   colour actually behind it** (#2064): the nearest painted ancestor, read as
 *   Chromium paints it, not the token the spec expects there. Elevation is the
 *   fill step and never a shadow (#307), so a tile that cleared this only by a
 *   `box-shadow` fails it — the shadow is read and named in the fault;
 * - **every view's title** is the title step, at the heaviest weight, in the
 *   display face (`--oyl-font-family-display`). ⚠️ The step was `display`
 *   until #2065, which set the title a step down beside its line: `xxl` at
 *   this walk's 1280 px (`theme.css` §"THE TITLE BLOCK").
 *
 * **No outline**, on purpose: ADR 0063 D-3 (accepted 2026-11-04) says direction
 * A's cards have no edge and adds no outline token. #2064's draft asked for
 * "the border is the outline token"; the ADR the owner accepted after it
 * governs, and a tile's border stays 0. The edge a card keeps under
 * `forced-colors`, where every fill is flattened, is #996's case below.
 *
 * ## The controls
 *
 * The `.oyl-panel` rule and the `h1, .oyl-display` rule are deleted from the
 * shipping sheet through the CSSOM, and Analysis' panels and title must then
 * FAIL the same reads. Without them a walk that found the right colours on a
 * page where the rules never applied would be indistinguishable from this one.
 * For the floor, `--oyl-color-surface-raised` is re-pointed to a grey 1.09:1
 * off the canvas — the teal palette's step, which #2030's audit found and the
 * owner called flat slabs — and the same tiles must fail the floor.
 *
 * ## What this does NOT prove
 *
 * That the tiles read as tiles to a person: the step from `canvas` to
 * `surfaceRaised` is 1.36:1 (light) and 1.54:1 (dark) since #2037, and
 * whether that is enough without an outline is the owner's look on a real
 * screen.
 */

import { expect, test, type Page } from '@playwright/test';

import { contrastRatio } from '../src/design/contrast';
import {
  FONT_FAMILY_TOKENS,
  FONT_SIZE_TOKENS,
  THEMES,
  paletteColours,
  type Theme,
} from '../src/design/tokens';
import {
  ALL_ROUTES,
  hrefFor,
  hrefForSelection,
  routeById,
  type RouteDefinition,
} from '../src/shell/routes';
import { INSTANCE_SECTION_IDS } from '../src/views/instance-sections';

/**
 * A panel that is not drawn as a tile of its own: one inside a Settings card
 * is the card's, and one heading an Instance section sits on the detail pane's
 * surface (#3650, owner ruling 2026-12-10; `theme.css`
 * §`[data-oyl-instance-section] > .oyl-panel`).
 */
const PANEL_TILE =
  '.oyl-panel:not(.oyl-settings-card .oyl-panel, [data-oyl-instance-section] > .oyl-panel)';

/** Every element drawn as a filled tile. */
const TILES = [
  `main ${PANEL_TILE}`,
  'main .oyl-pane-list__item',
  'main .oyl-empty-state',
  'main .oyl-settings-card',
  'main .oyl-ride-card',
].join(', ');

/** `--oyl-radius-card`, 0.75rem at the root's 16 px. */
const CARD_RADIUS = '12px';

/**
 * ADR 0063 D-3's floor between a tile and what it rests on, written here and
 * not read from `tokens.ts` §`MINIMUM_ELEVATION_STEP`, the module it checks
 * (`a11y/elevation.a11y.test.ts` holds that constant to the same number).
 */
const ELEVATION_FLOOR = 1.15;

/** A computed `rgb(r, g, b)` as the six-digit hex `contrastRatio` reads. */
function hexOf(rgb: string): string {
  const channels = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(rgb);
  if (channels === null) throw new Error(`not an opaque rgb() colour: ${rgb}`);
  return `#${channels
    .slice(1)
    .map((channel) => Number(channel).toString(16).padStart(2, '0'))
    .join('')}`;
}

/**
 * `tokens.ts` §`FONT_FAMILY_TOKENS.display`, as Chromium reports a computed
 * family: a quoted one-word name loses its quotes and a name with a space keeps
 * double ones. Read from the token rather than typed out, so swapping the face
 * (as #991 did, to Barlow) does not leave this spec asserting the old one.
 */
const DISPLAY_FAMILY = FONT_FAMILY_TOKENS.display.replace(/'([^']*)'/g, (_, name: string) =>
  name.includes(' ') ? `"${name}"` : name,
);

interface Look {
  readonly routeId: string | null;
  readonly title: {
    readonly size: number;
    readonly weight: number;
    readonly family: string;
  } | null;
  readonly tiles: readonly {
    readonly what: string;
    readonly background: string;
    /** The fill of the nearest painted ancestor: what the tile rests on. */
    readonly backdrop: string;
    readonly shadow: string;
    readonly border: number;
    readonly radius: string;
  }[];
}

function rgb(theme: Theme, token: 'surfaceRaised'): string {
  const hex = paletteColours(theme)[token];
  const channel = (at: number): number => Number.parseInt(hex.slice(at, at + 2), 16);
  return `rgb(${String(channel(1))}, ${String(channel(3))}, ${String(channel(5))})`;
}

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 800 });
  const response = await page.goto('/reflow.html?data=populated');
  expect(response?.status(), 'reflow.html did not load').toBe(200);
  await page.waitForFunction(() => window.__oylReflow?.ready === true);
}

async function hashFor(page: Page, route: RouteDefinition): Promise<string | undefined> {
  if (!route.path.split('/').some((segment) => segment.startsWith(':'))) {
    return hrefFor(route);
  }
  const parameter = await page.evaluate((id) => window.__oylReflow?.parameters[id], route.id);
  return parameter === undefined ? undefined : hrefFor(route, parameter);
}

async function lookAt(page: Page, hash: string): Promise<Look> {
  const seen = await page.evaluate(async (target) => window.__oylReflow?.visit(target), hash);
  return page.evaluate(
    ({ selector, routeId }) => {
      const heading = document.querySelector('main h1, h1');
      const style = heading === null ? null : getComputedStyle(heading);
      return {
        routeId,
        title:
          style === null
            ? null
            : {
                size: Number.parseFloat(style.fontSize),
                weight: Number(style.fontWeight),
                family: style.fontFamily,
              },
        tiles: [...document.querySelectorAll<HTMLElement>(selector)]
          .filter((tile) => tile.checkVisibility())
          .map((tile) => {
            const tileStyle = getComputedStyle(tile);
            // The page's own fill is on `body`; nothing behind it is painted.
            let backdrop = 'rgba(0, 0, 0, 0)';
            for (let at = tile.parentElement; at !== null; at = at.parentElement) {
              const fill = getComputedStyle(at).backgroundColor;
              if (fill !== 'rgba(0, 0, 0, 0)') {
                backdrop = fill;
                break;
              }
            }
            return {
              what: tile.className,
              background: tileStyle.backgroundColor,
              backdrop,
              shadow: tileStyle.boxShadow,
              border: Number.parseFloat(tileStyle.borderTopWidth),
              radius: tileStyle.borderTopLeftRadius,
            };
          }),
      };
    },
    { selector: TILES, routeId: seen?.routeId ?? null },
  );
}

/** Everything about one route that is not the Phase 1 look. Empty is a pass. */
function lookFaults(where: string, look: Look, theme: Theme): string[] {
  const faults: string[] = [];
  // #2065: the title step from 40rem, which this walk's 1280 px is.
  const titleStep = Number.parseFloat(FONT_SIZE_TOKENS.xxl) * 16;
  if (look.title === null) {
    faults.push(`${where}: no title`);
  } else {
    if (Math.abs(look.title.size - titleStep) > 0.1) {
      faults.push(`${where}: the title is ${String(look.title.size)} px, not the title step`);
    }
    if (look.title.weight < 800) {
      faults.push(`${where}: the title's weight is ${String(look.title.weight)}`);
    }
    if (look.title.family !== DISPLAY_FAMILY) {
      faults.push(`${where}: the title is set in ${look.title.family}`);
    }
  }
  for (const tile of look.tiles) {
    if (tile.background !== rgb(theme, 'surfaceRaised')) {
      faults.push(`${where}: "${tile.what}" is filled ${tile.background}`);
    }
    // #2064, ADR 0063 D-3: the fill step carries the elevation, whatever
    // shadow the tile also wears.
    const step = [tile.background, tile.backdrop].every((colour) => colour.startsWith('rgb('))
      ? contrastRatio(hexOf(tile.background), hexOf(tile.backdrop))
      : Number.NaN;
    if (!(step >= ELEVATION_FLOOR)) {
      faults.push(
        `${where}: "${tile.what}" stands ${step.toFixed(3)}:1 off ${tile.backdrop} behind it, ` +
          `under the ${String(ELEVATION_FLOOR)}:1 floor` +
          (tile.shadow === 'none' ? '' : `, carried by a shadow (${tile.shadow}) alone`),
      );
    }
    if (tile.border !== 0)
      faults.push(`${where}: "${tile.what}" has a ${String(tile.border)} px edge`);
    if (tile.radius !== CARD_RADIUS) {
      faults.push(`${where}: "${tile.what}" has a ${tile.radius} corner`);
    }
  }
  return faults;
}

for (const theme of THEMES) {
  test.describe(`#992 — the menus' look, ${theme} palette`, () => {
    test.use({ colorScheme: theme });

    test('every route: filled tiles with no outline, and a display-face title', async ({
      page,
    }) => {
      test.setTimeout(120_000);
      await open(page);
      expect(await page.evaluate(() => document.documentElement.dataset['theme'])).toBe(theme);
      const faults: string[] = [];
      let tiles = 0;
      for (const route of ALL_ROUTES) {
        const hash = await hashFor(page, route);
        if (hash === undefined) {
          faults.push(`${route.id}: parameterised and the harness has no fixture id`);
          continue;
        }
        const look = await lookAt(page, hash);
        tiles += look.tiles.length;
        faults.push(...lookFaults(route.id, look, theme));
      }
      expect(faults).toEqual([]);
      // A walk that found no tile at all read nothing.
      expect(tiles, 'no filled tile on any route').toBeGreaterThan(10);
    });
  });
}

/** Every tile kind, for the forced-colours edge (#996's review). */
const FORCED_TILES = [
  PANEL_TILE,
  '.oyl-pane-list__item',
  '.oyl-empty-state',
  '.oyl-settings-card',
  '.oyl-ride-card',
  '.oyl-pairing__row',
  // #2358: Devices' Controllers section, on the portless route, with its empty row.
  '.oyl-gamepads__row',
  '.oyl-chooser__loadout',
];

async function forcedEdges(page: Page): Promise<{ seen: Set<string>; bare: string[] }> {
  const seen = new Set<string>();
  const bare: string[] = [];
  for (const route of ALL_ROUTES) {
    const hash = await hashFor(page, route);
    if (hash === undefined) continue;
    await page.evaluate(async (target) => window.__oylReflow?.visit(target), hash);
    const found = await page.evaluate((selectors) => {
      // Neither is on a route the portless harness renders (Devices' pairing
      // row needs a ride controller, the chooser a game port), so a specimen
      // of each, in the class the views use, stands in for it.
      for (const kind of ['oyl-pairing__row', 'oyl-chooser__loadout']) {
        const specimen = document.createElement('div');
        specimen.className = kind;
        specimen.textContent = kind;
        document.querySelector('main')?.append(specimen);
      }
      const out: { kind: string; border: number }[] = [];
      for (const kind of selectors) {
        for (const tile of document.querySelectorAll<HTMLElement>(`main ${kind}`)) {
          if (tile.checkVisibility()) {
            out.push({ kind, border: Number.parseFloat(getComputedStyle(tile).borderTopWidth) });
          }
        }
      }
      return out;
    }, FORCED_TILES);
    for (const tile of found) {
      seen.add(tile.kind);
      if (tile.border < 1) bare.push(`${route.id}: ${tile.kind}`);
    }
  }
  return { seen, bare };
}

test.describe('#996 — forced colours', () => {
  test.use({ colorScheme: 'dark' });

  test('every kind of tile keeps an edge', async ({ page }) => {
    test.setTimeout(120_000);
    await open(page);
    await page.emulateMedia({ forcedColors: 'active' });
    const { seen, bare } = await forcedEdges(page);
    expect(bare).toEqual([]);
    for (const kind of [
      '.oyl-settings-card',
      '.oyl-ride-card',
      '.oyl-pairing__row',
      '.oyl-gamepads__row',
      '.oyl-chooser__loadout',
    ]) {
      expect(seen.has(kind), `${kind} never rendered`).toBe(true);
    }
  });

  test('control: without the forced-colours rule the tiles are bare', async ({ page }) => {
    test.setTimeout(120_000);
    await open(page);
    await page.emulateMedia({ forcedColors: 'active' });
    const removed = await page.evaluate(() => {
      let count = 0;
      for (const sheet of [...document.styleSheets]) {
        for (const rule of [...sheet.cssRules]) {
          if (rule instanceof CSSMediaRule && rule.conditionText.includes('forced-colors')) {
            for (let i = rule.cssRules.length - 1; i >= 0; i -= 1) {
              const inner = rule.cssRules[i];
              if (
                inner instanceof CSSStyleRule &&
                inner.selectorText.includes('.oyl-settings-card') &&
                !inner.selectorText.includes('[')
              ) {
                rule.deleteRule(i);
                count += 1;
              }
            }
          }
        }
      }
      return count;
    });
    expect(removed).toBe(1);
    const { bare } = await forcedEdges(page);
    expect(bare.length).toBeGreaterThan(0);
  });
});

test.describe('#992 — the controls', () => {
  test.use({ colorScheme: 'dark' });

  test('without the panel rule and the title rule, Analysis fails the same reads', async ({
    page,
  }) => {
    await open(page);
    const removed = await page.evaluate(() => {
      let count = 0;
      for (const sheet of [...document.styleSheets]) {
        for (let index = sheet.cssRules.length - 1; index >= 0; index -= 1) {
          const rule = sheet.cssRules[index];
          if (
            rule instanceof CSSStyleRule &&
            (rule.selectorText === '.oyl-panel' || rule.selectorText === 'h1, .oyl-display')
          ) {
            sheet.deleteRule(index);
            count += 1;
          }
        }
      }
      return count;
    });
    expect(removed, 'the two rules were not found to remove').toBe(2);
    // Not Home: its hero title has a display rule of its own (theme.css §"Home").
    const analysis = ALL_ROUTES.find((route) => route.id === 'analysis');
    if (analysis === undefined) throw new Error('no analysis route');
    const look = await lookAt(page, hrefFor(analysis));
    expect(look.tiles.length, 'Analysis drew no panel to read').toBeGreaterThan(0);
    const faults = lookFaults('analysis', look, 'dark');
    expect(faults.some((fault) => fault.includes('is filled'))).toBe(true);
    expect(faults.some((fault) => fault.includes('weight') || fault.includes('display'))).toBe(
      true,
    );
  });

  test('#2064 — a tile one teal-palette step off the canvas fails the floor', async ({ page }) => {
    await open(page);
    // 1.09:1 off the dark canvas: #2030's audit of the teal palette's steps.
    const FLAT = '#191b1e';
    const canvas = paletteColours('dark').canvas;
    expect(contrastRatio(FLAT, canvas)).toBeLessThan(ELEVATION_FLOOR);
    await page.evaluate((value) => {
      document.documentElement.style.setProperty('--oyl-color-surface-raised', value);
    }, FLAT);
    const analysis = ALL_ROUTES.find((route) => route.id === 'analysis');
    if (analysis === undefined) throw new Error('no analysis route');
    const look = await lookAt(page, hrefFor(analysis));
    expect(look.tiles.length, 'Analysis drew no panel to read').toBeGreaterThan(0);
    const floor = lookFaults('analysis', look, 'dark').filter((fault) =>
      fault.includes(`under the ${String(ELEVATION_FLOOR)}:1 floor`),
    );
    expect(floor.length, 'no tile failed the floor').toBe(look.tiles.length);
  });
});

/**
 * #4267: {@link PANEL_TILE} leaves a panel heading an Instance section out of
 * the tile reads above, on the word of `theme.css`
 * §`[data-oyl-instance-section] > .oyl-panel`. This reads back what that rule
 * says a section's panel IS drawn as (#3650, owner ruling 2026-12-10): no fill,
 * edge, corner or padding of its own, on the detail pane's surface, and a
 * 1 px rule in `border` above each panel that follows another. An exclusion
 * that is not checked would pass a section whose panels were tiles after all.
 *
 * The populated harness draws one panel in each section it lists, so a second
 * is a copy of the section's first, put after it, to have a panel that
 * follows another for the rule to apply to. Its control: with the section
 * rules deleted from the sheet, the same reads fail.
 */
test.describe('#4267 — an Instance section’s panels are not tiles', () => {
  test.use({ colorScheme: 'dark' });

  interface SectionPanel {
    readonly section: string;
    readonly first: boolean;
    readonly background: string;
    readonly borders: readonly number[];
    readonly topStyle: string;
    readonly topColour: string;
    readonly radius: string;
    readonly padding: readonly number[];
  }

  /** Every section the harness lists, chosen in turn: its panels, read as drawn. */
  async function sectionPanels(page: Page): Promise<SectionPanel[]> {
    const instance = routeById('instance');
    const read: SectionPanel[] = [];
    for (const id of INSTANCE_SECTION_IDS) {
      await page.evaluate(
        async (target) => window.__oylReflow?.visit(target),
        hrefForSelection(instance, id),
      );
      read.push(
        ...(await page.evaluate((section) => {
          const box = document.querySelector(
            `main [data-oyl-instance-section="${section}"]:not([hidden])`,
          );
          const first = box?.querySelector(':scope > .oyl-panel');
          if (box === null || box === undefined || first === null || first === undefined) {
            return [];
          }
          // A panel that follows another, for the rule between them.
          const copy = first.cloneNode(true) as HTMLElement;
          copy.setAttribute('aria-hidden', 'true');
          copy.removeAttribute('aria-labelledby');
          for (const named of copy.querySelectorAll('[id]')) named.removeAttribute('id');
          first.after(copy);
          const panels = [...box.querySelectorAll<HTMLElement>(':scope > .oyl-panel')].map(
            (panel, index) => {
              const style = getComputedStyle(panel);
              const px = (value: string): number => Number.parseFloat(value);
              return {
                section,
                first: index === 0,
                background: style.backgroundColor,
                borders: [
                  style.borderTopWidth,
                  style.borderRightWidth,
                  style.borderBottomWidth,
                  style.borderLeftWidth,
                ].map(px),
                topStyle: style.borderTopStyle,
                topColour: style.borderTopColor,
                radius: style.borderTopLeftRadius,
                padding: [
                  style.paddingTop,
                  style.paddingRight,
                  style.paddingBottom,
                  style.paddingLeft,
                ].map(px),
              };
            },
          );
          copy.remove();
          return panels;
        }, id)),
      );
    }
    return read;
  }

  /** Everything about the panels that is not #3650's look. Empty is a pass. */
  function sectionFaults(panels: readonly SectionPanel[]): string[] {
    const border = (() => {
      const hex = paletteColours('dark').border;
      const channel = (at: number): number => Number.parseInt(hex.slice(at, at + 2), 16);
      return `rgb(${String(channel(1))}, ${String(channel(3))}, ${String(channel(5))})`;
    })();
    const faults: string[] = [];
    for (const panel of panels) {
      const where = `${panel.section}, ${panel.first ? 'first' : 'following'} panel`;
      if (panel.background !== 'rgba(0, 0, 0, 0)') {
        faults.push(`${where}: filled ${panel.background}`);
      }
      if (panel.radius !== '0px') faults.push(`${where}: a ${panel.radius} corner`);
      const [top, ...sides] = panel.borders;
      if (sides.some((width) => width !== 0)) faults.push(`${where}: an edge on a side`);
      const [padTop, ...padSides] = panel.padding;
      if (padSides.some((width) => width !== 0)) faults.push(`${where}: padding of its own`);
      if (panel.first) {
        if (top !== 0) faults.push(`${where}: a ${String(top)} px rule above it`);
        if (padTop !== 0) faults.push(`${where}: padding above it`);
      } else if (top !== 1 || panel.topStyle !== 'solid' || panel.topColour !== border) {
        faults.push(
          `${where}: the rule above it is ${String(top)} px ${panel.topStyle} ${panel.topColour}, ` +
            `not 1 px solid ${border}`,
        );
      }
    }
    return faults;
  }

  test('each panel sits on the pane, and a 1 px rule divides one from the next', async ({
    page,
  }) => {
    await open(page);
    const panels = await sectionPanels(page);
    console.log(
      `[#4267] section panels read: ${panels
        .map((panel) => `${panel.section}${panel.first ? '' : '+'}`)
        .join(', ')}`,
    );
    expect(
      panels.filter((panel) => !panel.first).length,
      'no section drew a panel to read',
    ).toBeGreaterThan(2);
    expect(sectionFaults(panels)).toEqual([]);
  });

  test('control: without the section rules the same panels are tiles again', async ({ page }) => {
    await open(page);
    const removed = await page.evaluate(() => {
      let count = 0;
      for (const sheet of [...document.styleSheets]) {
        for (let index = sheet.cssRules.length - 1; index >= 0; index -= 1) {
          const rule = sheet.cssRules[index];
          if (
            rule instanceof CSSStyleRule &&
            rule.selectorText.startsWith('[data-oyl-instance-section] > .oyl-panel')
          ) {
            sheet.deleteRule(index);
            count += 1;
          }
        }
      }
      return count;
    });
    expect(removed, 'the two section rules were not found to remove').toBe(2);
    const faults = sectionFaults(await sectionPanels(page));
    expect(faults.some((fault) => fault.includes('filled'))).toBe(true);
    expect(faults.some((fault) => fault.includes('the rule above it'))).toBe(true);
  });
});
