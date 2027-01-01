// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The route table, as data.
 *
 * Separate from the router that reads it and from the components it names, so
 * that the accessibility suite can enumerate every route and audit each one —
 * #48's fourth criterion is "on every route", and a route list that only exists
 * as JSX would leave that promise resting on somebody remembering to add a test.
 * `routes.a11y.test.tsx` iterates {@link ROUTES}, so a route added here is
 * audited whether or not anyone remembers.
 *
 * ## Hash routing, and why it is the right answer here rather than a compromise
 *
 * Path routing (`/activities`) needs a server that rewrites every unknown path
 * to `index.html`. Phase 1 has **no server** — owner decision D6 — and the
 * product is a static bundle an athlete may well open from a file. A deep link
 * or a page refresh under path routing would 404 against whatever static host
 * happens to be serving the files, which is a bug reachable by pressing reload.
 *
 * Hash routing has none of that: the fragment never reaches a server, deep
 * links and refreshes work from any host and from `file://`, and — the reason
 * that matters most here — **navigation is a plain `<a href="#/activities">`**.
 * The browser's own activation handles Enter, middle-click, "open in new tab"
 * and every assistive technology's link affordance, with no key handler of ours
 * in the path. #48's third criterion asks that every control be operable by
 * keyboard; the cheapest way to pass it is to not take the behaviour away.
 *
 * The cost is a `#` in the URL, and, on Phase 4's instance, that a fragment is
 * not sent to a server that might one day want to render a page. Revisit it
 * with [#7](https://github.com/openzigs/onyourleft/issues/7), not before.
 */

import { TURN_LIMITS_HELP } from '../game/open-world/turn-limits';
import type { SettingsGroupId } from '../views/settings/group-ids';
import type { FileJobId } from '../transfer/file-jobs';
import type { InstanceSectionId } from '../views/instance-sections';

import { EVERYTHING_OFFERED, routeOffered, type Offered } from './offered';

/** The identity of a view. Stable; the path is not. */
export type RouteId =
  | 'home'
  | 'ride'
  | 'activities'
  | 'activity-detail'
  | 'analysis'
  | 'segments'
  | 'segment-detail'
  | 'routes'
  | 'route-builder'
  | 'route-editor'
  | 'workouts'
  | 'upcoming'
  | 'upcoming-event'
  | 'find-threshold'
  | 'game'
  | 'open-world'
  | 'games'
  | 'delivery-courses'
  | 'lap-race-courses'
  | 'camera'
  | 'side-camera'
  | 'devices'
  | 'transfer'
  | 'settings'
  | 'about'
  | 'credits'
  | 'instance'
  | 'moderation'
  | 'operate'
  | 'more'
  | 'not-found';

/**
 * Whether a route is something to READ or something to OPERATE — #422.
 *
 * `theme.css` bounds `.oyl-main` with `max-width: var(--oyl-measure)`, a
 * typographic reading measure of about 68 characters. That is the right rule
 * for a list of rides, a settings form and a page of prose, and it was applied
 * to **every** route — including the one a rider operates with a trainer in
 * front of them, on a tablet clamped to the bars in landscape. Measured on a
 * Pixel Tablet on 2026-09-20: a portrait-width column beside a display that was
 * about 53 % blank, cut off at the ride controls, with `WorkoutPanel` entirely
 * below the fold. A rider who set out to test whether ERG releases cleanly
 * (#372) started a plain recording instead, because the control that starts a
 * workout was not on the screen — and the wire showed Request Control, 103
 * seconds of nothing, and Stop. **A layout rule produced a false answer to a
 * safety question.**
 *
 * - `prose` keeps the measure. Every route but one.
 * - `instruments` drops it and lets the view use the width it is given.
 *
 * ## Why a field on the route table, which #422 asks to have decided
 *
 * - **Not a media query alone.** A query knows the viewport and not the route;
 *   a wide viewport is exactly where the Activities list most needs its measure.
 * - **Not a class the view adds.** `main` is the shell's element, so a view
 *   would be reaching up out of itself to restyle its own container.
 * - **Required, not optional with a default.** A route added to this table
 *   fails to compile until somebody has said which it is. The cheap mistake
 *   this prevents is the one that was made: nobody decided the Ride screen was
 *   prose, it simply inherited it.
 *
 * ⚠️ **The measure is NOT removed globally and must not be.** It is correct for
 * every other route here.
 *
 * - `dashboard` drops it too, for a grid of cards rather than one column —
 *   the home screen (#428), which a landscape tablet should fill, and since
 *   #5132 the planned group rides, a card for each.
 *
 * ⚠️ The trainer game is declared `prose`, and the measure is not what it
 * gets on a wide window: its *ride* is a fixed full-bleed stage (#423) which
 * no `max-width` on an ancestor can bound, and since #940 and #1011 its
 * *chooser* — route cards beside the loadout, no longer one form — takes the
 * width back from 60 rem (`theme.css` §"Wide: the cards beside the loadout",
 * `.oyl-main--prose:has(.oyl-chooser)`). Below that the chooser is one column
 * and the measure is a phone's width anyway. It stays `prose` here because
 * nothing else on this table describes a route that undoes its own measure
 * for one of its two screens.
 *
 * - `list-detail` drops it for a list BESIDE its detail — #670, Material 3's
 *   list–detail canonical layout, taken as a pattern (ADR 0009). Two panes at
 *   an expanded window, one below; `shell/ListDetail.tsx` is the component and
 *   `theme.css` §`--oyl-list-detail-from` is the one breakpoint. A route that
 *   declares it also declares {@link RouteDefinition.selection}, the URL a
 *   selected item lives at, and `routes.test.ts` holds the two together.
 *
 * - `sections` drops it for a screen made of sections a rider works through —
 *   Devices, Settings, Files, Camera, Analysis, Segments and About (#1014,
 *   epic #935 Phase 2), and since #2067 More, Credits, Instance, the route
 *   builder and a ride's own page, which were one column a reading measure
 *   wide beside an empty half of a landscape tablet. The side camera (a
 *   phone's screen, whose consent is read before its first control),
 *   Moderation, a segment's page and not-found keep `prose`;
 *   `sections.browser.spec.ts` §"#2067" says why for each. On a phone nothing
 *   changes; given a tablet's width the
 *   view's `.oyl-sections` lays its sections in rows of two or three,
 *   decided by a container query on `main` rather than on the window
 *   (`theme.css` §"A screen of sections"). The prose directly under `main` —
 *   the line under the title, a screen's notes — keeps the reading measure,
 *   and each column is narrower than it anyway.
 */
export type RouteLayout = 'prose' | 'instruments' | 'dashboard' | 'list-detail' | 'sections';

/**
 * Which of the primary destinations a route belongs to — #427.
 *
 * ## The grouping, and where it was decided
 *
 * Eleven text links in a row became **four groups**, the proposal on #427,
 * adopted as it stood:
 *
 * | group | holds |
 * |---|---|
 * | **Ride** | Ride, Trainer game, Workouts |
 * | **Games** | Games (since #2292: Delivery and the lap race) |
 * | **History** | Activities, Analysis, Segments |
 * | **Routes** | Routes (and the builder) |
 * | **More** | Devices, Files, Settings, About |
 *
 * Material 3's adaptive guidance — read for #427 on 2026-09-20 — puts three to
 * five destinations in primary navigation and the rest in a secondary layer:
 * a bar on a compact width and a rail on a medium or expanded one. So a group
 * is a destination: its link goes to the FIRST route listed in it, and on any
 * route of a group with more than one member the shell draws the group's own
 * pages as a second row of links. Every route is therefore at most two
 * activations away — the group, then the page — which `routes.a11y.test.tsx`
 * walks rather than asserts.
 *
 * ⚠️ **A field on each route, not a second table.** The accessibility gate
 * renders every entry of {@link ROUTES} (#48), and a grouping kept beside it
 * could name a route that is not there or miss one that is. {@link NAV_GROUPS}
 * holds only what a group IS — its label and its icon — and membership is
 * read off this table, in this table's order.
 *
 * **Home is a fifth destination since #428**, which is where the app opens:
 * a group of one page, first. Five is Material 3's ceiling for a bar, and the
 * reason Home is not folded into Ride is that it is not about riding — it is
 * the rider's own state and where to start.
 *
 * ⚠️ **Games is a sixth since #2292**, the owner's ruling of 2026-11-06:
 * Delivery and the lap race were each a switch at the bottom of a game ride's
 * setup, and hard to find. Six is one over Material 3's ceiling for a bar, and
 * that was the owner's call to make, not this table's; what holds the bar to
 * one row at 320 px is `theme.css` §"SIX IN A ROW", measured by `shell.browser.spec.ts`
 * against the chrome area and the navigation box from before. Games is a
 * group of one page, its menu (`views/GamesView.tsx`), with each game's course
 * picker under it ({@link DELIVERY_COURSES_ROUTE}, {@link LAP_RACE_COURSES_ROUTE}).
 */
export type NavGroupId = 'home' | 'ride' | 'games' | 'history' | 'routes' | 'more';

/** The icons the navigation draws — Lucide's, named in `NavIcon.tsx` (ADR 0034). */
export type NavIconName = 'home' | 'ride' | 'games' | 'history' | 'routes' | 'more';

export interface NavGroup {
  readonly id: NavGroupId;
  /** Shown under the icon, always — an icon-only rail would need its name elsewhere. */
  readonly label: string;
  readonly icon: NavIconName;
}

/** The primary destinations, in the order the bar and the rail draw them. @see NavGroupId */
export const NAV_GROUPS: readonly NavGroup[] = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'ride', label: 'Ride', icon: 'ride' },
  { id: 'games', label: 'Games', icon: 'games' },
  { id: 'history', label: 'History', icon: 'history' },
  { id: 'routes', label: 'Routes', icon: 'routes' },
  { id: 'more', label: 'More', icon: 'more' },
];

/**
 * The longest a route's one line under its title may be, in characters —
 * #993. Measured, not chosen, and measured on the CI runner rather than a Mac:
 * its fonts are wider, and five summaries of 82 to 91 characters that sat on
 * one line locally took two on the runner's tablet in landscape (run
 * 37032967970). The longest left, Instance's at 67, is one line there. A
 * fast-suite check with the words in front of you; the LINE is
 * `controls-first.browser.spec.ts`'s.
 */
export const MAXIMUM_SUMMARY_CHARACTERS = 72;

export interface RouteDefinition {
  readonly id: RouteId;
  /**
   * The part after the `#`, always starting with `/`.
   *
   * A segment beginning with `:` is a **parameter**: `/activities/:activity`
   * matches `/activities/ride-7` and captures `ride-7`. Exactly one route uses
   * one today. See {@link matchHash}.
   */
  readonly path: string;
  /** The link text in the header. Short. */
  readonly navLabel: string;
  /** The `h1` and the document title. Sentence-shaped. */
  readonly title: string;
  /**
   * One line under the heading, so a view is never a bare title.
   *
   * ⚠️ **ONE sentence, and one line on the owner's tablet — #993.** The owner's
   * ruling of 2026-10-02: *"one line is the right amount. We can have help that
   * gives further detail."* `routes.test.ts` holds it to one sentence of at most
   * {@link MAXIMUM_SUMMARY_CHARACTERS} characters, and
   * `controls-first.browser.spec.ts` to one laid-out line on the tablet both
   * ways up and two at most on a phone. What else a screen has to say goes in
   * {@link help} or, if it is about safety or privacy, in {@link notes}.
   */
  readonly summary: string;
  /**
   * What the screen's ⓘ beside its title opens — #993: further explanation,
   * paragraph by paragraph (`design/ScreenHelp.tsx`). Absent where the one
   * line is all there is. Never a safety or privacy sentence: those are
   * {@link notes}.
   */
  readonly help?: readonly string[];
  /**
   * Safety and privacy sentences that stay on the screen — #993 — as a compact
   * note BELOW the view's controls rather than above them
   * (`design/ScreenHelp.tsx` §`ScreenNotes`). They are kept-visible text, and
   * `a11y/kept-visible.a11y.test.tsx` reads them from here.
   */
  readonly notes?: readonly string[];
  /** @see RouteLayout */
  readonly layout: RouteLayout;
  /**
   * Where one selected item of a `list-detail` route lives — #670.
   *
   * A path with one `:` segment, e.g. `/activities/selected/:activity`. It
   * matches to THIS route with the segment as {@link RouteMatch.parameter}, so
   * the view stays mounted when the selection changes and a reload, a shared
   * link or the back button all land on the same selection.
   *
   * ⚠️ `selected` is a literal rather than the id going straight after the
   * list's path because `/activities/:activity` is already the ride's own full
   * page (#50), and every link to it — Home's recent rides among them — must
   * keep opening that page.
   */
  readonly selection?: string;
  /**
   * Which primary destination this route belongs to. @see NavGroupId
   *
   * Absent only on the not-found page, which belongs to nothing.
   */
  readonly group?: NavGroupId;
}

/**
 * Every navigable route, grouped and in group order — #427. A group's link
 * goes to its first entry here, and its pages are listed in this order.
 */
export const ROUTES: readonly RouteDefinition[] = [
  {
    id: 'home',
    group: 'home',
    layout: 'dashboard',
    // ⚠️ `/` since #428 — the app opens here. The Ride screen was `/` until
    // then, and a reviewer who remembers `#/` meaning the Ride screen is
    // reading the old file: it is `#/ride`.
    path: '/',
    navLabel: 'Home',
    title: 'Home',
    // #993: was "Your rides on this device, and where to start." — two lines
    // beside #939's hero on the tablet held upright. "On this device" is said
    // under every screen by the footer.
    summary: 'Your rides, and where to start.',
  },
  {
    id: 'ride',
    group: 'ride',
    layout: 'instruments',
    path: '/ride',
    navLabel: 'Ride',
    title: 'Ride',
    summary: 'Record a ride from the sensors paired on this device.',
    // ⚠️ #1244's review: this was "Everything stays on this device.", which
    // stopped being true of this screen when a rider could switch on
    // *Re-plan during the ride* a few lines above it (and was already untrue
    // of a ride whose side-camera pictures the rider had switched on sending).
    // It claims only what holds in every state: where the ride is recorded,
    // and that sending is something the rider switched on.
    notes: ['Recorded on this device. Nothing is sent unless you switched that on.'],
  },
  {
    id: 'game',
    group: 'ride',
    layout: 'prose',
    path: '/game',
    navLabel: 'Trainer game',
    title: 'Trainer game',
    // #5057: the group ride was named nowhere before the switch itself.
    summary: 'Ride a route with a pacer, a group or your own best.',
    help: [
      'Ride a route against a pacer that will not wait for you, in a group of simulated riders ' +
        'who take turns on the front, or against your own previous attempt. Solo, offline, and ' +
        'no leaderboard of any kind.',
    ],
  },
  {
    id: 'workouts',
    group: 'ride',
    layout: 'list-detail',
    selection: '/workouts/selected/:workout',
    path: '/workouts',
    navLabel: 'Workouts',
    title: 'Workouts',
    summary: 'Structured sessions built from blocks.',
    help: [
      'Targets are a share of your own threshold, so the same workout works whatever shape you ' +
        'are in.',
    ],
  },
  {
    // #2292: the Games tab's page, a card for each game.
    id: 'games',
    group: 'games',
    layout: 'sections',
    path: '/games',
    navLabel: 'Games',
    title: 'Games',
    summary: 'Ride a Delivery round or a lap race, on a course you choose.',
    help: [
      'Each game is ridden on one of your saved routes. Both are also switches in the trainer ' +
        'game, for a ride you start from a route.',
    ],
  },
  {
    id: 'activities',
    group: 'history',
    layout: 'list-detail',
    selection: '/activities/selected/:activity',
    path: '/activities',
    navLabel: 'Activities',
    title: 'Activities',
    // #1442: was "Rides recorded on this device, newest first." — and the
    // line under the list says where the rides are (`where-rides-are.ts`),
    // so the screen said it twice.
    summary: 'Your rides, newest first.',
  },
  {
    id: 'analysis',
    group: 'history',
    layout: 'sections',
    path: '/analysis',
    navLabel: 'Analysis',
    title: 'Analysis',
    summary: 'Time in zone, and your best power for each length of time.',
    help: [
      'Time in zone for a ride, and the best average power you have held for each length of time.',
    ],
  },
  {
    id: 'segments',
    group: 'history',
    layout: 'sections',
    path: '/segments',
    navLabel: 'Segments',
    title: 'Segments',
    summary: 'Stretches of road you have named, cut from your own rides.',
    help: ['A climb and its descent are two different segments.'],
  },
  {
    id: 'routes',
    group: 'routes',
    layout: 'list-detail',
    selection: '/routes/selected/:route',
    path: '/routes',
    navLabel: 'Routes',
    title: 'Routes',
    summary: 'Rides you plan to do, drawn on a map or imported from a file.',
    notes: [
      'A route is private until you say otherwise, and one that starts inside a privacy zone ' +
        'cannot be shared at all.',
    ],
  },
  {
    id: 'devices',
    group: 'more',
    layout: 'sections',
    path: '/devices',
    navLabel: 'Devices',
    title: 'Devices',
    summary: 'Your sensors and smart trainers, over Bluetooth.',
    help: ['Heart rate straps, power meters, cadence sensors and smart trainers, over Bluetooth.'],
  },
  {
    id: 'transfer',
    group: 'more',
    // #3648: a list of four jobs beside the chosen one, each job a selection
    // of this same route (`transfer/file-jobs.ts`).
    layout: 'list-detail',
    selection: '/transfer/selected/:job',
    path: '/transfer',
    // "Files", not "Import", because the page is both directions and because
    // ADR 0009 R3 forbids naming one of our features after somebody else's
    // mark — "Strava import" is not a label this product may carry.
    navLabel: 'Files',
    title: 'Import and export',
    summary: 'Bring rides in from a file, and take your own rides out.',
    help: [
      'Bring rides in from a FIT, GPX or TCX file, and take your own rides out in any of the three.',
    ],
  },
  {
    id: 'camera',
    group: 'more',
    // ⚠️ **After Devices and Files rather than before them**, and that is not
    // alphabetical taste: `groupDestination('more')` is the FIRST route listed
    // in the group, so a camera route placed at the top of it would silently
    // make Camera the destination the "More" tab navigates to. It is a niche
    // screen a rider visits once; Devices is the one they visit when a strap
    // will not pair.
    layout: 'sections',
    path: '/camera',
    navLabel: 'Camera',
    title: 'Camera',
    summary: 'Still pictures of yourself while you ride.',
    help: [
      'Take still pictures of yourself while you ride, from a phone on a tripod beside the bike.',
    ],
    notes: ['Pictures and ride details stay on this device unless you turn on sending them below.'],
  },
  {
    id: 'settings',
    group: 'more',
    // #3642: a list of groups beside the chosen one, each group a selection of
    // this same route (`views/settings/groups.ts`).
    layout: 'list-detail',
    selection: '/settings/selected/:group',
    path: '/settings',
    navLabel: 'Settings',
    title: 'Settings',
    summary: 'Your details, how rides look and sound, and what this device keeps.',
    notes: [
      'Each setting that sends something says so beside it, and nothing here changes what a ride recorded.',
    ],
  },
  {
    id: 'about',
    group: 'more',
    layout: 'sections',
    path: '/about',
    navLabel: 'About',
    title: 'About On Your Left',
    summary: 'What this is, what it does not do, and where your data lives.',
  },
];

/**
 * The route drawing canvas (#71).
 *
 * **Not in {@link ROUTES}**, so it carries no navigation entry: drawing a route
 * is reached from the routes screen, and a top-level link beside "Routes" reads
 * as a second, different feature. It is in {@link ALL_ROUTES}, so the
 * accessibility suite audits it without anyone editing a test — which is the
 * property #48 built the table for, and the reason a route with no nav entry
 * still needs a title and a summary.
 *
 * ⚠️ Its path is `/routes/new`, a **literal** third segment rather than a
 * parameter. {@link matchHash} prefers the pattern with more literal segments (true since
 * #670, and claimed here before it was), so if a
 * `/routes/:route` detail route is ever added this one still wins — worth
 * knowing before somebody adds it and assumes the order in
 * {@link MATCHABLE_ROUTES} decides.
 */
export const ROUTE_BUILDER_ROUTE: RouteDefinition = {
  id: 'route-builder',
  group: 'routes',
  layout: 'sections',
  path: '/routes/new',
  navLabel: 'Draw a route',
  title: 'Draw a route',
  summary: 'Place waypoints on a map or from a list, and save the route.',
  help: ['Every control works from the keyboard, and a half-drawn route survives closing the tab.'],
};

/**
 * Where an open-world ride starts — #2889: a pin on the map, a saved route's
 * start or a past ride's start (`views/OpenWorldStartView.tsx`).
 *
 * **Not in {@link ROUTES}**, for {@link ROUTE_BUILDER_ROUTE}'s reason: it is
 * reached from its card on Home (`home/ride-choices.tsx`), and a link in the
 * Ride group's row beside *Trainer game* would read as a second game screen.
 * In {@link ALL_ROUTES}, so the accessibility suite audits it unasked.
 *
 * ⚠️ **"Open world" is a proposed name**, waiting on the owner (#2889): Home's
 * *Free ride* already means a ride with no route and no workout, so the mode
 * needs a name of its own.
 */
export const OPEN_WORLD_ROUTE: RouteDefinition = {
  id: 'open-world',
  group: 'ride',
  layout: 'prose',
  path: '/ride/open-world',
  navLabel: 'Open world',
  title: 'Open world: choose a start',
  summary: 'Drop a pin, or start where a saved route or a past ride starts.',
  help: [
    'An open-world ride follows the streets from where you start, and the map is read as you ' +
      'ride. Your start stays on this device.',
    // #3124: where a turn is not offered, and why — drafts for the owner.
    TURN_LIMITS_HELP,
  ],
};

/**
 * Editing a saved route, keeping its line — #2007.
 *
 * **Not in {@link ROUTES}**, for {@link ROUTE_BUILDER_ROUTE}'s reason: it is
 * reached from a saved route's page (*Edit in planner*), and the parameter is
 * the route's id. In {@link ALL_ROUTES}, so the accessibility suite audits it
 * unasked. Three segments, two of them literal, so neither `/routes/new` nor a
 * route's own selection can capture it.
 */
export const ROUTE_EDITOR_ROUTE: RouteDefinition = {
  id: 'route-editor',
  group: 'routes',
  layout: 'prose',
  path: '/routes/edit/:route',
  navLabel: 'Edit a route',
  title: 'Edit a route',
  summary: 'Redraw part of a saved route and keep the rest of its line.',
  help: ['Every control works from the keyboard, and undo goes back through every change.'],
};

/**
 * The More tab's own page — #1429: a menu of every page under it.
 *
 * Before #1429 the tab labelled "More" opened Devices, the first page of its
 * group, and the section row under the title was the only list of the rest —
 * which left Instance, reached from Settings, out of it. The tab now opens a
 * page whose title is the tab's label, listing each page with its one line:
 * `views/MoreView.tsx`.
 *
 * **Not in {@link ROUTES}**, so the section row's pages are unchanged and it is
 * not a sixth segment in a row that only just fits five on a phone
 * (`theme.css` §`.oyl-subnav-link`); {@link groupDestination} names it for
 * the More group instead. It is in {@link ALL_ROUTES}, so the accessibility
 * gate and the reflow walk audit it unasked.
 */
export const MORE_ROUTE: RouteDefinition = {
  id: 'more',
  group: 'more',
  layout: 'sections',
  path: '/more',
  navLabel: 'More',
  title: 'More',
  summary: 'Devices, files, the camera, settings, an instance and this app.',
};

/**
 * The line under More's title — #1780. It names the camera and an instance, so
 * where either is not offered it names only what the menu below it has.
 */
export function moreSummary(offered: Offered = EVERYTHING_OFFERED): string {
  const parts = ['devices', 'files'];
  if (offered.sideCamera) parts.push('the camera');
  parts.push('settings');
  if (offered.instance) parts.push('an instance');
  parts.push('this app');
  const sentence = `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}.`;
  return sentence.charAt(0).toUpperCase() + sentence.slice(1);
}

/**
 * A game's course picker — #2292: the Games tab's *Play* leads here, and a
 * course chosen here opens the trainer game's setup on it with the game
 * switched on ({@link hrefForGamePlay}).
 *
 * **Not in {@link ROUTES}**, for {@link CREDITS_ROUTE}'s reason: each is
 * reached from its card on the Games page, and a top-level link beside Games
 * would read as a second, different feature. In {@link ALL_ROUTES}, so the
 * accessibility gate and the reflow walk audit them unasked. Two literal
 * paths rather than one with a parameter, so each page's `h1` names its game
 * and an address naming no game is the not-found page.
 *
 * What each lists is `game/courses.ts` §`coursesFor`'s, the seam #2293 (the
 * lap race's built-in circuits) and #2294 (Delivery's routes with enough
 * mapped houses) fill in.
 */
export const DELIVERY_COURSES_ROUTE: RouteDefinition = {
  id: 'delivery-courses',
  group: 'games',
  layout: 'sections',
  path: '/games/delivery',
  navLabel: 'Delivery',
  title: 'Delivery: choose a course',
  summary: 'Choose a route for your Delivery round, then set up the ride.',
};

/** The lap race's course picker — #2292. @see DELIVERY_COURSES_ROUTE */
export const LAP_RACE_COURSES_ROUTE: RouteDefinition = {
  id: 'lap-race-courses',
  group: 'games',
  layout: 'sections',
  path: '/games/lap-race',
  navLabel: 'Lap race',
  title: 'Lap race: choose a course',
  summary: 'Choose a loop to race laps of against bots, then set up the ride.',
};

/**
 * Who made the artwork this app ships (#358).
 *
 * **Not in {@link ROUTES}**, for {@link ROUTE_BUILDER_ROUTE}'s reason: it is
 * reached from the About page, where the licence statement already is, and a
 * twelfth top-level link would read as a twelfth feature. It is in
 * {@link ALL_ROUTES}, so the accessibility suite audits it without anyone
 * editing a test.
 *
 * ⚠️ **It is reachable from inside the application on purpose, and that is a
 * licence requirement rather than a courtesy** — [ADR 0023](../../../../docs/adr/0023-cc-by-assets-and-attribution.md)
 * D-3. CC BY 4.0 §3(a)(2) lets attribution be given *"in any reasonable manner
 * based on the medium"*, and the medium is an APK: somebody who installs this
 * app never sees the repository, so a file in git is not reasonably
 * discoverable by them. Deleting the link from `AboutView` would leave this
 * page unreachable and the obligation unmet.
 */
export const CREDITS_ROUTE: RouteDefinition = {
  id: 'credits',
  group: 'more',
  layout: 'sections',
  path: '/about/credits',
  navLabel: 'Credits',
  title: 'Credits',
  summary: 'Who made the models and artwork, and on what terms.',
  help: ['Who made the models and artwork this app ships, and the terms they are used under.'],
};

/**
 * Connecting this app to an instance (#777, #778, #773's device list).
 *
 * **Not in {@link ROUTES}**, for {@link CREDITS_ROUTE}'s reason: it is reached
 * from Settings, whose own summary says nothing there is sent anywhere — so the
 * one screen that sends something is its own page, with its own summary, and
 * the list of what an instance receives above its Connect button (#778). In
 * {@link ALL_ROUTES}, so the accessibility gate and the reflow walk audit it
 * unasked. ⚠️ Its wording is DRAFT awaiting the owner's approval (#880).
 */
export const INSTANCE_ROUTE: RouteDefinition = {
  id: 'instance',
  group: 'more',
  // #3650: once connected, a list of sections beside the chosen one, each a
  // selection of this same route (`views/instance-sections.ts`). Before
  // connecting the view draws one flow, as it did, and no list.
  // ⚠️ `selected` keeps `/settings/instance/moderation` and `/operate` their
  // own routes: `/settings/instance/:section` would capture them.
  layout: 'list-detail',
  selection: '/settings/instance/selected/:section',
  path: '/settings/instance',
  navLabel: 'Instance',
  title: 'Connect to an instance',
  summary: 'Sign in to an instance with this device, to ride with other people.',
  help: ['Sign in to an On Your Left instance with this device, to ride with other people.'],
  notes: ['Your rides stay on this device.'],
};

/**
 * Find your threshold (#3683, epic #3675): three questions, a suggested
 * threshold test and the reasons for it, and a starting point from the
 * rider's own rides. It rides nothing and writes nothing by itself; the
 * answers are its address (`workouts/find-threshold/answers.ts`).
 *
 * **Not in {@link ROUTES}**, for {@link INSTANCE_ROUTE}'s reason: it is reached
 * from the Workouts screen, the Ride screen's workout panel and the Analysis
 * screen, beside the threshold it finds. In {@link ALL_ROUTES}, so the
 * accessibility gate and the reflow walk audit it unasked. ⚠️ Its wording is
 * DRAFT awaiting the owner's approval.
 */
export const FIND_THRESHOLD_ROUTE: RouteDefinition = {
  id: 'find-threshold',
  group: 'ride',
  layout: 'prose',
  path: '/workouts/find-threshold',
  navLabel: 'Find your threshold',
  title: 'Find your threshold',
  summary: 'Answer three questions and ride a test that estimates your threshold.',
};

/**
 * Moderating the instance this device is connected to (#955): the approval
 * queue, the report queue, suspending, hiding a display name and the log.
 *
 * **Not in {@link ROUTES}**: only an instance's moderator has any use for it,
 * so it has no navigation entry at all. The Instance screen links to it when
 * `instance/moderation-port.ts` §`ModerationPort.standing` says this device's
 * account moderates its instance, and anybody else who opens its address is
 * told only that their own account is not a moderator. In {@link ALL_ROUTES},
 * so the accessibility gate and the reflow walk audit it unasked.
 */
export const MODERATION_ROUTE: RouteDefinition = {
  id: 'moderation',
  group: 'more',
  layout: 'prose',
  path: '/settings/instance/moderation',
  navLabel: 'Moderation',
  title: 'Moderation',
  summary: 'Decide accounts, reports and names on the instance you moderate.',
  help: [
    'Approve and refuse new accounts, decide reports, suspend accounts and hide names on the ' +
      'instance you moderate.',
  ],
};

/**
 * Operating the instance this device's account OWNS (#2603, epic #2601): the
 * operator log today, and the instance's status, accounts, backups, AI
 * backend, rooms and keys as later sub-issues fill it.
 *
 * **Not in {@link ROUTES}**, for {@link MODERATION_ROUTE}'s reason: only the
 * instance's owner has any use for it. The Instance screen links to it when
 * `instance/operate-port.ts` §`OperatePort.standing` says this device's account
 * is the owner — never the deputy (ADR 0046 D-9 Q9) — and anybody else who
 * opens its address is told only that their own account is not the owner,
 * which the instance's own `not_found` already told them. In
 * {@link ALL_ROUTES}, so the accessibility gate and the reflow walk audit it
 * unasked.
 */
export const OPERATE_ROUTE: RouteDefinition = {
  id: 'operate',
  group: 'more',
  layout: 'prose',
  path: '/settings/instance/operate',
  navLabel: 'Operate',
  title: 'Operate',
  summary: 'Run the instance you own, from this app.',
  help: [
    'Run the instance you own from this app: what was done to it, and by what. Only its owner ' +
      'sees this page.',
  ],
};

/**
 * The tripod phone's side-camera screen (#528, ADR 0033).
 *
 * **Not in {@link ROUTES}**, for {@link CREDITS_ROUTE}'s reason: it is a mode
 * a rider puts a spare phone into, reached from the Camera screen, and a
 * top-level entry beside "Camera" would read as a second, different feature.
 * In {@link ALL_ROUTES}, so the accessibility gate audits it unasked.
 */
export const SIDE_CAMERA_ROUTE: RouteDefinition = {
  id: 'side-camera',
  group: 'more',
  layout: 'prose',
  path: '/camera/side',
  navLabel: 'Side camera',
  title: 'Side camera',
  summary: 'This phone as the side camera your tablet starts and stops.',
  help: [
    'Use this phone on a tripod beside the bike, side-on at hip height, as the camera your ' +
      'tablet starts and stops.',
  ],
  notes: ['This phone keeps nothing about you afterwards.'],
};

/**
 * One stored ride, in full (#50).
 *
 * **Not in {@link ROUTES}**, for the reason {@link NOT_FOUND_ROUTE} is not:
 * there is no such thing as "the" activity, so there is nothing for a
 * navigation entry to point at. It is reached from a row of the activities
 * table, which is where the id comes from.
 *
 * The `:activity` segment is the first route parameter in this shell. The
 * comment at the top of this file said there were none and that a query string
 * would therefore be dropped; that is still true of query strings, and a path
 * segment is now matched instead — see {@link matchHash}.
 */
export const ACTIVITY_DETAIL_ROUTE: RouteDefinition = {
  id: 'activity-detail',
  group: 'history',
  layout: 'sections',
  path: '/activities/:activity',
  navLabel: 'Ride details',
  // The `h1` the shell renders, and therefore the same for every ride. The
  // ride's own name is an `h2` inside the view, which keeps the heading order
  // honest and keeps `routes.a11y.test.tsx`'s "the h1 is the route title"
  // assertion true of a route whose subject is only known at run time.
  title: 'Ride details',
  summary: 'Everything this device holds about one ride.',
};

/**
 * One segment, its effort history and the overlay (#67).
 *
 * Not in {@link ROUTES}, for {@link ACTIVITY_DETAIL_ROUTE}'s reason: there is
 * no such thing as "the" segment, so there is nothing for a navigation entry to
 * point at. It is reached from a row of the segments list, which is where the
 * id comes from.
 *
 * ⚠️ Its path has the same **shape** as the activity route — three segments,
 * one of them a parameter — and they are told apart by the literal in the
 * middle. {@link matchHash} prefers the pattern with more literal segments (since
 * #670), so the order
 * of the two in {@link ALL_ROUTES} does not matter; that is worth knowing
 * before somebody adds a third and assumes it does.
 */
export const SEGMENT_DETAIL_ROUTE: RouteDefinition = {
  id: 'segment-detail',
  group: 'history',
  layout: 'prose',
  path: '/segments/:segment',
  navLabel: 'Segment',
  // The shell's `h1`, and therefore the same for every segment — the segment's
  // own name is an `h2` inside the view. Same reasoning as the activity route:
  // it keeps the heading order honest and keeps `routes.a11y.test.tsx`'s "the
  // h1 is the route title" assertion true of a route whose subject is only
  // known at run time.
  title: 'Segment',
  summary: 'Every time you have ridden this stretch of road.',
  help: ['Every time you have ridden this stretch of road, and how two of those efforts compare.'],
};

/**
 * The group rides planned on the rider's server (#5132, ADR 0128 D-3.8).
 *
 * In the Ride group and **not in {@link ROUTES}**: every rider has the pages
 * of that list, and this one is for a rider signed in to an instance that
 * plans rides. `AppShell.tsx` §`SectionNav` adds it to Ride's row for them
 * alone, so a rider with no instance is shown nothing of it. In
 * {@link ALL_ROUTES}, so every audit covers it unasked.
 */
export const UPCOMING_ROUTE: RouteDefinition = {
  id: 'upcoming',
  group: 'ride',
  layout: 'dashboard',
  path: '/ride/upcoming',
  navLabel: 'Upcoming',
  title: 'Upcoming',
  summary: 'Group rides on your server.',
};

/**
 * One planned group ride (#5132), reached from {@link UPCOMING_ROUTE}. Its
 * `h1` is the ride's name once the instance has told it (`AppShell.tsx`), and
 * this title until then and in the document's own title.
 */
export const UPCOMING_EVENT_ROUTE: RouteDefinition = {
  id: 'upcoming-event',
  group: 'ride',
  layout: 'dashboard',
  path: '/ride/upcoming/:event',
  navLabel: 'Group ride',
  title: 'Group ride',
  summary: 'On your server',
};

/**
 * Where an unrecognised fragment lands.
 *
 * Not in {@link ROUTES}, because it is not navigable *to* — it has no
 * navigation entry and nothing links to it. It still gets a title, a summary
 * and a heading, so the accessibility rules hold on it exactly as they do
 * everywhere else; `routes.a11y.test.tsx` audits it alongside the rest for
 * that reason. An unhandled route is where a shell usually renders nothing at
 * all, which is the one page a keyboard user cannot get out of.
 */
export const NOT_FOUND_ROUTE: RouteDefinition = {
  id: 'not-found',
  layout: 'prose',
  path: '/not-found',
  navLabel: 'Not found',
  title: 'That page does not exist',
  summary: 'The address in the bar does not match any page in this app.',
};

/** Every route the audit must cover, navigable or not. */
export const ALL_ROUTES: readonly RouteDefinition[] = [
  ...ROUTES,
  CREDITS_ROUTE,
  INSTANCE_ROUTE,
  FIND_THRESHOLD_ROUTE,
  MODERATION_ROUTE,
  OPERATE_ROUTE,
  MORE_ROUTE,
  DELIVERY_COURSES_ROUTE,
  LAP_RACE_COURSES_ROUTE,
  SIDE_CAMERA_ROUTE,
  ROUTE_BUILDER_ROUTE,
  ROUTE_EDITOR_ROUTE,
  OPEN_WORLD_ROUTE,
  ACTIVITY_DETAIL_ROUTE,
  SEGMENT_DETAIL_ROUTE,
  UPCOMING_ROUTE,
  UPCOMING_EVENT_ROUTE,
  NOT_FOUND_ROUTE,
];

/**
 * The routes {@link matchHash} tries, in order.
 *
 * Derived from {@link ALL_ROUTES} by removing the one route nothing navigates
 * *to* — a fragment reading `/not-found` should land on the not-found page
 * because it matches nothing, not because it matched an entry. Subtracting it
 * rather than restating the list is what stops a route added above from being
 * navigable in the audit and unreachable in the browser.
 */
const MATCHABLE_ROUTES: readonly RouteDefinition[] = ALL_ROUTES.filter(
  (route) => route.id !== 'not-found',
);

/**
 * A route, and whatever its parameter segment captured.
 *
 * A separate type from {@link RouteDefinition} because the definition is a
 * constant and the capture is not: the route is the same object for every
 * ride, and the id is the part that differs. Merging them would mean a route
 * table whose entries are rebuilt per navigation.
 */
export interface RouteMatch {
  readonly route: RouteDefinition;
  /**
   * The value of the route's single `:` segment, already percent-decoded.
   *
   * `undefined` for every route that has no parameter — which is all of them
   * but {@link ACTIVITY_DETAIL_ROUTE}. Never the empty string: `#/activities/`
   * normalises to `/activities`, so the list route matches and this one does
   * not, rather than opening a detail view for a ride with no id.
   */
  readonly parameter?: string;
  /**
   * The game a course picker switched on — #2292, {@link gamePlayFromHash} on
   * the trainer game's route and on no other. Set, the setup was opened from
   * the Games tab and the navigation marks Games ({@link navGroupOf}).
   */
  readonly play?: GameMode;
  /**
   * The hash's query on the Workouts, Ride, Moderation, Find your
   * threshold and Files routes, and on no other. On Workouts (#2304) the built-in list's filter
   * (`workouts/built-in.ts` §`builtInFilterFromQuery`); on Ride (#2306) a
   * tailored built-in to ride (`workouts/built-in-ride.ts`
   * §`builtInRideFromQuery`); on Moderation (#2605) the section Operate's
   * Accounts opened it at ({@link moderationSectionFromQuery}); on Find your
   * threshold (#3683) the rider's answers (`workouts/find-threshold/answers.ts`); on Files
   * (#4009) the ride *Export a ride* opens on ({@link hrefForRideExport}). Kept in the
   * address so a reload, a shared link and Back all show the same. Absent
   * where there is no query.
   */
  readonly query?: string;
}

/**
 * The route a `location.hash` selects, and what its parameter captured.
 *
 * Total, for {@link routeForHash}'s reason. A parameter segment matches any
 * single segment, so a percent-encoded id containing a slash round-trips: the
 * encoding is applied by {@link hrefFor} and undone here, and neither half is
 * spelled out anywhere else.
 *
 * ⚠️ **The most specific pattern wins, not the first in the table** — #670.
 * Until then the loop returned the first route that matched, while two notes
 * in this file (on {@link ROUTE_BUILDER_ROUTE} and
 * {@link SEGMENT_DETAIL_ROUTE}) promised that literals were compared before a
 * parameter captured. They were not: a `/routes/:route` placed before
 * `/routes/new` in {@link ALL_ROUTES} would have captured `new`. Nothing
 * collided, so nothing noticed; a candidate now wins by counting its literal
 * segments, and `routes.test.ts` puts a colliding pair in both orders.
 *
 * A `list-detail` route's {@link RouteDefinition.selection} is tried beside its
 * own path and matches to the same route, with the selected id as the
 * parameter.
 *
 * ⚠️ **An undecodable parameter is not a match.** `decodeURIComponent` throws
 * on a lone `%` — reachable by typing in the address bar — and a router that
 * let that escape would replace the whole app with an unhandled exception. It
 * falls through to the not-found page instead, which is a page with a heading
 * and a way out.
 */
export function matchHash(hash: string): RouteMatch {
  const match = matchHashAmong(MATCHABLE_ROUTES, hash);
  if (
    match.route.id === 'workouts' ||
    match.route.id === 'ride' ||
    match.route.id === 'moderation' ||
    match.route.id === 'find-threshold' ||
    match.route.id === 'transfer'
  ) {
    const query = hashQuery(hash);
    return query === undefined || query === '' ? match : { ...match, query };
  }
  const play = match.route.id === 'game' ? gamePlayFromHash(hash) : undefined;
  return play === undefined ? match : { ...match, play };
}

/** The part of a hash between its `?` and any nested `#`, or `undefined` with no `?`. */
function hashQuery(hash: string): string | undefined {
  return /^[^?]*\?([^#]*)/.exec(hash)?.[1];
}

/**
 * The navigation group a match is under — its route's, except the trainer
 * game's setup opened from a course picker (`play=`, #2292): that setup lives
 * in the Ride group and is still reached from Games, so Games stays the tab
 * the rider is under (the owner's ruling of 2026-11-06). An ordinary ride's
 * setup, with no `play=`, is Ride's as before.
 */
export function navGroupOf(match: RouteMatch): NavGroupId | undefined {
  return match.play === undefined ? match.route.group : 'games';
}

/**
 * {@link matchHash} over a given table, so a test can put two routes in
 * either order — the property #670 found was untrue.
 */
export function matchHashAmong(routes: readonly RouteDefinition[], hash: string): RouteMatch {
  const segments = normaliseHash(hash).split('/');
  let best: { readonly match: RouteMatch; readonly literals: number } | undefined;
  for (const route of routes) {
    for (const path of route.selection === undefined
      ? [route.path]
      : [route.path, route.selection]) {
      const attempt = matchPattern(path.split('/'), segments);
      if (attempt === undefined) {
        continue;
      }
      // The most literal segments wins, whatever the table's order — #670.
      if (best === undefined || attempt.literals > best.literals) {
        best = {
          match:
            attempt.parameter === undefined ? { route } : { route, parameter: attempt.parameter },
          literals: attempt.literals,
        };
      }
    }
  }
  return best?.match ?? { route: NOT_FOUND_ROUTE };
}

/**
 * One pattern against one path: the parameter it captured and how many of its
 * segments were literals, or `undefined` when it does not match.
 */
function matchPattern(
  pattern: readonly string[],
  segments: readonly string[],
): { readonly parameter: string | undefined; readonly literals: number } | undefined {
  if (pattern.length !== segments.length) {
    return undefined;
  }
  let parameter: string | undefined;
  let literals = 0;
  for (const [index, expected] of pattern.entries()) {
    const actual = segments[index] ?? '';
    if (expected.startsWith(':')) {
      if (actual === '') {
        return undefined;
      }
      try {
        parameter = decodeURIComponent(actual);
      } catch {
        return undefined;
      }
    } else if (expected === actual) {
      literals += 1;
    } else {
      return undefined;
    }
  }
  return { parameter, literals };
}

/**
 * The route a `location.hash` selects.
 *
 * Total: anything unrecognised — including an empty hash, a bare `#`, and a
 * fragment left over from an in-page anchor — resolves to a real route rather
 * than to `undefined`. A router that can return nothing is a router that renders
 * a blank page on a typo.
 */
export function routeForHash(hash: string): RouteDefinition {
  return matchHash(hash).route;
}

/**
 * `'#/activities?x=1'` → `'/activities'`, `''` → `'/'`.
 *
 * The query and any nested fragment are dropped: no route is chosen by its
 * query, and silently matching `'/activities?x=1'` against nothing would
 * send a perfectly good deep link to the not-found page. (Two routes READ a
 * query: the trainer game — {@link gameRouteFromHash}, #1010,
 * {@link gameDeliveryFromHash}, #1816, and {@link gamePlayFromHash}, #2292 —
 * and Workouts and Ride, whose query is {@link RouteMatch.query}, #2304 and
 * #2306.) A **path** parameter
 * is a different thing and is matched — see {@link matchHash}.
 */
export function normaliseHash(hash: string): string {
  const withoutHash = hash.startsWith('#') ? hash.slice(1) : hash;
  const withoutQuery = withoutHash.split(/[?#]/)[0] ?? '';
  if (withoutQuery === '' || withoutQuery === '/') {
    return '/';
  }
  return withoutQuery.endsWith('/') ? withoutQuery.slice(0, -1) : withoutQuery;
}

/**
 * A route by its id, for the places one view links to another by name.
 *
 * Total, so a link never has to carry a non-null assertion: an id that has been
 * removed from the table lands on the not-found route, which is a page with a
 * heading and a way out, rather than crashing the render that was trying to
 * offer a link.
 */
export function routeById(id: RouteId): RouteDefinition {
  return ALL_ROUTES.find((route) => route.id === id) ?? NOT_FOUND_ROUTE;
}

/**
 * The `href` for a route. Always relative, always a fragment.
 *
 * @param parameter the value for the route's `:` segment, percent-encoded here
 * so that an id containing a slash, a `#` or a space produces a link that
 * {@link matchHash} reads back unchanged. Ignored by a route with no parameter,
 * and a parameterised route asked for a link without one keeps its placeholder
 * — which is what {@link ALL_ROUTES}'s accessibility audit navigates to, and is
 * a page rather than a crash.
 */
export function hrefFor(route: RouteDefinition, parameter?: string): string {
  if (parameter === undefined) {
    return `#${route.path}`;
  }
  const path = route.path
    .split('/')
    .map((segment) => (segment.startsWith(':') ? encodeURIComponent(parameter) : segment))
    .join('/');
  return `#${path}`;
}

/**
 * The link that selects one item of a `list-detail` route — #670. A route with
 * no {@link RouteDefinition.selection} gets its own list link, which is a page
 * rather than a crash.
 */
export function hrefForSelection(route: RouteDefinition, id: string): string {
  if (route.selection === undefined) {
    return hrefFor(route);
  }
  return hrefFor({ ...route, path: route.selection }, id);
}

/**
 * The link to one group of Settings — #3642: `#/settings/selected/<group>`.
 * A link that points at a setting goes to the group that holds it.
 */
export function hrefForSettingsGroup(group: SettingsGroupId): string {
  return hrefForSelection(routeById('settings'), group);
}

/**
 * The link to one of Files' jobs — #3648: `#/transfer/selected/<job>`. A link
 * that points at Files goes to the job its words name.
 */
export function hrefForFileJob(job: FileJobId): string {
  return hrefForSelection(routeById('transfer'), job);
}

/**
 * The link to one section of the connected Instance screen — #3650:
 * `#/settings/instance/selected/<section>`.
 */
export function hrefForInstanceSection(section: InstanceSectionId): string {
  return hrefForSelection(INSTANCE_ROUTE, section);
}

/**
 * Files' *Export a ride*, opened on one ride — #4009: the ride's own page's
 * *Export*. A query on the job's link, read by `transfer/TransferView.tsx`
 * §`ExportPanel`; a ride that is not on the device leaves the first one chosen.
 */
export function hrefForRideExport(id: string): string {
  return `${hrefForFileJob('export')}?${new URLSearchParams({ ride: id }).toString()}`;
}

/** The link to one ride's detail view. */
export function hrefForActivity(id: string): string {
  return hrefFor(ACTIVITY_DETAIL_ROUTE, id);
}

/**
 * The sections of the Moderation screen that Operate's Accounts (#2605) opens
 * it at: the approval queue, the suspended accounts and the invitation.
 */
export const MODERATION_SECTIONS = ['approvals', 'suspended', 'invite'] as const;
export type ModerationSection = (typeof MODERATION_SECTIONS)[number];

/**
 * The Moderation screen opened at one of its sections — #2605. A QUERY, for
 * {@link hrefForGameRoute}'s reason: it is still the Moderation route, which
 * shows a moderator every section as before; the screen only moves focus to
 * the named section's heading once it has drawn it. A nested `#id` would not
 * do: the hash is the route, so a second fragment is not an anchor the browser
 * scrolls to.
 */
export function hrefForModerationSection(section: ModerationSection): string {
  return `${hrefFor(MODERATION_ROUTE)}?section=${section}`;
}

/** The section {@link hrefForModerationSection} named, or `undefined` for none this screen has. */
export function moderationSectionFromQuery(
  query: string | undefined,
): ModerationSection | undefined {
  if (query === undefined) return undefined;
  const asked = new URLSearchParams(query).get('section');
  return MODERATION_SECTIONS.find((section) => section === asked);
}

/**
 * The trainer game with one saved route already chosen — #1010, Home's
 * "next up" Ride.
 *
 * A QUERY rather than a path segment, on purpose: it chooses which card the
 * picker opens on and nothing else, so `#/game?route=…` is still the game
 * route ({@link normaliseHash} drops the query), a route id the picker does
 * not hold falls back to its first card (`StageChooser.tsx` §`RoutePicker`),
 * and nothing starts a ride from a link — the rider still presses Ride there.
 */
export function hrefForGameRoute(id: string): string {
  return `${hrefFor(routeById('game'))}?route=${encodeURIComponent(id)}`;
}

/**
 * The line under the trainer game's title on a setup opened on a built-in
 * Delivery level — #2362, round 3 of PR #2378's review, for the owner's
 * approval: the route's own summary is about saved routes, pacers and ghosts,
 * none of which a level has.
 */
export const LEVEL_GAME_SUMMARY = 'Ride a built-in Delivery round.';

/**
 * The trainer game's title and the line under it on Delivery's own setup —
 * #2579, for the owner's approval: opened from Delivery's course picker, the
 * page is Delivery's, not the trainer game's (`StageChooser.tsx`
 * §`DeliverySetup`). A built-in level keeps {@link LEVEL_GAME_SUMMARY}.
 */
export const DELIVERY_SETUP_TITLE = 'Delivery';
export const DELIVERY_SETUP_SUMMARY = 'Ride a Delivery round on your route.';

/**
 * The route {@link hrefForGameRoute} chose, or `undefined`. Total, for
 * {@link matchHash}'s reason: `URLSearchParams` decodes a lone `%` as itself
 * rather than throwing, and an empty value is no choice.
 */
export function gameRouteFromHash(hash: string): string | undefined {
  const query = /^[^?]*\?([^#]*)/.exec(hash)?.[1];
  if (query === undefined) {
    return undefined;
  }
  const chosen = new URLSearchParams(query).get('route');
  return chosen === null || chosen === '' ? undefined : chosen;
}

/**
 * Whether the game's developer route asks for a Delivery round — #1816:
 * `#/game?delivery=on`, beside {@link hrefForGameRoute}'s `route`. A QUERY,
 * for that one's reason: it is still the game route, and nothing starts a
 * ride from a link — the rider still presses Ride, and `GameView` reads this
 * at the press. The stage chooser does not offer Delivery yet (#1818), so
 * this is how a developer, and #733's tablet step, switch it on. Only `on`
 * is a yes; anything else, or nothing, is an ordinary ride.
 */
export function gameDeliveryFromHash(hash: string): boolean {
  const query = /^[^?]*\?([^#]*)/.exec(hash)?.[1];
  return query !== undefined && new URLSearchParams(query).get('delivery') === 'on';
}

/** A game the Games tab offers — #2292. */
export type GameMode = 'delivery' | 'lap-race';

/** The games, in the order the Games page draws their cards. */
export const GAME_MODES: readonly GameMode[] = ['delivery', 'lap-race'];

/** Each game's course picker. @see DELIVERY_COURSES_ROUTE */
export function coursesRouteFor(mode: GameMode): RouteDefinition {
  return mode === 'delivery' ? DELIVERY_COURSES_ROUTE : LAP_RACE_COURSES_ROUTE;
}

/**
 * The trainer game's setup on one course with a game switched on — #2292, a
 * course chosen on a game's course picker. {@link hrefForGameRoute}'s link
 * with `play=<game>` beside `route`: a QUERY, for that one's reason. It sets
 * the setup's switch as it opens (`GameView` reads {@link gamePlayFromHash}
 * once, on mount) and nothing more — the rider can switch it off again, and
 * still presses Ride there. ⚠️ Not {@link gameDeliveryFromHash}'s
 * `delivery=on`, which is read at the press whatever the switch says.
 */
export function hrefForGamePlay(mode: GameMode, routeId: string): string {
  return `${hrefForGameRoute(routeId)}&play=${mode}`;
}

/**
 * The game {@link hrefForGamePlay} switched on, or `undefined`. Only the two
 * games' own names are one; anything else, or nothing, is an ordinary setup.
 */
export function gamePlayFromHash(hash: string): GameMode | undefined {
  const query = /^[^?]*\?([^#]*)/.exec(hash)?.[1];
  if (query === undefined) {
    return undefined;
  }
  const asked = new URLSearchParams(query).get('play');
  return GAME_MODES.find((mode) => mode === asked);
}

/** The link to one segment's effort history (#67). */
export function hrefForSegment(id: string): string {
  return hrefFor(SEGMENT_DETAIL_ROUTE, id);
}

/** The link to one planned group ride (#5132). */
export function hrefForEvent(eventId: string): string {
  return hrefFor(UPCOMING_EVENT_ROUTE, eventId);
}

/** The navigable routes of one group, in {@link ROUTES} order. */
export function routesInGroup(
  group: NavGroupId,
  offered: Offered = EVERYTHING_OFFERED,
): readonly RouteDefinition[] {
  // #1780: a feature this platform does not offer has no page in the group.
  return ROUTES.filter((route) => route.group === group && routeOffered(route.id, offered));
}

/**
 * Where a group's link goes: its first route, except More's, which opens its
 * own menu page (#1429, {@link MORE_ROUTE}) so that the tab goes where its
 * label says. Total, for the reason {@link routeById} is — a group nothing
 * belongs to lands on not-found.
 */
export function groupDestination(group: NavGroupId): RouteDefinition {
  if (group === 'more') {
    return MORE_ROUTE;
  }
  return routesInGroup(group)[0] ?? NOT_FOUND_ROUTE;
}

/**
 * What the More menu lists — #1429: every page in the group's section row,
 * with Instance after Settings, where it is otherwise reached from.
 */
export function moreMenuRoutes(offered: Offered = EVERYTHING_OFFERED): readonly RouteDefinition[] {
  const pages = routesInGroup('more', offered);
  const settings = pages.findIndex((route) => route.id === 'settings');
  // #1780: and no Instance where an instance is not offered.
  const instance = routeOffered(INSTANCE_ROUTE.id, offered) ? [INSTANCE_ROUTE] : [];
  return [...pages.slice(0, settings + 1), ...instance, ...pages.slice(settings + 1)];
}
