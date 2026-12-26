// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The build behind the browser gate — `browser/harness.html`, and nothing else.
 *
 * A **second** Vite config rather than a second entry in the app's own, so the
 * harness cannot end up in a shipped bundle by accident: `vite.config.ts`
 * builds from `apps/web/index.html` and never sees this directory. The same
 * split `packages/fit` and `packages/sensors` use for their platform-free
 * tsconfigs — one file for what ships, one for what checks it.
 *
 * ## No React plugin, and since #266 that is a measured claim rather than a
 * description
 *
 * This header used to read *"the harness is plain TypeScript"*, and the HUD
 * page (#266) renders a React component — so the sentence had to be either
 * corrected or replaced by a plugin. It is the former: Vite's esbuild transform
 * reads `jsx` out of `apps/web/tsconfig.json`, which is `react-jsx`, so a
 * `.tsx` entry compiles here with no plugin at all. Verified by building this
 * config and loading `hud.html` in the gate rather than by reasoning about it.
 *
 * ⚠️ What `@vitejs/plugin-react` adds over that is Fast Refresh and the dev
 * transforms — a dev-server concern, and this config is only ever *built* and
 * then served by `vite preview`. Adding it would be a second React toolchain to
 * keep in step with `vite.config.ts` for no behaviour the gate can observe.
 */

import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

import { defineConfig, runnerImport, type Plugin } from 'vite';

import {
  buildFixtureArchive,
  FIXTURE_ARCHIVE_FILE,
  FIXTURE_BOUNDED_ARCHIVE_FILE,
  PUBLISHED_ARCHIVE_BOUNDS,
} from './browser/pmtiles-fixture';
import { basisTranscoder } from './tools/basis/transcoder-plugin';
import { poseRuntime, poseRuntimeLoader } from './tools/pose/pose-runtime-plugin';
import { valhallaGridServer } from './browser/valhalla-grid';
import { themeSelection } from './tools/theme/theme-selection-plugin';

/**
 * Emit the PMTiles archive the gate renders from (#63).
 *
 * Built rather than committed. `browser/dist` is already gitignored and already
 * pruned by `scripts/check-repo-rules.sh`, so the archive needs no new ignore
 * line, no `.spdx-exempt` entry — which §3a would refuse it anyway, since it is
 * not third-party generator output — and leaves nothing in the tree that a
 * reviewer cannot read. `pmtiles-fixture.ts` says what is in it and why it
 * carries no OpenStreetMap data.
 *
 * ⚠️ **`generateBundle` rather than a `public/` file**, because a file in
 * `browser/public/` would be a binary in the repository, which is the thing
 * above. The cost is that the archive exists only after a build: `vite preview`
 * serves `browser/dist`, and `test:browser` builds before it previews.
 */
function pmtilesFixture(): Plugin {
  return {
    name: 'oyl-pmtiles-fixture',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: FIXTURE_ARCHIVE_FILE,
        source: buildFixtureArchive(),
      });
      // The same tiles declaring only the published archive's coverage, for
      // the "ride outside the coverage" case (#534). pmtiles-fixture.ts says
      // why it holds every tile anyway.
      this.emitFile({
        type: 'asset',
        fileName: FIXTURE_BOUNDED_ARCHIVE_FILE,
        source: buildFixtureArchive(PUBLISHED_ARCHIVE_BOUNDS),
      });
    },
  };
}

/**
 * Emit the archive the corridor read is served from (#1539) — built, never
 * committed, for `pmtilesFixture`'s reasons. `corridor-fixture.ts` says what
 * is in it: #1544's synthetic tiles over the harness route, no OSM data.
 */
function corridorFixture(): Plugin {
  return {
    name: 'oyl-corridor-fixture',
    async generateBundle() {
      // ⚠️ Through Vite's own module runner, not a static import: the fixture
      // decodes with `@onyourleft/map-features`, whose TypeScript source Node
      // cannot load as the config is loaded, and the runner transforms it.
      const { module } = await runnerImport<typeof import('./browser/corridor-fixture')>(
        fileURLToPath(new URL('./browser/corridor-fixture.ts', import.meta.url)),
        { configFile: false },
      );
      this.emitFile({
        type: 'asset',
        fileName: module.CORRIDOR_ARCHIVE_FILE,
        source: await module.buildCorridorFixtureArchive(),
      });
      this.emitFile({
        type: 'asset',
        fileName: module.LONG_CORRIDOR_ARCHIVE_FILE,
        source: await module.buildCorridorFixtureArchive(true),
      });
    },
  };
}

/**
 * Emit the terrain archive a drawn route's heights are read from (#2013) —
 * built, never committed, as the two above are. `terrain-fixture.ts` says what
 * is in it: four synthetic height tiles, no terrain data from any source.
 */
function terrainFixture(): Plugin {
  return {
    name: 'oyl-terrain-fixture',
    async generateBundle() {
      // Through Vite's module runner, for `corridorFixture`'s reason.
      const { module } = await runnerImport<typeof import('./browser/terrain-fixture')>(
        fileURLToPath(new URL('./browser/terrain-fixture.ts', import.meta.url)),
        { configFile: false },
      );
      this.emitFile({
        type: 'asset',
        fileName: module.TERRAIN_ARCHIVE_FILE,
        source: await module.buildTerrainFixtureArchive(),
      });
    },
  };
}

export default defineConfig({
  // #530: the pose runtime the product ships, so `pose.browser.spec.ts` runs
  // the same bytes a rider's tablet would.
  // #618: and the Basis transcoder, so the realistic world's KTX2 textures are
  // transcoded in the gate by the files the product ships.
  // #672: every harness page selects its palette the way the product's page does.
  // #950: the harness pages import `src/design/tailwind.css` after `theme.css`,
  // exactly as `main.tsx` does, so a primitive drawn with utilities is drawn
  // the same here as in the product.
  plugins: [
    pmtilesFixture(),
    corridorFixture(),
    terrainFixture(),
    // #2734: the synthetic routing graph, with the headers the SDK checks.
    valhallaGridServer(),
    themeSelection(),
    poseRuntime(),
    basisTranscoder(),
    tailwindcss(),
  ],
  // As the product's build: the pose worker's loader without its own URL for
  // the runtime, so the gate's worker is the one a rider's tablet runs.
  worker: { plugins: () => [poseRuntimeLoader()] },
  root: 'browser',
  // ⚠️ The APP's `public/`, not a `browser/public/` of the harness's own —
  // since ADR 0026. The realistic world's files are committed there and served
  // at `/realistic/…`, and `game.browser.spec.ts` §"the realistic world" and the
  // owner's `realistic.html` both load them from the path the product would.
  // It also copies the web app manifest and its icons, which nothing here reads.
  publicDir: '../public',
  // ⚠️ A **multi-page** app, which here means "a static file server". Vite's
  // default single-page mode rewrites every unknown path to `index.html`, so a
  // request for a missing archive comes back `200` with a page of HTML in it —
  // and the spec's "there is no archive yet" assertion reads that as success.
  // A real PMTiles archive is served from object storage behind a CDN
  // (ADR 0010 D-1), which 404s what it does not have. This makes the harness
  // server behave like the thing it stands in for.
  appType: 'mpa',
  // #4937: which build the page stands for, asked of the page: `film.html` says
  // it is the capture tool's, the one build with film cameras in it, and every
  // other page says nothing and so is not. The app asks this in no other way.
  define: { 'import.meta.env.MODE': 'globalThis.__oylHarnessMode' },
  build: {
    // Inside `browser/`, and named `dist`. Both halves matter: `.gitignore`
    // already ignores any `dist/`, and `scripts/check-repo-rules.sh` already
    // prunes any directory of that name — so the harness build needs neither a
    // new ignore line nor a new exclusion in the checker. Named
    // `../dist-browser` first, which the checker duly scanned and failed on for
    // a minified bundle with no SPDX header.
    outDir: 'dist',
    emptyOutDir: true,
    // ⚠️ Every page has to be named. Vite's multi-page mode discovers only
    // `index.html` by default, so adding a page without a line here builds a
    // harness the spec then cannot load — and the failure is a 404 during the
    // run rather than a build error, which reads like a server problem.
    rollupOptions: {
      input: {
        map: 'browser/index.html',
        game: 'browser/game.html',
        // #266. The ride HUD, laid out by a real engine at a phone's width —
        // the one thing jsdom cannot do, on the one surface where it is
        // load-bearing. `hud-harness.tsx` says what it does and does not prove.
        hud: 'browser/hud.html',
        // #307's review. The app shell — header, skip link, `main` — laid out
        // by a real engine at the viewport WCAG 2.2 SC 1.4.10 names. The chrome
        // was the one surface no browser had ever laid out here, which is how a
        // sticky header taking 70% of a 320×256 viewport passed every gate.
        // `shell-harness.tsx` says what it does and does not prove.
        shell: 'browser/shell.html',
        // #659. Pairing on the Devices screen, walked Home → Devices → Pair
        // against the scripted Web Bluetooth stack, through the real shell and
        // the real ride controller. `devices-harness.tsx` says what it does not
        // prove, and why its control is today's dead end.
        devices: 'browser/devices.html',
        // #373. The ride screen's own layout — the trainer status line, which
        // is the only rider-visible evidence that a gradient is reaching the
        // machine, and which fell outside the viewport in landscape while every
        // gate here stayed green. `ride-harness.tsx` says what it does and does
        // not prove, and why its control is what makes a green run mean
        // anything.
        ride: 'browser/ride.html',
        // #422. The Ride SCREEN — `views/RideView.tsx` at `#/`, which is not
        // the game's stage above. A prose reading measure put `WorkoutPanel`
        // below the fold on a landscape tablet, so structured workouts were
        // invisible and a rider testing whether ERG releases (#372) started a
        // plain recording instead. `rideview-harness.tsx` says what it proves.
        rideview: 'browser/rideview.html',
        // #440: the start of a loop, drawn by the real renderer at the real camera.
        loop: 'browser/loop.html',
        // #543: a bend, drawn by the real renderer and read back from straight above.
        bend: 'browser/bend.html',
        // #4937: film frames averaged by the real GPU code, read back.
        film: 'browser/film.html',
        // #428: the home screen, laid out at a tablet's width and at 320 px.
        home: 'browser/home.html',
        // #528: the tripod phone's filming sign, at a phone's size — whether
        // it is the dominant thing on the screen, and whether the one stop
        // control is 44 × 44 and uncovered. `sidecamera-harness.tsx` says what
        // it does and does not prove.
        sidecamera: 'browser/sidecamera.html',
        // #529: the side-camera link, paired end to end in a real engine —
        // two peer connections through the real codes and the SDP rebuilt
        // from them. `sidelink-harness.ts` says what it does and does not
        // prove.
        sidelink: 'browser/sidelink.html',
        // #530: the tablet's pose model, in its real worker over the real
        // runtime, looking at a CC0 photograph of a rider side-on — and the
        // fence that keeps MediaPipe's usage log off the network.
        // `pose-harness.ts` says what it does and does not prove.
        pose: 'browser/pose.html',
        // ADR 0026 D-12: the ONE place the realistic world can be reached until
        // #475 offers it to riders — the owner's page, ridden automatically,
        // with the stylised world a tap away and a twenty-minute soak.
        // `realistic-harness.ts` says what it does; it asserts nothing.
        realistic: 'browser/realistic.html',
        // Not a gate the way the other two are: `capture.html` is the tool a
        // person opens with a trainer in front of them (#111), and a headless
        // runner has no Bluetooth adapter. It is built and loaded here so that
        // the page cannot be discovered to be broken on the one afternoon
        // somebody has the hardware — see `capture.browser.spec.ts`.
        capture: 'browser/capture.html',
        // #772: a statement signed by this browser's WebCrypto, with the app's
        // own non-extractable device key, verified by the Node instance the
        // spec runs. `identity-harness.ts` says what it does not prove.
        identity: 'browser/identity.html',
        reflow: 'browser/reflow.html',
        // #782: two browser contexts, each signed in to a real instance the
        // spec starts, in one room, each seeing the other move — through the
        // production room port and the one instance module's WebSocket.
        room: 'browser/room.html',
        // #1136: About's logo, held back, must not hold the page — the shell's
        // own ViewTransition and Suspense around the real AboutView, with the
        // old markup as the control. `logo-harness.tsx` says what it proves.
        logo: 'browser/logo.html',
        // #2785: the instance card's scanner, from a canvas's stream through
        // the real camera port and QR reader into the Connect form's box.
        cardscan: 'browser/cardscan.html',
        // #3742: recovering an account, its codes and its addresses, measured
        // in a real layout. `recovery-harness.tsx` says what it does not prove.
        recovery: 'browser/recovery.html',
        // #1539: a route's corridor read from a synthetic archive at this
        // origin, through the product's port and reader, into IndexedDB.
        // `corridor-harness.ts` says what it does and does not prove.
        corridor: 'browser/corridor.html',
        // #1624: the holiday decorations' one call and steady glow, in a real
        // context. `decoration-harness.ts` says what it draws.
        decoration: 'browser/decoration.html',
        // #1814: Delivery's parcels, markers and obstacles in three calls, a
        // marker gone from the frame after its delivery, in a real context.
        // `delivery-harness.ts` says what it draws.
        delivery: 'browser/delivery.html',
        // #1902: the lap race's pick-up points, puddles and hit effects in
        // three calls, eight racers drawn in the riders' own, in a real
        // context. `lap-race-harness.ts` says what it draws.
        'lap-race': 'browser/lap-race.html',
        // #1904: a lap race's fields, its warning and its standings on the
        // real HUD and stylesheet, beside the leaning rider's box.
        // `lap-race-hud-harness.tsx` says what it does not prove.
        'lap-race-hud': 'browser/lap-race-hud.html',
        // #2290: the ride HUD's street map over a dense synthetic corridor,
        // and its control with none. `street-map-harness.tsx` says what it
        // counts and what it does not prove.
        'street-map': 'browser/street-map.html',
        // #2898: the ride HUD's junction prompt, handed a real junction
        // choice on a rolling route over a synthetic grid.
        // `junction-prompt-harness.tsx` says what it does not prove.
        'junction-prompt': 'browser/junction-prompt.html',
        // #2013: a drawn route's heights, through the product's decoder,
        // reader and one fetch, from a synthetic terrain archive at this
        // origin; and the planner's profile of that route.
        // `terrain-harness.tsx` says what it does not prove.
        terrain: 'browser/terrain.html',
        // #2734: the product's in-browser routing adapter and the real SDK,
        // on the synthetic grid `valhalla-grid.ts` serves; and the planner
        // drawing on it with the network on and off. `routing-harness.tsx`
        // says what it does not prove.
        routing: 'browser/routing.html',
        // #3107: the real game screen, renderer and open-world session over
        // fixture streets, ridden through new areas a frame at a time while
        // every program link is counted. `open-world-harness.tsx` says what
        // it does not prove.
        'open-world': 'browser/open-world.html',
      },
    },
    // Sourcemaps so a failure in CI names a line of ours rather than a column
    // in a minified chunk. This bundle ships to nobody, so there is nothing to
    // weigh the cost against.
    sourcemap: true,
  },
});
