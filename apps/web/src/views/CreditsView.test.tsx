// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The credits screen, and the four ways it could be green while crediting
 * nobody — #358.
 *
 * ⚠️ **A screen that renders nothing looks exactly like a correct one today.**
 * There is no `CC-BY-4.0` asset in the tree ([ADR 0023](../../../../docs/adr/0023-cc-by-assets-and-attribution.md)
 * D-7 makes this screen the thing that lands *before* the first one), so a
 * `CreditsView` that returned `null` would satisfy "every attribution-requiring
 * entry in the manifest appears" vacuously, for ever, until the day it was
 * silently wrong. That is #142's lesson in a new place and it is why:
 *
 * 1. the first suite renders a **fixture** manifest carrying a CC-BY entry and
 *    requires every part of the attribution on the screen — so dropping the
 *    required list, the creator, the link, the licence or the modification note
 *    is a red test today rather than the day an asset arrives;
 * 2. the second suite is the gate over the **real** manifest — every
 *    attribution-requiring row reaches the rendered screen — and it is written
 *    so that it is the fixture suite, not this one, that is doing the proving
 *    while the tree has no such row;
 * 3. the third suite asserts the screen says so *in words* when there is
 *    nothing it must credit, so an empty obligation is distinguishable from a
 *    broken screen by looking at it; and
 * 4. the fourth asserts the manifest reaches the bundle rather than the
 *    network, which is #358's second criterion.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ASSET_MANIFEST_SOURCE } from '../credits/source';
import {
  BRAND_ART_URL,
  creditsFrom,
  NOTHING_ASKED_LICENCES,
  SHIPPED_LICENCE_TEXTS,
} from '../credits/credits';
import { parseAssetManifest } from '../credits/manifest';
import { parseNotices, THIRD_PARTY_NOTICES_URL } from '../credits/notices';
import * as licenceDocuments from '../credits/licence-documents';
import * as noticesDocument from '../credits/notices-document';
import { THIRD_PARTY_CONTENTS_SOURCE } from '../credits/notices-source';
import {
  activateWithKeyboard,
  mount,
  queryAll,
  readsSettled,
  settle,
  type Mounted,
} from '../testing/mount';
import { ODBL_LICENCE_URL, OSM_ATTRIBUTION } from '../map/basemap';
import {
  ODBL_LICENCE_URL as FIT_ODBL_LICENCE_URL,
  OSM_ATTRIBUTION as FIT_OSM_ATTRIBUTION,
} from '@onyourleft/fit';

import {
  CreditsView,
  loadCircuitsNotice,
  loadLevelsNotice,
  loadPresetsNotice,
} from './CreditsView';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.restoreAllMocks();
});

async function render(manifest?: string, notices?: string): Promise<Mounted> {
  const result = await mount(
    <CreditsView
      {...(manifest === undefined ? {} : { manifest, copied: [] })}
      {...(notices === undefined ? {} : { notices })}
    />,
  );
  mounted = result;
  return result;
}

function text(): string {
  return mounted?.container.textContent ?? '';
}

function hrefs(): readonly string[] {
  return queryAll<HTMLAnchorElement>(mounted?.container ?? document, 'a').map(
    (link) => link.getAttribute('href') ?? '',
  );
}

/** A manifest with one asset that owes attribution, and one that owes none. */
const FIXTURE = [
  '[[asset]]',
  'path = "apps/web/src/game/models/rider.glb"',
  'source = "A model site"',
  'licence = "CC-BY-4.0"',
  'read = "2026-09-18"',
  'sha256 = "aa"',
  'creator = "Ada Lovelace"',
  'url = "https://example.invalid/rider"',
  'modified = "merged into one geometry and rescaled"',
  '',
  '[[asset]]',
  'path = "apps/web/src/game/models/tree_default.glb"',
  'source = "Kenney Nature Kit"',
  'licence = "CC0-1.0"',
  'read = "2026-09-17"',
  'sha256 = "bb"',
  'creator = "Kenney"',
  'url = "https://kenney.nl/assets/nature-kit"',
  'modified = "no"',
].join('\n');

describe('an asset that must be credited', () => {
  it('names the creator, links the original, and names the licence', async () => {
    await render(FIXTURE);
    expect(text()).toContain('Ada Lovelace');
    expect(hrefs()).toContain('https://example.invalid/rider');
    expect(text()).toContain('CC-BY-4.0');
    // CC BY 4.0 §3(a)(1)(A)(iii) wants a notice referring to the licence, and
    // a reader can only act on one they can open.
    expect(hrefs()).toContain('https://creativecommons.org/licenses/by/4.0/');
  });

  it('says the asset was modified, which is the clause most often missed', async () => {
    // §3(a)(1)(B). ADR 0023 D-4: merging parts and rescaling both count, and
    // the manifest says which in words rather than "yes".
    await render(FIXTURE);
    expect(text()).toContain('merged into one geometry and rescaled');
  });

  it('carries the copyright, licence and warranty notices once, not per row', async () => {
    // ADR 0023 D-3: the two notices §3(a)(1)(A)(ii) and (iii) ask for are the
    // same sentence for every CC BY asset, so they are the screen's own wording
    // and cannot drift row by row.
    await render(FIXTURE);
    expect(text()).toContain('copyright');
    expect(text()).toMatch(/without warranties|as-is|as is/i);
  });

  it('names the file it took, so a credit points at something checkable', async () => {
    await render(FIXTURE);
    expect(text()).toContain('apps/web/src/game/models/rider.glb');
  });

  it('opens an external link in a new tab, and says so', async () => {
    // Inside the Android shell a plain link navigates the WebView the app is
    // running in away from the app — `AboutView` carries the same pair for the
    // same reason.
    await render(FIXTURE);
    const original = queryAll<HTMLAnchorElement>(mounted?.container ?? document, 'a').find(
      (link) => link.getAttribute('href') === 'https://example.invalid/rider',
    );
    expect(original?.getAttribute('target')).toBe('_blank');
    expect(original?.getAttribute('rel') ?? '').toContain('noreferrer');
    expect(text()).toContain('open in a new tab');
  });
});

describe('an asset that owes nothing', () => {
  it('is credited as a courtesy, under its own heading', async () => {
    await render(FIXTURE);
    expect(text()).toContain('Kenney');
    expect(text()).toMatch(/courtesy/i);
  });

  it('is not presented as an obligation', async () => {
    // #358's third bullet: the screen must not imply an obligation that does
    // not exist. The courtesy section says the licence asks for nothing, and
    // the two sections are separate.
    await render(FIXTURE);
    expect(text()).toMatch(/asks? for nothing|does not require/i);
  });

  it('says it was used unmodified where the manifest records `no`', async () => {
    await render(FIXTURE);
    expect(text()).toMatch(/unmodified/i);
  });
});

/** The section a rendered file's credit sits in, by its `data-terms`. */
function sectionOf(file: string): string | undefined {
  const code = queryAll<HTMLElement>(mounted?.container ?? document, 'code').find(
    (each) => each.textContent === file,
  );
  return code?.closest<HTMLElement>('[data-terms]')?.dataset.terms;
}

/** The links inside the one credit that lists this file. */
function linksOfCreditFor(file: string): readonly string[] {
  const code = queryAll<HTMLElement>(mounted?.container ?? document, 'code').find(
    (each) => each.textContent === file,
  );
  const credit = code?.closest('ul')?.closest('li');
  return credit === null || credit === undefined
    ? []
    : queryAll<HTMLAnchorElement>(credit, 'a').map((link) => link.getAttribute('href') ?? '');
}

/** The licence-copy section's disclosures, by their summaries — #1744. */
function licenceSummaries(): readonly string[] {
  return queryAll<HTMLElement>(
    mounted?.container ?? document,
    '[data-terms="licence-copy"] > details > summary',
  ).map((summary) => summary.textContent ?? '');
}

const APACHE = [
  '[[asset]]',
  'path = "apps/web/public/pose/pose_landmarker_lite.task"',
  'source = "Google MediaPipe"',
  'licence = "Apache-2.0"',
  'read = "2026-09-25"',
  'sha256 = "ee"',
  'creator = "Google (MediaPipe)"',
  'url = "https://example.invalid/model-card"',
  'modified = "no"',
].join('\n');

describe('an asset whose licence asks for its text to travel with it — #597', () => {
  it('is not listed under the section that says its licence asks for nothing', async () => {
    await render(`${FIXTURE}\n\n${APACHE}`);
    expect(sectionOf('apps/web/public/pose/pose_landmarker_lite.task')).toBe('licence-copy');
    expect(sectionOf('apps/web/src/game/models/tree_default.glb')).toBe('nothing');
  });

  it('offers the copy of the licence this app ships in its section, not as a link — #1744', async () => {
    await render(APACHE);
    expect(linksOfCreditFor('apps/web/public/pose/pose_landmarker_lite.task')).not.toContain(
      './licences/Apache-2.0.txt',
    );
    expect(licenceSummaries()).toEqual(['Read the Apache-2.0 licence']);
    expect(text()).toMatch(/copy of the licence travel with the work/);
  });

  it('does not claim the courtesy wording when only such an asset is credited', async () => {
    await render(APACHE);
    expect(text()).not.toMatch(/asks for nothing in return/);
    expect(text()).not.toContain('Nothing else in this build came from somebody outside');
  });
});

describe('the gate: every attribution-requiring row in ASSETS.toml reaches the screen', () => {
  it('credits each one by creator, link and file', async () => {
    // ⚠️ **Today this loop runs zero times**, because no `CC-BY-4.0` asset is
    // committed (ADR 0023 D-7). It is here so that the first one to arrive
    // cannot arrive uncredited, and the case below is what stops *this* one
    // being the only thing standing between the app and an unmet obligation.
    const { required } = creditsFrom(parseAssetManifest(ASSET_MANIFEST_SOURCE));
    await render();
    for (const work of required) {
      expect(text(), `${work.creator} is not on the credits screen`).toContain(work.creator);
      expect(hrefs(), `no link to ${work.url ?? '(none recorded)'}`).toContain(work.url);
      for (const file of work.files) {
        expect(text(), `${file} is credited to nobody`).toContain(file);
      }
    }
  });

  it('reads the real manifest with no problems at all', () => {
    // The other half of the same claim. A row this client cannot parse is
    // dropped, and a dropped row is an asset credited nowhere — so "no
    // attribution-requiring rows" has to mean the manifest was read, not that
    // reading it failed.
    const parsed = parseAssetManifest(ASSET_MANIFEST_SOURCE);
    expect(creditsFrom(parsed).problems).toEqual([]);
    expect(parsed.entries.length).toBeGreaterThan(0);
  });

  it('credits the packs actually shipping in this build', async () => {
    // And the third half: the two suites above are both satisfied by a screen
    // that renders nothing, because the tree has no CC-BY asset. This one is
    // not — it names what is in the manifest today, so the screen has to have
    // read it.
    await render();
    expect(text()).toContain('Kenney');
    expect(text()).toContain('apps/web/src/game/models/tree_default.glb');
    expect(hrefs()).toContain('https://kenney.nl/assets/nature-kit');
  });
});

describe('the gate: no credit in ASSETS.toml renders without the licence it asks for — #597', () => {
  it('names the Basis transcoder the build copies in, with its Apache-2.0 copy — #618', async () => {
    // It is in no ASSETS.toml row (nothing is committed) and three's own
    // licence field says MIT, so without `COPIED_WORKS` nothing on this screen
    // would name it — ADR 0026 D-8's hand check, made visible.
    await render();
    const section = mounted?.container.querySelector('[data-terms="licence-copy"]');
    expect(section?.textContent).toContain('Binomial LLC');
    expect(section?.textContent).toContain('realistic/basis/basis_transcoder.wasm');
    const links = [...(section?.querySelectorAll('a') ?? [])].map((a) => a.getAttribute('href'));
    expect(links).toContain('https://github.com/BinomialLLC/basis_universal');
    expect(licenceSummaries()).toContain('Read the Apache-2.0 licence');
  });

  it('credits the display face with its copyright notice and the OFL it ships — #991', async () => {
    // OFL-1.1 condition 2: the copyright notice and the licence travel with
    // the font. The notice is the credit's creator; the licence, read in place
    // since #1744.
    await render();
    const section = mounted?.container.querySelector('[data-terms="licence-copy"]');
    expect(section?.textContent).toContain('Copyright 2017 The Barlow Project Authors');
    for (const file of [
      'apps/web/src/design/fonts/barlow-latin-700.woff2',
      'apps/web/src/design/fonts/barlow-latin-800.woff2',
    ]) {
      expect(sectionOf(file), `${file} is not in the licence-copy section`).toBe('licence-copy');
      expect(linksOfCreditFor(file)).toContain('https://github.com/jpt/barlow');
    }
    expect(licenceSummaries()).toContain('Read the OFL-1.1 licence');
    // The inputs ship in nothing and are not credited as if they did.
    expect(text()).not.toContain('tools/fonts/barlow/Barlow-Bold.ttf');
  });

  it('offers the shipped copy of every licence a licence-copy credit names — #1744', async () => {
    const { licenceCopy } = creditsFrom(parseAssetManifest(ASSET_MANIFEST_SOURCE));
    // Not vacuous: the Roboto glyphs and the pose model are both credited,
    // and since #991 the display face under OFL-1.1.
    expect(licenceCopy.map((work) => work.licence)).toContain('Apache-2.0');
    expect(licenceCopy.map((work) => work.licence)).toContain('OFL-1.1');
    await render();
    for (const work of licenceCopy) {
      for (const file of work.files) {
        expect(sectionOf(file), `${file} is not in the licence-copy section`).toBe('licence-copy');
        // Not a link: that opened the `.txt` over the app in the Android shell.
        expect(linksOfCreditFor(file), `${file} links its licence away from the app`).not.toContain(
          SHIPPED_LICENCE_TEXTS[work.licence],
        );
      }
      expect(licenceSummaries(), `no way to read ${work.licence}`).toContain(
        `Read the ${work.licence} licence`,
      );
    }
    expect(hrefs().filter((href) => href.startsWith('./licences/'))).toEqual([]);
  });

  it('lists under the courtesy wording only licences that ask for nothing', async () => {
    const credits = creditsFrom(parseAssetManifest(ASSET_MANIFEST_SOURCE));
    await render();
    const all = [...credits.required, ...credits.licenceCopy, ...credits.courtesy];
    const courtesyFiles = all
      .flatMap((work) => work.files.map((file) => ({ file, licence: work.licence })))
      .filter(({ file }) => sectionOf(file) === 'nothing');
    expect(courtesyFiles.length).toBeGreaterThan(0);
    for (const { file, licence } of courtesyFiles) {
      expect(NOTHING_ASKED_LICENCES, `${file} (${licence}) is called a courtesy`).toContain(
        licence,
      );
    }
  });
});

describe('the menus’ music — #2057', () => {
  const MUSIC = 'apps/web/public/audio/upbeat-game-loop-aurora-ride.ogg';

  it('credits the loop’s title, creator and licence as a courtesy, from the real manifest', async () => {
    // CC0 asks for nothing; the owner's lane scope asked for a courtesy line
    // where the credits already list CC0 work, and they do.
    await render();
    expect(sectionOf(MUSIC)).toBe('nothing');
    const code = queryAll<HTMLElement>(mounted?.container ?? document, 'code').find(
      (each) => each.textContent === MUSIC,
    );
    const credit = code?.closest('ul')?.closest('li')?.textContent ?? '';
    expect(credit).toContain('Venus17');
    expect(credit).toContain('CC0-1.0');
    expect(credit).toContain('Upbeat Game Loop - Aurora Ride');
    expect(linksOfCreditFor(MUSIC)).toContain(
      'https://freesound.org/people/Venus17/sounds/841299/',
    );
  });
});

/**
 * What a reader sees before opening anything: the page's text with every
 * closed disclosure's content left out, its summary kept — #4016.
 */
function visibleText(): string {
  const copy = mounted?.container.cloneNode(true) as HTMLElement | undefined;
  if (copy === undefined) return '';
  for (const closed of queryAll<HTMLDetailsElement>(copy, 'details:not([open])')) {
    for (const child of [...closed.children]) {
      if (child.tagName !== 'SUMMARY') child.remove();
    }
  }
  return copy.textContent;
}

/** The credits, one `<li>` each, straight under a works section's list. */
function creditItems(terms: string): readonly HTMLElement[] {
  return queryAll<HTMLElement>(mounted?.container ?? document, `[data-terms="${terms}"] > ul > li`);
}

describe('a page a reader can scan — #4016', () => {
  it('folds a credit’s files under a Details toggle, and shows none until it is opened', async () => {
    await render(FIXTURE);
    const code = queryAll<HTMLElement>(mounted?.container ?? document, 'code').find(
      (each) => each.textContent === 'apps/web/src/game/models/rider.glb',
    );
    const details = code?.closest('details');
    expect(details?.querySelector(':scope > summary')?.textContent).toBe('Details');
    expect(details?.open).toBe(false);
    expect(visibleText()).not.toContain('rider.glb');
    // The credit itself is not folded: who, where from, under what.
    expect(visibleText()).toContain('Ada Lovelace — the original, under CC-BY-4.0.');
  });

  it('shows no repository path of the real manifest until a credit is opened', async () => {
    await render();
    const credited = creditsFrom(parseAssetManifest(ASSET_MANIFEST_SOURCE));
    const files = [...credited.required, ...credited.licenceCopy, ...credited.courtesy].flatMap(
      (work) => work.files,
    );
    expect(files.length).toBeGreaterThan(50);
    const seen = visibleText();
    for (const file of files) {
      expect(seen, `${file} is shown before anyone opens its details`).not.toContain(file);
    }
    expect(seen).not.toContain('gemini');
    // And every one is still on the page, behind its toggle.
    for (const file of files) {
      expect(text(), `${file} is credited nowhere`).toContain(file);
    }
  });

  it('says once per source who made it, and keeps each work’s changes in its details', async () => {
    const twoWorks = [
      FIXTURE,
      '',
      '[[asset]]',
      'path = "apps/web/src/game/models/rider_two.glb"',
      'source = "A model site"',
      'licence = "CC-BY-4.0"',
      'read = "2026-09-18"',
      'sha256 = "cc"',
      'creator = "Ada Lovelace"',
      'url = "https://example.invalid/rider"',
      'modified = "recoloured"',
    ].join('\n');
    await render(twoWorks);
    const credits = creditItems('attribution');
    expect(credits).toHaveLength(1);
    const visible = visibleText();
    expect(visible.split('Ada Lovelace').length - 1).toBe(1);
    // §3(a)(1)(B): that it was modified stays on the visible line.
    expect(visible).toContain('Modified by this app. What changed is in the details.');
    expect(visible).not.toContain('recoloured');
    const folded = credits[0]?.querySelector('details')?.textContent ?? '';
    expect(folded).toContain('Modified by this app: merged into one geometry and rescaled');
    expect(folded).toContain('Modified by this app: recoloured');
    expect(credits[0]?.dataset.files).toBe('2');
  });

  it('says a source was partly modified when some of its works were used as they were', async () => {
    const partly = [
      FIXTURE,
      '',
      '[[asset]]',
      'path = "apps/web/src/game/models/tree_oak.glb"',
      'source = "Kenney Nature Kit"',
      'licence = "CC0-1.0"',
      'read = "2026-09-17"',
      'sha256 = "dd"',
      'creator = "Kenney"',
      'url = "https://kenney.nl/assets/nature-kit"',
      'modified = "rescaled"',
    ].join('\n');
    await render(partly);
    expect(creditItems('nothing')).toHaveLength(1);
    expect(visibleText()).toContain('Partly modified by this app. What changed is in the details.');
  });

  it('keeps “unmodified” and “not recorded” apart on the visible line', async () => {
    await render(FIXTURE);
    expect(creditItems('nothing')[0]?.querySelector(':scope > p:last-of-type')?.textContent).toBe(
      'Used unmodified.',
    );
    const noNote = FIXTURE.split('\n')
      .filter((line) => !line.startsWith('modified = "merged'))
      .join('\n');
    mounted?.unmount();
    await render(noNote);
    expect(
      creditItems('attribution')[0]?.querySelector(':scope > p:last-of-type')?.textContent,
    ).toBe('Whether this app changed it is not recorded.');
  });

  it('folds each list of software under a toggle that says how many it holds', async () => {
    await render();
    const software = parseNotices(THIRD_PARTY_CONTENTS_SOURCE);
    const lists = queryAll<HTMLDetailsElement>(
      mounted?.container ?? document,
      '[data-terms="software"] > details[data-package-list]',
    );
    expect(lists.map((list) => list.querySelector(':scope > summary')?.textContent)).toEqual([
      `List the ${String(software.app.length)} packages`,
      `List the ${String(software.android.length)} native libraries`,
    ]);
    expect(lists.map((list) => list.open)).toEqual([false, false]);
    expect(lists.map((list) => list.querySelectorAll(':scope > ul > li').length)).toEqual([
      software.app.length,
      software.android.length,
    ]);
    const names = queryAll<HTMLElement>(
      mounted?.container ?? document,
      '[data-terms="software"] code',
    );
    expect(names.length).toBe(software.app.length + software.android.length);
    expect(names.filter((name) => name.closest('details:not([open])') === null)).toEqual([]);
  });

  it('credits the brand art plainly as made with an AI image tool, outside the details', async () => {
    // The owner's ruling of 2026-12-08 on #4016.
    await render();
    const brand = creditItems('attribution').filter((item) =>
      [...item.querySelectorAll('a')].some((a) => a.getAttribute('href') === BRAND_ART_URL),
    );
    expect(brand).toHaveLength(1);
    const line = brand[0]?.querySelector('[data-credit="ai-brand-art"]');
    expect(line?.textContent).toBe('Made with an AI image tool and edited by the project.');
    expect(line?.closest('details')).toBeNull();
    expect(brand[0]?.querySelector(':scope > p')?.textContent).toMatch(
      /^Brand illustrations by Matthew Cronin — the original, under CC-BY-4\.0\.$/,
    );
    // No other credit claims it.
    expect(mounted?.container.querySelectorAll('[data-credit="ai-brand-art"]')).toHaveLength(1);
  });
});

describe('when there is nothing the app must credit', () => {
  it('says so, rather than rendering an empty list', async () => {
    const onlyCourtesy = FIXTURE.split('\n').slice(10).join('\n');
    await render(onlyCourtesy);
    expect(creditsFrom(parseAssetManifest(onlyCourtesy)).required).toEqual([]);
    expect(text()).toMatch(/no asset in this (build|app)/i);
  });
});

describe('a manifest the client cannot fully read', () => {
  it('shows the problem instead of quietly crediting fewer people', async () => {
    await render(`nonsense\n${FIXTURE}`);
    expect(text()).toContain('nonsense');
    // And the rest of the manifest is still credited.
    expect(text()).toContain('Ada Lovelace');
  });

  it('shows an attribution-requiring entry whose keys are missing, and says which', async () => {
    // `ASSET006` makes this a red build, so it cannot ship. What it must not
    // do is render as though it were complete, or disappear.
    const missingCreator = FIXTURE.split('\n')
      .filter((line) => !line.startsWith('creator = "Ada'))
      .join('\n');
    await render(missingCreator);
    expect(text()).toContain('apps/web/src/game/models/rider.glb');
    // ⚠️ The **sentence**, not the word: an earlier version asserted only that
    // the page contained "creator", which the rest of the page satisfies on its
    // own, and it stayed green against a `creditsFrom` that reported nothing.
    // Found by mutation.
    expect(text()).toContain('records no creator');
  });
});

describe('what the screen refuses to invent', () => {
  it('renders no link at all for a url that is not a web address', async () => {
    // The other half of `externalLink`'s guard, at the place it matters: the
    // creator is still credited and the licence still named, and there is no
    // `href` carrying a scheme that executes.
    const hostile = FIXTURE.replace(
      'url = "https://example.invalid/rider"',
      'url = "javascript:alert(1)"',
    );
    await render(hostile);
    expect(text()).toContain('Ada Lovelace');
    expect(hrefs().join(' ')).not.toContain('javascript:');
  });

  it('names a creator with no link rather than guessing one', async () => {
    // A row whose `url` is missing is a red build (`ASSET006`), and the screen
    // still has to render *something* honest: the creator, and no link at all.
    const noUrl = FIXTURE.split('\n')
      .filter((line) => !line.startsWith('url = "https://example.invalid'))
      .join('\n');
    await render(noUrl);
    expect(text()).toContain('Ada Lovelace');
    expect(hrefs()).not.toContain('https://example.invalid/rider');
  });

  it('says a modification is unrecorded rather than calling it unmodified', async () => {
    // ⚠️ The two are different claims and only one of them is in the manifest.
    // ADR 0023 D-3 requires `modified = "no"` to be *written down* precisely so
    // that "nothing to declare" and "nobody said" stay distinguishable, and a
    // screen that collapsed them would undo that at the last step.
    const noNote = FIXTURE.split('\n')
      .filter((line) => !line.startsWith('modified = "merged'))
      .join('\n');
    await render(noNote);
    // The whole sentence: the CC0 row below it says "Used unmodified.", which
    // is the claim this one must not be collapsed into.
    expect(text()).toContain('Whether this app changed it is not recorded.');
  });

  it('names a licence it ships no text of this creator’s for, without linking one', async () => {
    const mit = [
      '[[asset]]',
      'path = "apps/mobile/android/app/src/main/res/drawable/splash.png"',
      'source = "the Capacitor Android template"',
      'licence = "MIT"',
      'read = "2026-09-16"',
      'sha256 = "cc"',
      'creator = "Ionic"',
      'url = "https://github.com/ionic-team/capacitor"',
      'modified = "no"',
    ].join('\n');
    await render(mit);
    expect(text()).toContain('MIT');
    expect(hrefs()).toContain('https://github.com/ionic-team/capacitor');
    // And not under the courtesy sentence: nobody here has said what MIT asks.
    expect(sectionOf('apps/mobile/android/app/src/main/res/drawable/splash.png')).toBe(
      'unclassified',
    );
  });

  it('says so when nothing at all came from outside this project', async () => {
    const onlyOurs = [
      '[[asset]]',
      'path = "packages/fit/fixtures/corpus/header-only.fit"',
      'source = "This repository, #107"',
      'licence = "Apache-2.0"',
      'read = "2026-09-16"',
      'sha256 = "dd"',
    ].join('\n');
    await render(onlyOurs);
    expect(text()).toContain('Nothing else in this build');
  });
});

describe('the manifest ships with the build', () => {
  beforeEach(() => {
    const refuse = (name: string) => {
      return (): never => {
        throw new Error(`the credits screen must not reach the network — it called ${name}`);
      };
    };
    // Replaced by throwers rather than recorders, for `plan-no-network.test.tsx`'s
    // reason: a count is zero both when nothing was requested and when the
    // request went somewhere the recorder cannot see.
    vi.stubGlobal('fetch', refuse('fetch'));
    vi.stubGlobal('XMLHttpRequest', refuse('XMLHttpRequest'));
    vi.stubGlobal('WebSocket', refuse('WebSocket'));
    vi.stubGlobal('EventSource', refuse('EventSource'));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders the real credits with every network primitive refusing', async () => {
    // #358's second criterion. A screen that fetched the manifest would also
    // be a screen that shows nothing inside the Android shell's file:// origin.
    await render();
    expect(text()).toContain('Kenney');
    // #664: and the software list, which is inlined for the same reason.
    expect(text()).toContain('maplibre-gl');
  });
});

/**
 * A notices document's contents, as `check-third-party-notices.mjs` writes
 * them: one app package, one native library, and a project line that is not
 * a package of its own.
 */
const NOTICES = [
  'THIRD-PARTY SOFTWARE IN ON YOUR LEFT',
  '',
  'Part 1 — in the app (2 packages)',
  '  dexie 4.4.6 — Apache-2.0',
  '  lucide-react 1.48.0 — ISC',
  '',
  'Part 2 — in the Android app only (1 libraries)',
  '  org.jetbrains.kotlin:kotlin-stdlib:2.2.20 — Apache-2.0',
  '',
  '  Built into the Android app from source:',
  '  :capacitor-android — built from @capacitor/android, noticed in part 1',
  '',
  'Part 3 — files copied out of a package into the build',
  '  pose/vision_wasm_module_internal.wasm — from @mediapipe/tasks-vision 1.0.1 (x)',
  '',
].join('\n');

function software(): string {
  return mounted?.container.querySelector('[data-terms="software"]')?.textContent ?? '';
}

describe('the software this app includes — #664', () => {
  it('lists a named package from the notices, with its version and licence', async () => {
    // ⚠️ The fixture is what makes this a test: a section that rendered
    // nothing would satisfy "every package appears" over an empty list, which
    // is `CreditsView.test.tsx`'s own reason for its CC-BY fixture.
    await render(undefined, NOTICES);
    expect(software()).toContain('dexie 4.4.6, under Apache-2.0');
    expect(software()).toContain('lucide-react 1.48.0, under ISC');
  });

  it('lists the native libraries apart, under their own heading', async () => {
    await render(undefined, NOTICES);
    const headings = queryAll(mounted?.container ?? document, '[data-terms="software"] h3').map(
      (heading) => heading.textContent,
    );
    expect(headings).toEqual(['In the app', 'In the Android app only']);
    expect(software()).toContain('org.jetbrains.kotlin:kotlin-stdlib 2.2.20, under Apache-2.0');
    // A project is built from a package already listed; it is not one itself.
    expect(software()).not.toContain(':capacitor-android');
  });

  it('does not link the notices document away from the app — the Android shell trap', async () => {
    // A `target="_blank"` link to it loaded the `.txt` over the app inside the
    // Android WebView, and back then left the app: `notices-document.ts` says
    // why. The document is shown on this screen instead; the file itself is
    // still served at the URL, for a browser and the demo page.
    await render(undefined, NOTICES);
    expect(hrefs()).not.toContain(THIRD_PARTY_NOTICES_URL);
    expect(THIRD_PARTY_NOTICES_URL).toBe('./licences/third-party.txt');
  });

  it('says the list may be incomplete when the notices cannot be read, rather than rendering nothing', async () => {
    await render(undefined, 'not a notices document');
    expect(software()).toContain('This list may be incomplete');
  });

  it('says so when a part is shorter than it declares', async () => {
    await render(undefined, NOTICES.replace('  lucide-react 1.48.0 — ISC\n', ''));
    expect(software()).toContain('says it has 2 entries and 1 could be read');
  });

  it('renders the real notices with nothing it could not read', async () => {
    // The gate over the shipped list: every package the generator wrote
    // reaches the screen. The generator is what makes the list complete;
    // `check:notices` is what keeps the committed contents its output.
    const real = parseNotices(THIRD_PARTY_CONTENTS_SOURCE);
    expect(real.problems).toEqual([]);
    expect(real.app.length).toBeGreaterThan(20);
    expect(real.android.length).toBeGreaterThan(20);
    await render();
    for (const item of [...real.app, ...real.android]) {
      expect(software()).toContain(`${item.name} ${item.version}, under ${item.licence}`);
    }
    expect(software()).not.toContain('This list may be incomplete');
  });
});

/**
 * A whole notices document, standing in for the committed one: the
 * Lucide/Feather case, an ISC manifest whose LICENSE also carries MIT.
 */
const DOCUMENT = [
  'THIRD-PARTY SOFTWARE IN ON YOUR LEFT',
  '',
  '========================================================================',
  'lucide-react 1.48.0 — ISC',
  '',
  'ISC License',
  '',
  'The MIT License (MIT) (for portions derived from Feather)',
  'Copyright (c) 2013-2023 Cole Bemis',
].join('\n');

function showNotices(): HTMLElement {
  const summary = queryAll<HTMLElement>(
    mounted?.container ?? document,
    '[data-terms="software"] details > summary',
  ).find((candidate) => candidate.textContent === 'Read the full notices');
  if (summary === undefined) {
    throw new Error('Credits has no "Read the full notices" disclosure');
  }
  return summary;
}

function isOpen(): boolean {
  return (showNotices().parentElement as HTMLDetailsElement).open;
}

function shownDocument(): string | undefined {
  return (
    mounted?.container.querySelector('[data-terms="software"] [data-notices-document]')
      ?.textContent ?? undefined
  );
}

async function renderWithDocument(load: () => Promise<string>): Promise<Mounted> {
  const result = await mount(<CreditsView notices={NOTICES} noticesDocument={load} />);
  mounted = result;
  return result;
}

describe('the full notices, read inside the app — #664', () => {
  it('shows nothing of the document until a rider asks, and reads nothing either', async () => {
    const load = vi.fn(() => Promise.resolve(DOCUMENT));
    await renderWithDocument(load);
    expect(shownDocument()).toBeUndefined();
    expect(load).not.toHaveBeenCalled();
    expect(isOpen()).toBe(false);
  });

  it('renders the whole document on the screen when the disclosure is opened, by keyboard', async () => {
    await renderWithDocument(() => Promise.resolve(DOCUMENT));
    await activateWithKeyboard(showNotices());
    await settle();
    expect(isOpen()).toBe(true);
    // Verbatim, both halves of the Lucide/Feather licence.
    expect(shownDocument()).toBe(DOCUMENT);
    expect(shownDocument()).toContain('Cole Bemis');
  });

  it('hides it when closed, and shows it again without a second read', async () => {
    const load = vi.fn(() => Promise.resolve(DOCUMENT));
    await renderWithDocument(load);
    await activateWithKeyboard(showNotices());
    await settle();
    await activateWithKeyboard(showNotices());
    await settle();
    expect(shownDocument()).toBeUndefined();
    expect(isOpen()).toBe(false);
    await activateWithKeyboard(showNotices());
    await settle();
    expect(shownDocument()).toBe(DOCUMENT);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('says it is reading while the document loads', async () => {
    await renderWithDocument(() => new Promise<string>(() => undefined));
    await activateWithKeyboard(showNotices());
    await settle();
    expect(software()).toContain('Reading the notices this app carries.');
    expect(shownDocument()).toBeUndefined();
  });

  it('says so when the document cannot be read, rather than showing an empty block', async () => {
    await renderWithDocument(() => Promise.reject(new Error('chunk failed')));
    await activateWithKeyboard(showNotices());
    await settle();
    expect(software()).toContain('could not be read just now');
    expect(shownDocument()).toBeUndefined();
    expect(software()).not.toContain('Reading the notices this app carries.');
  });

  it('shows the real committed document by default', async () => {
    // Read back through the screen's own default, not a fixture: the screen a
    // rider opens renders what `check:notices` holds.
    const committed = await noticesDocument.loadNoticesDocument();
    // #1939: watched, not replaced, so the test can wait for the read the
    // screen started rather than for a number of event-loop turns.
    const reads = vi.spyOn(noticesDocument, 'loadNoticesDocument');
    mounted = await mount(<CreditsView />);
    await activateWithKeyboard(showNotices());
    expect(reads).toHaveBeenCalledTimes(1);
    await readsSettled(reads);
    expect(shownDocument()).toBe(committed);
    expect(shownDocument()).toMatch(/^THIRD-PARTY SOFTWARE IN ON YOUR LEFT/);
  });
});

describe('the road-map engine’s licence texts, read inside the app — #2734', () => {
  const summary = (): HTMLElement => {
    const found = queryAll<HTMLElement>(
      mounted?.container ?? document,
      '[data-terms="software"] details > summary',
    ).find((candidate) => candidate.textContent === 'Read the road-map engine’s licence texts');
    if (found === undefined) throw new Error('Credits has no engine licence-texts disclosure');
    return found;
  };
  const shown = (): string | undefined =>
    mounted?.container.querySelector('[data-routing-notices-document]')?.textContent ?? undefined;

  it('reads nothing until a rider asks, then shows the texts the notices name', async () => {
    const load = vi.fn(() => Promise.resolve('Boost Software License fixture'));
    mounted = await mount(<CreditsView notices={NOTICES} routingNoticesDocument={load} />);
    expect(load).not.toHaveBeenCalled();
    await activateWithKeyboard(summary());
    await settle();
    expect(shown()).toBe('Boost Software License fixture');
    // The full notices are a disclosure of their own, still unread.
    expect(shownDocument()).toBeUndefined();
  });

  it('says so when they cannot be read, offline before they were ever downloaded', async () => {
    mounted = await mount(
      <CreditsView
        notices={NOTICES}
        routingNoticesDocument={() => Promise.reject(new Error('chunk failed'))}
      />,
    );
    await activateWithKeyboard(summary());
    await settle();
    expect(software()).toContain('fetched from the network when you open them');
    expect(shown()).toBeUndefined();
  });

  it('shows the real committed texts by default, every one the notices list', async () => {
    const committed = await noticesDocument.loadRoutingNoticesDocument();
    const reads = vi.spyOn(noticesDocument, 'loadRoutingNoticesDocument');
    mounted = await mount(<CreditsView />);
    await activateWithKeyboard(summary());
    expect(reads).toHaveBeenCalledTimes(1);
    await readsSettled(reads);
    expect(shown()).toBe(committed);
    expect(shown()).toContain('Boost Software License - Version 1.0');
  });
});

describe('the pose library’s licence texts, read inside the app — #4777', () => {
  const summary = (): HTMLElement => {
    const found = queryAll<HTMLElement>(
      mounted?.container ?? document,
      '[data-terms="software"] details > summary',
    ).find((candidate) => candidate.textContent === 'Read the pose library’s licence texts');
    if (found === undefined)
      throw new Error('Credits has no pose library licence-texts disclosure');
    return found;
  };
  const shown = (): string | undefined =>
    mounted?.container.querySelector('[data-pose-notices-document]')?.textContent ?? undefined;
  const engineShown = (): string | undefined =>
    mounted?.container.querySelector('[data-routing-notices-document]')?.textContent ?? undefined;

  it('reads nothing until a rider asks, then shows the texts the notices name', async () => {
    const load = vi.fn(() => Promise.resolve('Pose library NOTICE fixture'));
    const engine = vi.fn(() => Promise.resolve('Boost Software License fixture'));
    mounted = await mount(
      <CreditsView notices={NOTICES} poseNoticesDocument={load} routingNoticesDocument={engine} />,
    );
    expect(load).not.toHaveBeenCalled();
    await activateWithKeyboard(summary());
    await settle();
    expect(load).toHaveBeenCalledTimes(1);
    expect(shown()).toBe('Pose library NOTICE fixture');
    // The full notices and the engine's texts are disclosures of their own, still unread.
    expect(shownDocument()).toBeUndefined();
    expect(engine).not.toHaveBeenCalled();
    expect(engineShown()).toBeUndefined();
  });

  it('says so when they cannot be read, offline before they were ever downloaded', async () => {
    mounted = await mount(
      <CreditsView
        notices={NOTICES}
        poseNoticesDocument={() => Promise.reject(new Error('chunk failed'))}
      />,
    );
    await activateWithKeyboard(summary());
    await settle();
    expect(software()).toContain(
      'The pose library’s licence texts could not be read just now. In a browser they are fetched from the network when you open them.',
    );
    expect(shown()).toBeUndefined();
    expect(software()).not.toContain('Reading the pose library’s licence texts.');
  });

  // #4612: the owner's words, and true only while the pose worker's fence is
  // there: `browser/pose.browser.spec.ts` and its control hold that.
  it('says just above them that the usage figures their privacy notice speaks of are not sent', async () => {
    mounted = await mount(<CreditsView notices={NOTICES} />);
    const above = summary().closest('details')?.previousElementSibling;
    expect(above?.tagName).toBe('P');
    expect(above?.textContent.replace(/\s+/g, ' ').trim()).toBe(
      'The pose library’s texts include its own privacy notice, which says it sends usage figures to Google. In this app it does not: that request is blocked.',
    );
  });

  // The notice the sentence speaks of is in the texts it stands over.
  it('stands over texts that do hold that privacy notice', async () => {
    expect(await noticesDocument.loadPoseNoticesDocument()).toContain(
      'MediaPipe Tasks Privacy Notice',
    );
  });

  it('shows the real committed texts by default, which are the pose library’s and not the engine’s', async () => {
    const committed = await noticesDocument.loadPoseNoticesDocument();
    const reads = vi.spyOn(noticesDocument, 'loadPoseNoticesDocument');
    mounted = await mount(<CreditsView />);
    await activateWithKeyboard(summary());
    expect(reads).toHaveBeenCalledTimes(1);
    await readsSettled(reads);
    expect(shown()).toBe(committed);
    expect(shown()).toMatch(
      /^THIRD-PARTY NOTICES IN ON YOUR LEFT: THE LICENCE TEXTS OF ONE PACKAGE/,
    );
    expect(shown()).toContain('\nName: @mediapipe/tasks-vision\n');
    // Told from the engine's by what each document is, not by a licence only
    // one of them holds: both are the texts of everything compiled into a runtime.
    expect(shown()).not.toBe(await noticesDocument.loadRoutingNoticesDocument());
  });
});

describe('the map data — #1552, ADR 0054 D-3.6', () => {
  const mapData = (): Element | null =>
    mounted?.container.querySelector('[data-terms="map-data"]') ?? null;

  it('names OpenStreetMap contributors, the ODbL 1.0 with its URL, and ODbL §4.3 a’s sentence', async () => {
    await render();
    const section = mapData();
    expect(section?.querySelector('h2')?.textContent).toBe('Map data');
    const words = (section?.textContent ?? '').replace(/\s+/g, ' ');
    expect(words).toContain('© OpenStreetMap contributors');
    expect(words).toContain('Open Database License 1.0');
    // Said only of what is true today: the realistic world draws no town from
    // map data until #1540, so the screen does not claim it.
    expect(words).not.toContain('towns');
    expect(words).toContain(
      'Contains information from OpenStreetMap, which is made available here under the Open Database License (ODbL).',
    );
    const licence = section?.querySelector<HTMLAnchorElement>(
      'a[href="https://opendatacommons.org/licenses/odbl/1-0/"]',
    );
    expect(licence?.textContent).toBe('Open Database License 1.0');
    expect(licence?.getAttribute('target')).toBe('_blank');
    expect(licence?.getAttribute('rel') ?? '').toContain('noreferrer');
  });

  it('credits ESA WorldCover in the words ADR 0032 records, linking CC BY 4.0 — #1975', async () => {
    await render();
    const credit = mapData()?.querySelector('[data-credit="worldcover"]');
    const words = (credit?.textContent ?? '').replace(/\s+/g, ' ');
    expect(words).toContain(
      '© ESA WorldCover project 2020 / Contains modified Copernicus Sentinel data (2020) ' +
        'processed by ESA WorldCover consortium',
    );
    const licence = credit?.querySelector<HTMLAnchorElement>(
      'a[href="https://creativecommons.org/licenses/by/4.0/"]',
    );
    expect(licence?.textContent).toBe('Creative Commons Attribution 4.0 licence');
    expect(licence?.getAttribute('target')).toBe('_blank');
    expect(licence?.getAttribute('rel') ?? '').toContain('noreferrer');
  });

  it('names the terrain’s sources: Mapterhorn and its list, the USGS, Canada and Copernicus — #2013', async () => {
    await render();
    const credit = mapData()?.querySelector('[data-credit="terrain"]');
    const words = (credit?.textContent ?? '').replace(/\s+/g, ' ');
    expect(words).toContain('© Mapterhorn');
    expect(words).toContain(
      'U.S. Geological Survey’s 3D Elevation Program, which is in the public domain',
    );
    expect(words).toContain('Natural Resources Canada');
    // The licence's own attribution statement, word for word.
    expect(words).toContain(
      'Contains information licensed under the Open Government Licence – Canada.',
    );
    // The notice Copernicus asks for with adapted data, word for word (ADR 0010 D-5).
    expect(words).toContain(
      'produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved',
    );
    const list = credit?.querySelector<HTMLAnchorElement>(
      'a[href="https://mapterhorn.com/attribution"]',
    );
    expect(list?.textContent).toBe('Mapterhorn’s terrain tiles');
    const licence = credit?.querySelector<HTMLAnchorElement>(
      'a[href="https://open.canada.ca/en/open-government-licence-canada"]',
    );
    expect(licence?.textContent).toBe('Open Government Licence – Canada');
    for (const link of [list, licence]) {
      expect(link?.getAttribute('target')).toBe('_blank');
      expect(link?.getAttribute('rel') ?? '').toContain('noreferrer');
    }
  });

  it('links the same ODbL URL, and credits in the same words, as an exported course', () => {
    expect(ODBL_LICENCE_URL).toBe(FIT_ODBL_LICENCE_URL);
    expect(OSM_ATTRIBUTION).toBe(FIT_OSM_ATTRIBUTION);
  });

  it('is there whatever the asset manifest holds, because it is not an asset', async () => {
    await render(FIXTURE);
    expect(mapData()?.textContent ?? '').toContain('© OpenStreetMap contributors');
  });

  it('says the app ships the circuits’ files under ODbL 1.0, and reads their notice in place — #2293', async () => {
    const committed = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '../game/circuits/data/LICENCE-ODbL.txt'),
      'utf8',
    );
    // The screen's own loader, watched (#3120): its read is awaited, not counted.
    const reads = vi.fn(loadCircuitsNotice);
    mounted = await mount(<CreditsView circuitsNotice={reads} />);
    const credit = mapData()?.querySelector('[data-credit="circuits"]');
    const words = (credit?.textContent ?? '').replace(/\s+/g, ' ');
    expect(words).toContain('built-in lap-race circuits');
    expect(words).toContain('Open Database License 1.0');
    expect(words).toContain('USGS 3D Elevation Program');
    const summary = queryAll<HTMLElement>(mapData() ?? document, 'details > summary').find(
      (candidate) => candidate.textContent === 'Read the circuits’ licence notice',
    );
    expect(summary).toBeDefined();
    if (summary === undefined) return;
    await activateWithKeyboard(summary);
    expect(reads).toHaveBeenCalledTimes(1);
    await readsSettled(reads);
    // Read back through the screen's own loader: the shipped copy, which is
    // the notice beside the files, byte for byte.
    expect(mapData()?.querySelector('[data-circuits-notice]')?.textContent).toBe(committed);
  });

  it('says the app ships the Delivery levels’ files under ODbL 1.0, and reads their notice in place — #2362', async () => {
    const committed = readFileSync(
      join(
        dirname(fileURLToPath(import.meta.url)),
        '../game/delivery/levels/data/LICENCE-ODbL.txt',
      ),
      'utf8',
    );
    // #3120: the screen's own loader, watched. Fifty turns of `settle()` were
    // what this waited for before, and on a loaded runner the loader's
    // dynamic `import()` -- a round trip to Vitest's main process -- took
    // longer than fifty turns (merge-queue run 45328402385: the notice
    // `undefined` 129 ms into the case). Its read is awaited, not counted.
    const reads = vi.fn(loadLevelsNotice);
    mounted = await mount(<CreditsView levelsNotice={reads} />);
    const words = (mapData()?.querySelector('[data-credit="levels"]')?.textContent ?? '').replace(
      /\s+/g,
      ' ',
    );
    expect(words).toContain('built-in Delivery levels');
    expect(words).toContain('building footprints');
    expect(words).toContain('Open Database License 1.0');
    const summary = queryAll<HTMLElement>(mapData() ?? document, 'details > summary').find(
      (candidate) => candidate.textContent === 'Read the Delivery levels’ licence notice',
    );
    if (summary === undefined) throw new Error('no levels notice disclosure');
    await activateWithKeyboard(summary);
    expect(reads).toHaveBeenCalledTimes(1);
    await readsSettled(reads);
    // Through the screen's own loader: the notice beside the level files, byte for byte.
    expect(mapData()?.querySelector('[data-levels-notice]')?.textContent).toBe(committed);
    expect(committed).toContain('apps/web/src/game/delivery/levels/data/');
  });

  it.each([
    [
      'circuits',
      'circuits',
      '../game/circuits/data/LICENCE-ODbL.txt',
      'Read the circuits’ licence notice',
    ],
    [
      'Delivery levels',
      'levels',
      '../game/delivery/levels/data/LICENCE-ODbL.txt',
      'Read the Delivery levels’ licence notice',
    ],
    [
      'preset routes',
      'presets',
      '../game/presets/data/LICENCE-ODbL.txt',
      'Read the preset routes’ licence notice',
    ],
    [
      'planting',
      'planting',
      '../game/composed/data/LICENCE-ODbL.txt',
      'Read the planting’s licence notice',
    ],
    [
      'stored light',
      'light',
      '../../public/licences/light-ODbL.txt',
      'Read the stored light’s licence notice',
    ],
  ])(
    'reads the %s notice through the screen’s default loader, which is what ships — #2293 #2362 #3120 #4335 #4846',
    async (_name, key, file, label) => {
      const committed = readFileSync(join(dirname(fileURLToPath(import.meta.url)), file), 'utf8');
      // No loader prop: the default is what a rider gets, so a swapped default must go red.
      mounted = await mount(<CreditsView />);
      const summary = queryAll<HTMLElement>(mapData() ?? document, 'details > summary').find(
        (candidate) => candidate.textContent === label,
      );
      if (summary === undefined) throw new Error(`no ${key} notice disclosure`);
      await activateWithKeyboard(summary);
      await vi.waitFor(() => {
        expect(mapData()?.querySelector(`[data-${key}-notice]`)?.textContent).toBe(committed);
      });
    },
  );

  it('says the app ships the preset routes’ files under ODbL 1.0, credits USGS 3DEP, and reads their notice in place — #4335', async () => {
    const committed = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '../game/presets/data/LICENCE-ODbL.txt'),
      'utf8',
    );
    const reads = vi.fn(loadPresetsNotice);
    mounted = await mount(<CreditsView presetsNotice={reads} />);
    const words = (mapData()?.querySelector('[data-credit="presets"]')?.textContent ?? '').replace(
      /\s+/g,
      ' ',
    );
    expect(words).toContain('built-in preset routes');
    expect(words).toContain('Open Database License 1.0');
    expect(words).toContain('USGS 3D Elevation Program');
    const summary = queryAll<HTMLElement>(mapData() ?? document, 'details > summary').find(
      (candidate) => candidate.textContent === 'Read the preset routes’ licence notice',
    );
    if (summary === undefined) throw new Error('no presets notice disclosure');
    await activateWithKeyboard(summary);
    expect(reads).toHaveBeenCalledTimes(1);
    await readsSettled(reads);
    // Through the screen's own loader: the notice beside the preset files, byte for byte.
    expect(mapData()?.querySelector('[data-presets-notice]')?.textContent).toBe(committed);
    expect(committed).toContain('apps/web/src/game/presets/data');
  });

  it('says the planting and the stored light beside the routes are under ODbL 1.0, in the owner’s own words, after the presets — #4846', async () => {
    mounted = await mount(<CreditsView />);
    const credit = mapData()?.querySelector('[data-credit="beside-routes"]');
    // ⚠️ Approved word for word, 2026-12-25: a change here is the owner's to make.
    expect(credit?.textContent).toBe(
      'The planting and the stored light beside some built-in routes were made with OpenStreetMap’s map, so those files are made available under the Open Database License 1.0 too.',
    );
    const link = credit?.querySelector('a');
    expect(link?.textContent).toBe('Open Database License 1.0');
    expect(link?.getAttribute('href')).toBe('https://opendatacommons.org/licenses/odbl/1-0/');
    const credits = queryAll<HTMLElement>(mapData() ?? document, '[data-credit]').map(
      (each) => each.dataset['credit'],
    );
    expect(credits.indexOf('beside-routes')).toBe(credits.indexOf('presets') + 1);
  });

  it('says so when the planting’s or the stored light’s notice cannot be read — #4846', async () => {
    const fails = () => Promise.reject(new Error('chunk failed'));
    mounted = await mount(<CreditsView compositionsNotice={fails} lightNotice={fails} />);
    for (const which of ['planting', 'stored light']) {
      const summary = queryAll<HTMLElement>(mapData() ?? document, 'details > summary').find(
        (candidate) => candidate.textContent === `Read the ${which}’s licence notice`,
      );
      if (summary === undefined) throw new Error(`no ${which} notice disclosure`);
      await activateWithKeyboard(summary);
      await settle();
      expect(mapData()?.textContent).toContain(
        `The ${which}’s licence notice could not be read just now.`,
      );
    }
    expect(mapData()?.querySelector('[data-planting-notice], [data-light-notice]')).toBeNull();
  });

  it('says so when the circuits’ notice cannot be read — #2293', async () => {
    mounted = await mount(
      <CreditsView circuitsNotice={() => Promise.reject(new Error('chunk failed'))} />,
    );
    const summary = queryAll<HTMLElement>(mapData() ?? document, 'details > summary').find(
      (candidate) => candidate.textContent === 'Read the circuits’ licence notice',
    );
    if (summary === undefined) throw new Error('no circuits notice disclosure');
    await activateWithKeyboard(summary);
    await settle();
    expect(mapData()?.textContent).toContain('could not be read just now');
    expect(mapData()?.querySelector('[data-circuits-notice]')).toBeNull();
  });
});

/** The licence-copy section's disclosure for one licence — #1744. */
function readLicence(licence: string): HTMLElement {
  const summary = queryAll<HTMLElement>(
    mounted?.container ?? document,
    '[data-terms="licence-copy"] > details > summary',
  ).find((candidate) => candidate.textContent === `Read the ${licence} licence`);
  if (summary === undefined) {
    throw new Error(`Credits has no "Read the ${licence} licence" disclosure`);
  }
  return summary;
}

function shownLicence(licence: string): string | undefined {
  return (
    mounted?.container.querySelector(`[data-terms="licence-copy"] [data-licence-text="${licence}"]`)
      ?.textContent ?? undefined
  );
}

function licenceCopySection(): string {
  return mounted?.container.querySelector('[data-terms="licence-copy"]')?.textContent ?? '';
}

describe('the licence texts this app ships, read inside the app — #1744', () => {
  it('shows nothing and reads nothing until a rider opens one', async () => {
    const load = vi.fn((licence: string) => Promise.resolve(`text of ${licence}`));
    mounted = await mount(<CreditsView notices={NOTICES} licenceText={load} />);
    expect(licenceSummaries()).toEqual([
      'Read the Apache-2.0 licence',
      'Read the OFL-1.1 licence',
      'Read the MIT licence',
    ]);
    expect(shownLicence('Apache-2.0')).toBeUndefined();
    expect(load).not.toHaveBeenCalled();
  });

  it('renders the text of the licence opened, by keyboard, and only that one', async () => {
    const load = vi.fn((licence: string) => Promise.resolve(`text of ${licence}`));
    mounted = await mount(<CreditsView notices={NOTICES} licenceText={load} />);
    await activateWithKeyboard(readLicence('OFL-1.1'));
    await settle();
    expect((readLicence('OFL-1.1').parentElement as HTMLDetailsElement).open).toBe(true);
    expect(shownLicence('OFL-1.1')).toBe('text of OFL-1.1');
    expect(shownLicence('Apache-2.0')).toBeUndefined();
    expect(load.mock.calls).toEqual([['OFL-1.1']]);
  });

  it('says so when a licence text cannot be read, rather than showing an empty block', async () => {
    mounted = await mount(
      <CreditsView
        notices={NOTICES}
        licenceText={() => Promise.reject(new Error('chunk failed'))}
      />,
    );
    await activateWithKeyboard(readLicence('Apache-2.0'));
    await settle();
    expect(licenceCopySection()).toContain(
      'The Apache-2.0 licence this app carries could not be read just now.',
    );
    expect(shownLicence('Apache-2.0')).toBeUndefined();
  });

  it('shows the real shipped texts by default', async () => {
    // Read back through the screen's own default, not a fixture.
    const apache = await licenceDocuments.loadShippedLicence('Apache-2.0');
    const ofl = await licenceDocuments.loadShippedLicence('OFL-1.1');
    // #1939: watched, not replaced — the test waits for the reads the screen
    // started, not for a number of event-loop turns.
    const reads = vi.spyOn(licenceDocuments, 'loadShippedLicence');
    mounted = await mount(<CreditsView />);
    await activateWithKeyboard(readLicence('Apache-2.0'));
    await activateWithKeyboard(readLicence('OFL-1.1'));
    expect(reads.mock.calls).toEqual([['Apache-2.0'], ['OFL-1.1']]);
    await readsSettled(reads);
    expect(shownLicence('Apache-2.0')).toBe(apache);
    expect(shownLicence('Apache-2.0')).toMatch(/^\s*Apache License\s+Version 2\.0, January 2004/);
    expect(shownLicence('OFL-1.1')).toBe(ofl);
    expect(shownLicence('OFL-1.1')).toContain('SIL OPEN FONT LICENSE');
  });
});
