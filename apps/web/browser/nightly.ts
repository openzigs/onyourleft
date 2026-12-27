// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Which browser-gate checks run NIGHTLY rather than before every merge —
 * #866, and the owner's ruling of 2026-09-29.
 *
 * ⚠️ **A nightly check cannot block a merge.** `main` requires one status
 * check, `Repository rules` (docs/agents/ci.md §4c), and the nightly workflow
 * (`.github/workflows/nightly.yml`) reports under another. A break in anything
 * listed here is found the next morning, by an issue the nightly run opens,
 * and not before the merge that caused it. The owner accepted that trade for
 * checks that are NOT safety gates, and only for those.
 *
 * So the list is REVIEWED, and `nightly-split.test.ts` holds it both ways: a
 * describe tagged {@link NIGHTLY} that is not listed here is a red build, and
 * so is an entry here that no describe carries. Moving a check out of the
 * required job is therefore an edit to this file, with a reason a reviewer
 * reads — never a tag added in passing to a spec.
 *
 * What may NOT be listed, whatever it costs (#866): anything that gates
 * trainer control; privacy (no network, no picture, masking, scoping,
 * erasure); licences and notices; accessibility and layout; the wiring gate —
 * with the owner's exceptions, named below: #1076's of 2026-10-03 and
 * #1137's of 2026-10-05. Any further exception is the owner's ruling,
 * recorded here and in docs/agents/ci.md §4c.
 * Nine of the fifteen describes below draw the REALISTIC world, which is a rung
 * a rider chooses in Settings and is off by default (ADR 0026 D-3), or
 * measure the owner's instruments for it. The other six are the DEFAULT
 * world, every rider's, and each is an owner's exception. One is #1076's: the
 * reflow walk's DARK palette, which the owner moved on 2026-10-03 with its
 * light twin kept required — so layout stays a required gate, in the palette
 * every rider starts in, and what moved is the repeat of it in the other.
 *
 * The other five are #1137's (the owner's ruling of 2026-10-05, to bring the
 * required job 180 s clear of its stop on the EPYC 7763): four LAYOUT and
 * MOTION checks of the default world, in five describes — #941's card-shape
 * margins, #1072's card carry, #945's cross-fade and #1014's two-column
 * sections. Each entry names the required test that still holds the
 * accessibility or safety half of its claim; where a describe held both, it
 * was SPLIT and only the appearance half is tagged — reduced motion, focus, a
 * 44 × 44 target, an `aria-hidden` drawing and every
 * ride-route case of #945 stay required.
 */

/**
 * The Playwright tag. `playwright.config.ts` §`projects` runs every test that
 * carries it in the `nightly` project and in no other, and every test that
 * does not in `chromium` or `game` and not in `nightly`, so each test is in
 * exactly one of the two runs by construction.
 */
export const NIGHTLY = '@nightly';

/** One describe moved out of the required job. */
export interface NightlyCheck {
  /** The spec file, relative to `apps/web/browser/`. */
  readonly spec: string;
  /** The describe's title, exactly. */
  readonly describe: string;
  /**
   * What it cost, measured on the runner — the load it pays for, since its
   * cases read one shared load and take milliseconds each. Run 36634388848
   * (`main` at 6bd316f, AMD EPYC 9V45), except the two realistic loads, which
   * are #870's (R2) run 36651030916 (#879 at b79879e) — about 10 s more
   * each than #866's own nightly run 36646905533 read them (91 s and 72 s).
   */
  readonly seconds: string;
  /** Why it is not a safety gate. */
  readonly why: string;
}

export const NIGHTLY_CHECKS: readonly NightlyCheck[] = [
  {
    spec: 'game.browser.spec.ts',
    describe: 'scenery the camera passes is not cut by the near plane — #545',
    seconds:
      'since #1947 the `?realistic&town` load, 151 s on the AMD EPYC 7763, shared with the mapped town’s cases below',
    why:
      'what the realistic world draws near the camera. The stylised world has no near-field ' +
      'case here, and `near-field.test.ts` (nightly too) is the arithmetic.',
  },
  {
    spec: 'game.browser.spec.ts',
    describe: 'the realistic world — ADR 0026',
    seconds:
      '169–170 s on the AMD EPYC 7763: the `?realistic` load (#866, measured on #1947); since #1947 its mapped town’s cases read the `?realistic&town` load above; from #2663 to #4736 one phase more, the world arriving mid-ride on two fresh views (17.8 s of a 113 s load on a runner, run 43769479841; 23 s to 24 s on the 7763 by #4736), which #4736 took out: its case reads the first frames of the two views the `?realistic&town` load already builds for #4709',
    why:
      'how the opt-in realistic world looks and what it costs. The DEFAULT world’s halves of ' +
      'its cases — #501’s shader compile and D-7’s "fetches none of the realistic set" — are ' +
      'NOT here: since #878’s review they are a required describe on the plain load, and ' +
      '`nightly-split.test.ts` refuses a nightly describe that reads it. What this describe ' +
      'still holds that is not purely appearance, disclosed so a reviewer need not open it: ' +
      '(1) D-7’s fallback — a realistic rung with no files draws the stylised world and says ' +
      'so; (2) #369, the realistic rider’s legs follow the cranks, the cadence rule the ' +
      'stylised rider’s #349 case keeps required; (3) ⚠️ the realistic road’s gradient ' +
      'CONTRAST after the light and AgX (#242, #425), an accessibility claim about a world a ' +
      'rider can choose in Settings (#475). Keeping (3) required means paying the whole ' +
      '`?realistic` load in the required job, which is the cost #866 exists to remove; it is ' +
      'moved pending the owner’s explicit acknowledgement (#878’s review). The stylised ' +
      'road’s gradient contrast stays required (#242). Since #870 (R2) (3) also holds #628’s ' +
      'floor, 3.5 : 1 with the road’s wear on; the rest of R2 here (#627’s ground, #629’s ' +
      'water, #679’s gantries) is appearance and cost, and so is #1274’s crag on a steep ' +
      'bank, read on #627’s own frame. Since #1541 it also holds the people — realistic only — ' +
      'off the carriageway as DRAWN, with its control; the rule itself is required, in ' +
      '`people.test.ts` through `sceneFrame`, control included. Since #2663 it also holds ' +
      'that a prepared realistic view builds no program in the ride’s first frames, against ' +
      'the same view drawn at once (since #4736 two views built holding the world, as a ' +
      'ride’s is since #4362, on the `?realistic&town` load); that `GameView` prepares it ' +
      'is required, in `realistic-arrival-wiring.test.tsx`.',
  },
  {
    spec: 'game.browser.spec.ts',
    describe: 'the trees’ levels of detail in the realistic world — #617',
    seconds:
      '82 s to 105 s: the `?realistic&trees` load (#1283 added 8 s to 13 s for the scans’ frame, and #1293 took that out again)',
    why:
      'triangle and draw-call budgets and a hand-over with no pop, in the realistic world; ' +
      'since #870, #630’s far-band light and foliage breeze, which are appearance. Since #1283 ' +
      'the trees it measures are the GENERATED ones a ride draws — since #1294 the firs with ' +
      'the broadleaves. Until #1293 the same wooded frame was counted again with every tree ' +
      'a scan; the scanned broadleaves are deleted, and so is that control. Since #4981 also a ' +
      'near tree with the sun behind it against one with the sun on it, on the same load.',
  },
  {
    spec: 'realistic.browser.spec.ts',
    describe: 'the realistic page’s instruments — #616',
    seconds: '36 s: two loads of the owner’s page',
    why:
      'the owner’s measuring instruments (a triangle counter and a layer switch) for the ' +
      'realistic world; `realistic.html` is not a gate and ships in no build.',
  },
  {
    spec: 'realistic-trees.browser.spec.ts',
    describe: 'the realistic page’s tree levers — #1283, #1294',
    seconds: 'two more loads of the owner’s page (three, about 54 s, until #1293)',
    why:
      'the owner’s page’s lever for the generated firs (#1294; #1283’s own lever went ' +
      'with the scanned broadleaves in #1293): that `-generated-conifers` fetches the ' +
      'scanned firs instead, and never both makings of a tree, with each frame’s triangles ' +
      'and draw calls. An instrument of a page that ships in no build; which files the ' +
      'PRODUCT asks for is held in the required suite by `realistic-renderer.test.ts` ' +
      '§"asks for the generated broadleaves".',
  },
  {
    spec: 'realistic-wreath.browser.spec.ts',
    describe: 'the realistic page’s mapped doors’ wreath — #1626',
    seconds: 'two loads of the owner’s page',
    why:
      'the mapped doors’ winter wreath in the REALISTIC world, on the owner’s page in the ' +
      'mixed town: the same draw calls and triangles with it forced off (`-facade-wreath`), ' +
      'so the wreath costs no call. Cost, in a world a rider chooses; what the wreath draws, ' +
      'and that it follows the ride’s holiday, is held in the required suite by ' +
      '`mapped-building-belt.test.ts` §"#1626" and `winter-lights-wiring.test.tsx`.',
  },
  {
    spec: 'realistic-field-life.browser.spec.ts',
    describe: 'the realistic page’s field life, through the view — #3286',
    seconds: 'one more load of the owner’s page, at 320 × 180',
    why:
      'the owner’s page’s `town=pasture` on an October day: that the view hands the frame’s ' +
      'cows, sheep and bales, and the season it was told, to its field-life belt, read off the ' +
      'belt’s own counts. An instrument of a page that ships in no build; the belt, the ' +
      'shapes and the bales’ season are held in the required suite by `field-life.test.ts` ' +
      'and `field-life-belt.test.ts`.',
  },
  {
    spec: 'realistic-town.browser.spec.ts',
    describe: 'the realistic page’s village road — #1559',
    seconds: 'one more load of the owner’s page, about 18 s on a Mac',
    why:
      'the owner’s page’s `route=village`, for validation 0002 AE2: that its hold puts a ' +
      'church, a row of shops, pavements and furniture in the frame it drew. An instrument of ' +
      'a page that ships in no build; the village road itself is held in the required suite ' +
      'by `realistic/route.test.ts` §"the village road".',
  },
  {
    spec: 'realistic-mapped.browser.spec.ts',
    describe: 'the realistic page’s city centre — #1636',
    seconds: 'two more loads of the owner’s page',
    why:
      'the owner’s page’s `town=city`, for #1636’s screenshots: that a city centre’s shop ' +
      'fronts and tower stay inside the page’s 35 calls, and since #1638 that the page ' +
      'publishes a city-centre run where it holds (validation 0002 AE5). An instrument of a ' +
      'page that ships in no build; the shop fronts and the curtain wall are held in the ' +
      'required suite by `city-centre.test.ts`, the belt’s six calls by the same, and the ' +
      'runs by `urban-runs.test.ts`.',
  },
  {
    spec: 'realistic-mapped.browser.spec.ts',
    describe: 'the realistic page’s mapped-blobs lever — #1657',
    seconds: 'two more loads of the owner’s page',
    why:
      'the owner’s page’s `-mapped-blobs` lever, for #1657’s cost and by-eye pairs: that it ' +
      'takes the mapped buildings’ ground blobs out of the frame it drew, and nothing else. ' +
      'An instrument of a page that ships in no build; the blobs themselves are held in the ' +
      'required suite by `mapped-blobs.test.ts`.',
  },
  {
    spec: 'realistic-delivery.browser.spec.ts',
    describe: 'the realistic page’s village frame, delivering — #1815',
    seconds: 'one more load of the owner’s page',
    why:
      'Delivery’s own village ceiling (#1815, DL6b): the decorated village hold with a ' +
      'round’s worst case drawn inside `DELIVERY_VILLAGE_DRAW_CALLS`. Cost, in a world a rider ' +
      'chooses, read off a page that ships in no build. Still required: that an ordinary ' +
      'frame is never held to it (`realistic-budget-village.test.ts`), and the belt’s three ' +
      'calls whatever the count in both worlds’ materials (`delivery.browser.spec.ts`). Since ' +
      '#2453 the same load also reads one house marker and one pick-up point from 100 m in ' +
      'the realistic world; the stylised world’s reading of both is required, in its own describe.',
  },
  {
    spec: 'realistic-lap-race.browser.spec.ts',
    describe: 'the realistic page’s village frame, racing — #1971',
    seconds: 'two more loads of the owner’s page',
    why:
      'the lap race’s own village ceiling (#1971, ADR 0060 D-10.2): the decorated village ' +
      'hold with a race’s worst case drawn inside `LAP_RACE_VILLAGE_DRAW_CALLS`, and the same ' +
      'frame with no race at the frozen 45. Cost, in a world a rider chooses, read off a page ' +
      'that ships in no build. Still required: that a frame carrying no race is never held to ' +
      'it (`realistic-budget-lap-race.test.ts`), that the realistic world draws a race’s bots ' +
      'by #783’s split (`three-renderer.test.ts`), and the belt’s three calls whatever the ' +
      'count in both worlds’ materials (`lap-race.browser.spec.ts`).',
  },
  {
    spec: 'realistic-town.browser.spec.ts',
    describe: 'the realistic page’s holiday decorations — #1624',
    seconds: 'three more loads of the owner’s page',
    why:
      'the decoration belt’s cost in the REALISTIC world, on the owner’s page on Halloween and ' +
      '(#1626) in the winter lights: ' +
      'the frame at or under `REALISTIC_WOODED_DRAW_CALLS`, exactly one call for the belt ' +
      'against `levers=-decorations`, and its triangles inside `REALISTIC_DECORATION_TRIANGLES`. ' +
      'Cost, in a world a rider chooses. Still required: the same one-call delta in the ' +
      'stylised world on the same page (`the realistic page’s holiday decorations, stylised — ' +
      '#1624`), and the belt’s one call, glow and steadiness in `decoration.browser.spec.ts`.',
  },
  {
    spec: 'realistic-town.browser.spec.ts',
    describe: 'the realistic page’s village frame, frozen — #1689',
    seconds: 'one more load of the owner’s page, about 14 s on a Mac',
    why:
      'the owner’s freeze of the realistic village frame (#1689): the decorated village hold ' +
      'drawn in exactly `REALISTIC_VILLAGE_DRAW_CALLS` calls. Cost, in a world a rider ' +
      'chooses, read off a page that ships in no build; the furniture merge it counts is held ' +
      'in the required suite by `realistic-renderer.test.ts` §"the street furniture" and the ' +
      'stylised world’s one call a surface by `game.browser.spec.ts` §"#1536".',
  },
  {
    spec: 'realistic-town.browser.spec.ts',
    describe: 'the realistic page’s village house models — #1566',
    seconds: 'one more load of the owner’s page',
    why:
      'the owner’s page’s `-village-models` lever, for #1566’s cost and by-eye pairs: that ' +
      'the village hold drawn with its houses as their kinds makes more calls than the frozen ' +
      'figure the models hold it to. Cost, in a world a rider chooses, read off a page that ' +
      'ships in no build; the models’ choice, placement and term are held in the required ' +
      'suite by `village-house-belt.test.ts`, and the plots by `settlements-variety.test.ts`.',
  },
  {
    spec: 'realistic.browser.spec.ts',
    describe: 'the route’s own season, in the realistic world — #1623',
    seconds: 'four more loads of the owner’s page, about 60 s on a Mac',
    why:
      'the owner’s page’s `date` and `place`, for #1623’s cost and by-eye pairs: that the ' +
      'route’s autumn and winter change the frame and not its draw calls, triangles or ' +
      'fetched files. The season itself is held in the required suite by ' +
      '`seasonal-nature.test.ts`, `world.test.ts` §"#1623", ' +
      '`mapped-building-belt.test.ts` §"#1623", and the view’s own staging of it by ' +
      '`realistic-textures.test.ts` §"#1623".',
  },
  {
    spec: 'realistic.browser.spec.ts',
    describe: 'the realistic page’s moving cars — #3283',
    seconds: 'one more load of the owner’s page',
    why:
      'the owner’s page’s `-pacer` lever, for #3283’s by-eye capture: that the free ride’s ' +
      'oncoming cars are drawn in the parked cars’ belt on a real context, their corners ' +
      'rewritten in place. An instrument of a page that ships in no build; where the cars go ' +
      'is held in the required suite by `moving-cars.test.ts` and `moving-cars-scene.test.ts`, ' +
      'the belt by `parked-car-belt.test.ts`, and the lever by `realistic/town.test.ts`.',
  },
  {
    spec: 'reflow.browser.spec.ts',
    describe: 'the dark palette — #672, nightly since #1076',
    seconds: 'about 22 s on the EPYC 7763 (run 37131982824): six walks of every route',
    why:
      'the SAME reflow walk as the light palette’s, which stays required, repeated under a ' +
      'dark device. Colour moves no box, so what only this walk can find is a route that ' +
      'throws or lays out differently in the dark palette alone (a `color-scheme: dark` ' +
      'scrollbar). The dark palette’s colours stay required in `theme.browser.spec.ts`, ' +
      '`links`, `button-hierarchy` and `controls-first`. Moved on the owner’s ruling of ' +
      '2026-10-03 (#1076).',
  },
  {
    spec: 'list-detail.browser.spec.ts',
    describe: '#941 — the drawings’ cost to each primary',
    seconds:
      '32.6 s of case time on the EPYC 7763 (run 37244296171): eight margin walks and the control',
    why:
      'how far a primary action moves down once the cards carry their drawing, against ' +
      '#982’s bound, in both palettes. Layout, moved on the owner’s ruling of 2026-10-05 ' +
      '(#1137). Still required: the first control above the fold with the 50 px floor on every ' +
      'route at the tablet and the phone (`controls-first`), each primary’s place on the ' +
      'list–detail routes (#670 in this spec), and #941’s accessibility half — one ' +
      '`aria-hidden` drawing per card and the card link’s 44 × 44 target — in the describe ' +
      'that keeps #941’s name.',
  },
  {
    spec: 'list-detail.browser.spec.ts',
    describe: '#1072 — a card carried into its detail',
    seconds: '15.7 s of case time on the EPYC 7763 (run 37244296171): two walks',
    why:
      'that a press carries a card into its detail on every list–detail route at two ' +
      'viewports, and that a selection by address does not. Motion, moved on the owner’s ' +
      'ruling of 2026-10-05 (#1137). Still required: `#1072 — a card is not carried under ' +
      'reduced motion`, which also holds that a press with no preference DOES carry, as its ' +
      'control; and #670’s focus and selection cases, which run with the motion at no ' +
      'duration.',
  },
  {
    spec: 'motion.browser.spec.ts',
    describe: 'the route cross-fade — #945, how it runs',
    seconds: '3.2 s of case time on the EPYC 7763 (run 37244296171): three cases',
    why:
      'that a menu navigation starts exactly one view transition, its control, and that the ' +
      'fade lasts the medium motion token — appearance, moved on the owner’s ruling of ' +
      '2026-10-05 (#1137). ⚠️ Of #945’s 21.6 s only these 3.2 s are the fade alone: the ' +
      'reduced-motion pair (the owner’s), the ride routes that must never fade or be pressed ' +
      'through a fade (#945’s review, safety), focus and the title under a fade, and a failed ' +
      'chunk leaving no transition hanging stay in the required `the route cross-fade — #945`, ' +
      'whose ride-route case still counts one fade for a menu navigation as its control.',
  },
  {
    spec: 'sections.browser.spec.ts',
    describe: '#1014 — a screen of sections uses a tablet’s width',
    seconds: '16.6 s of case time on the EPYC 7763 (run 37244296171): four walks',
    why:
      'that the `sections` routes lay out in columns across a tablet both ways up, one column ' +
      'on a phone, with prose as the control. Layout, moved on the owner’s ruling of ' +
      '2026-10-05 (#1137). Still required: reflow at 320 px and on a phone (`reflow`), the ' +
      'first control above the fold on the tablet both ways up (`controls-first`), #1014’s ' +
      'detail panes and #1026’s row balance in this spec.',
  },
  {
    spec: 'sections.browser.spec.ts',
    describe: '#1014 — the sections are read across, in rows',
    seconds: '17.4 s of case time on the EPYC 7763 (run 37244296171): two walks of two pages',
    why:
      'that the sections are row-major on the tablet, with CSS columns as the control. ' +
      'Layout, moved on the owner’s ruling of 2026-10-05 (#1137). The grid places sections in ' +
      'DOM order with no `dense` packing, so the tab order is not this layout’s to change; ' +
      'still required are #1026’s row balance in this spec, and `controls-first` and `reflow`.',
  },
  {
    spec: 'open-world.browser.spec.ts',
    describe: 'an open-world ride in the realistic world — #3107',
    seconds:
      '44 s on the required runner beside two other workers (run 45325883207), of a 60 s case: ' +
      'one load of the open-world page in the realistic world',
    why:
      'that an open-world ride in the opt-in realistic world links no shader program when its ' +
      'first mapped buildings arrive (PR #3117’s review). A stall, not a safety gate, in a ' +
      'world a rider chooses. Still required: the same ride in the DEFAULT world links none ' +
      '(this spec’s first case), and the buildings’ programs are compiled from meshes that ' +
      'wear every material on a belt’s own attributes (`mapped-building-materials.test.ts`).',
  },
];
