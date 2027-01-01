// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * Safety and privacy text is never inside a closed `<details>` — #666's second
 * criterion.
 *
 * #666 tucked each screen's longer explanation into a "More about" disclosure,
 * and since #1031 it is behind the section's ⓘ (`design/SectionHelp.tsx`) or
 * the screen's (`design/ScreenHelp.tsx`) — and the owner's ruling keeps some
 * sentences out of every one whatever their length: trainer control, what leaves the device and to
 * whom, what an erase cannot reach, the camera and anyone else in the room,
 * and Web Bluetooth's limits. A closed `<details>` is one press from hidden.
 *
 * Each view that tucks anything lists those sentences in one exported
 * constant, and {@link KEPT} maps every route in the table to its list — a
 * `Record` over `RouteId`, so a route added to the table is a compile error
 * here until somebody says what on it must stay visible, or why nothing does.
 * On first render, over both walk fixtures, every listed sentence must be on
 * its route and must have no closed `<details>` above it (other than being in
 * that disclosure's own summary, which is drawn).
 *
 * And on EVERY route, whatever its list: nothing marked `data-oyl-kept-visible`
 * — the mark the browser gate's fold rule trusts — may sit in a closed
 * disclosure, so the mark cannot be spent on text somebody later tucked; and
 * since #699's review (B1) every sentence under the mark must be one of the
 * route's own lists, so it cannot be sprinkled onto ordinary prose to buy a
 * first control a place below the fold. Nor may any summary hold a heading
 * (N5), wherever it came from.
 *
 * States the walk does not reach are mounted on their own below: Devices where
 * a browser can pair, the Camera agreed to, the Ride screen with a
 * controlled trainer eased and not released, and with control lost (N1), and
 * the game's chooser with a release refused and its HUD with a workout eased
 * and the recording service refused (#1086).
 */

import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { StoreHarness } from '@onyourleft/store/testing';

import {
  altitudeMetres,
  beatsPerMinute,
  expandWorkout,
  seconds,
  thresholdShare,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  routeProfile,
  watts,
  type RoutePoint,
  type WorkoutRescue,
} from '@onyourleft/domain';
import type { BluetoothPort } from '@onyourleft/sensors/web-bluetooth';
import { mayShowDeviceList, permissionNotice } from '@onyourleft/mobile';

import { CameraController } from '../camera/session';
import { CAMERA_NOTICE_SENTENCES, CAMERA_NOTICES } from '../camera/notice';
import { manualSchedule, scriptedCamera } from '../camera/testing';

import { GameView, type GamePort, type RidableRoute } from '../game/GameView';
import {
  HUD_LAYOUT_STORAGE_KEY,
  HUD_PANELS,
  writeHudLayout,
} from '../game/hud/hud-layout-preference';
import type { GameRenderer } from '../game/port';
import { gameTrainerFrom, type GameTrainerPort, type GradientTrainer } from '../game/trainer-port';
import { OSM_ATTRIBUTION, PUBLISHED_BASEMAP_URL } from '../map/basemap';
import { PUBLISHED_ROUTING_GRAPH_URL } from '../routing/browser-graph';
import {
  KEEP_SCREEN_ON_LABEL,
  RIDE_MAY_STOP_WITH_SCREEN_OFF,
  RIDE_NOTIFICATION_REFUSED,
} from '../ride/controller';
import { idleSnapshot, ridingSnapshot, stubRideController } from '../ride/testing';
import { LOSS_REASON } from '../ride/TrainerPanel';
import { workoutRescueHeadline } from '../workout/rescue-text';
import { HOLD_LABEL, holdReading, holdSentence, type WorkoutHold } from '../workout/hold-text';
import { RELEASE_INCOMPLETE } from '../workout/session';
import {
  ALL_ROUTES,
  hrefForFileJob,
  hrefForInstanceSection,
  hrefForSettingsGroup,
  routeById,
  type RouteDefinition,
  type RouteId,
} from '../shell/routes';
import { EVERYTHING_OFFERED } from '../shell/offered';
import { SELECTED_HEADING_ID } from '../shell/ListDetail';
import { goToHash, openRoute, selectFixtureItem } from '../testing/hierarchy-walk';
import { mount, queryAll, settle, type Mounted } from '../testing/mount';
import { sentencesIn } from '../testing/route-sentences';
import { capacitorShellSupport } from '../support/shell-support';
import { emptyTransferPort } from '../testing/transfer-port';
import { FILE_JOB_KEPT_VISIBLE, FILES_KEPT_VISIBLE } from '../transfer/TransferView';
import { ERASE_CANNOT_REACH } from '../transfer/erase-device';
import { FILE_JOBS } from '../transfer/file-jobs';
import { CAMERA_AGREED_KEPT_VISIBLE, CAMERA_KEPT_VISIBLE, CameraView } from '../views/CameraView';
import { OPERATE_AI_KEPT_VISIBLE } from '../views/OperateAnalysisPanel';
import {
  DEVICES_KEPT_VISIBLE,
  DEVICES_NO_BLUETOOTH_KEPT_VISIBLE,
  DEVICES_SHELL_KEPT_VISIBLE,
  DevicesView,
} from '../views/DevicesView';
import {
  INSTANCE_SENDS,
  INSTANCE_SENDS_LEAD,
  WRITE_UP_FRAMING_LEAD,
  WRITE_UP_FRAMING_REST,
  WRITE_UP_POSE_TEXT,
  WRITE_UP_SOURCE_TEXT,
} from '../detail/write-up';
import { ACTIVITY_DETAIL_KEPT_VISIBLE } from '../views/ActivityDetailView';
import { RACE_CONSENT_SENTENCE } from '../detail/RaceConsentSection';
import { RIDER_TEXT_DISCLOSURE_LEAD } from '../rider-text/disclosure';
import { ACTIVITIES_KEPT_VISIBLE } from '../views/ActivitiesView';
import { ANALYSIS_KEPT_VISIBLE } from '../views/AnalysisView';
import { RideView } from '../views/RideView';
import { ROUTES_KEPT_VISIBLE } from '../views/RoutesView';
import { DELIVERY_ASSIST_STAYS_HERE, SETTINGS_KEPT_VISIBLE } from '../views/SettingsView';
import { SETTINGS_GROUPS, settingsGroups } from '../views/settings/groups';
import {
  INSTANCE_CONNECTED_KEPT_VISIBLE,
  INSTANCE_KEPT_VISIBLE,
  INSTANCE_RECEIVES_KEPT_VISIBLE,
  instanceSectionKeptVisible,
} from '../views/InstanceView';
import { INSTANCE_SECTIONS } from '../views/instance-sections';
import { POPULATED_INSTANCE_SECTIONS } from '../testing/hierarchy-walk';
import { hostedKeptVisible } from '../ride-analysis/hosted-consent';
import { SCRIPTED_HOSTED_KEY } from '../ride-analysis/hosted-settings-testing';
import { WORKOUT_CONTROL_LABEL, WORKOUT_CONTROL_TEXT } from '../workout/workout-control-text';
import { MODERATION_KEPT_VISIBLE } from '../views/ModerationView';
import { SIDE_CAMERA_KEPT_VISIBLE } from '../views/SideCameraView';
import { browserSecureWindow } from '../camera/secure-window-testing';

interface Kept {
  /** Checked on the walk over BOTH fixtures. */
  readonly sentences: readonly string[];
  /** Checked on the populated walk only: the empty fixture does not render them. */
  readonly populated?: readonly string[];
  /**
   * In the view's list, and rendered only in a state neither walk reaches — each
   * is checked by a mounted case below, named in {@link reason}. They still
   * bound the `data-oyl-kept-visible` mark on this route (B1 of #699's review).
   */
  readonly elsewhere?: readonly string[];
  /** Why the walk checks no sentence on this route, or where `elsewhere` is checked. */
  readonly reason?: string;
}

const NOTHING_TUCKED = 'nothing on this route is tucked by #666';

/**
 * The Ride screen tucks nothing, and its safety text is listed here so that it
 * cannot be tucked later with every gate green (#699's review, N1): #666's
 * second criterion names trainer-control text first. Written here rather than
 * in `views/RideView.tsx` because the sentences live in `ride/`, which the
 * wiring gate watches (§4j), and a list only this test reads is not product
 * code. Fragments where a sentence carries a number.
 */
const RIDE_KEPT_VISIBLE: readonly string[] = [
  'Recorded on this device. Nothing is sent unless you switched that on.',
];

/** What the populated walk's Ride screen renders: a trainer under this app's control, in ERG. */
const RIDE_POPULATED_KEPT_VISIBLE: readonly string[] = [
  'This app has control of the trainer.',
  // #1013: the workout's refusal while no threshold is set, and the trainer's
  // range, are marked kept.
  // #3682: the refusal now offers the built-in tests.
  'Set your threshold power on the Analysis screen first, or find it with a test.',
  'This trainer accepts',
  'ERG, optional:',
  'A target is quantised to that step before it is written.',
  'A workout’s targets are a share of it, so there is no number to send without one.',
];

/** The stall rescue's own words for the eased case below — `erg-safety.ts`'s. */
const RESCUE_REASON =
  'Cadence is falling under the target, so it has been eased to let you spin back up.';

/** A controlled trainer the stall rescue has eased, whose release was refused, mid-ride. */
const RIDE_CONTROLLED_KEPT_VISIBLE: readonly string[] = [
  ...RIDE_POPULATED_KEPT_VISIBLE,
  'Not released',
  // #1048: the notice's sentence carries the mark, so its words are listed.
  RELEASE_INCOMPLETE,
  'Eased',
  RESCUE_REASON,
  'comes back by itself once your cadence has held steady for',
  'Press End ERG to leave it off.',
  KEEP_SCREEN_ON_LABEL,
  RIDE_MAY_STOP_WITH_SCREEN_OFF,
  RIDE_NOTIFICATION_REFUSED,
];

/**
 * A running workout's heart-rate hold — #1240. Trainer-control text: it says
 * what the trainer is being told and why, so it may never be tucked.
 */
const RIDE_HOLD: WorkoutHold = {
  reason: 'lowered',
  range: { low: beatsPerMinute(130), high: beatsPerMinute(140) },
  target: 165,
};
const RIDE_HOLD_KEPT_VISIBLE: readonly string[] = [
  HOLD_LABEL,
  holdSentence(RIDE_HOLD),
  holdReading(RIDE_HOLD),
  // A loaded workout owns the target (#605), which the ERG form says, kept.
  'End the workout to set a target by hand.',
  // D4, #3837: the safety notice that stands while a workout runs.
  WORKOUT_CONTROL_LABEL,
  WORKOUT_CONTROL_TEXT,
];

/** A controllable trainer this app does not hold, after the link dropped. */
const RIDE_UNCONTROLLED_KEPT_VISIBLE: readonly string[] = [
  'This app does not have control of the trainer.',
  // #1013: the rest of the control sentence, now marked kept.
  // #3616: a workout's Ride asks for control itself, so the button is for ERG.
  'Ask for it to set ERG; a workout or the trainer game asks when you press Ride.',
  'Control lost',
  LOSS_REASON['link-lost'],
  // #3616: no "Ask the trainer for control first" any more — the workout's
  // Ride asks — so what this walk's workout panel keeps is the threshold's.
  // #3682: the refusal now offers the built-in tests.
  'Set your threshold power on the Analysis screen first, or find it with a test.',
  'A workout’s targets are a share of it, so there is no number to send without one.',
];

/**
 * The game's chooser with a trainer whose release was refused — #1086. The
 * chooser says so above Ride (`StageChooser.tsx`, #372). Written here, as
 * the Ride screen's are, because `game/` is watched by the wiring gate.
 */
const GAME_CHOOSER_KEPT_VISIBLE: readonly string[] = ['Not released', RELEASE_INCOMPLETE];

/** A stall rescue holding a running workout's target down at the trainer's lowest. */
const GAME_STALLED: WorkoutRescue = {
  kind: 'floor',
  reason: 'Pedalling has stopped, so the target has been dropped to the trainer’s lowest.',
};

/**
 * A game ride's HUD with a workout's target eased (#585) and the recording
 * service refused (#647) — #1086. Both stand in the HUD's notice cell.
 */
const GAME_RIDING_KEPT_VISIBLE: readonly string[] = [
  'Eased',
  workoutRescueHeadline(GAME_STALLED),
  KEEP_SCREEN_ON_LABEL,
  RIDE_MAY_STOP_WITH_SCREEN_OFF,
];

/** Every route in the table, and what on it must stay on the screen. */
const KEPT: Record<RouteId, Kept> = {
  // #3642: the route opens on its list of groups; each group's own sentences
  // are checked in that group, on both walks, by the case below.
  settings: {
    sentences: [],
    elsewhere: SETTINGS_KEPT_VISIBLE,
    reason:
      'Settings opens on its list of groups; each group’s kept sentences are checked in the group that holds their control, by the walk of every group below',
  },
  camera: {
    sentences: [
      ...CAMERA_KEPT_VISIBLE.filter((sentence) => !CAMERA_AGREED_KEPT_VISIBLE.includes(sentence)),
      // #1013: the camera's own state before it is agreed to — that it has never
      // been on and has captured nothing — which both walks render.
      CAMERA_NOTICES['no-consent'].explanation,
    ],
    // #1013: a camera notice is kept whole; the walk meets only `no-consent`.
    elsewhere: [...CAMERA_AGREED_KEPT_VISIBLE, ...CAMERA_NOTICE_SENTENCES],
    reason:
      '“Your own computer” and the side camera’s pictures on the instance render only once the camera is agreed to, which the walk never does; it is mounted agreed below',
  },
  'side-camera': { sentences: SIDE_CAMERA_KEPT_VISIBLE },
  // #3648: the route opens on its list of jobs; each job's own sentences are
  // checked in that job, on both walks, by the case below. The walk hands
  // Files a store holding one ride, so the export job's own privacy sentence
  // is on it (#699's review, N2).
  transfer: {
    sentences: [],
    elsewhere: FILES_KEPT_VISIBLE,
    reason:
      'Files opens on its list of jobs; each job’s kept sentences are checked in the job that holds their control, by the walk of every job below',
  },
  devices: {
    // #1023: the walk hands Devices a browser with no Bluetooth, whose status
    // is one line with its "more"; where pairing works and what still works
    // here are kept on the screen after it.
    sentences: DEVICES_NO_BLUETOOTH_KEPT_VISIBLE,
    elsewhere: [...DEVICES_KEPT_VISIBLE, ...DEVICES_SHELL_KEPT_VISIBLE],
    reason:
      'the can-pair states, where the disclosure is, are mounted below — a browser with DEVICES_KEPT_VISIBLE and the Android shell with DEVICES_SHELL_KEPT_VISIBLE',
  },
  segments: {
    sentences: [],
    reason:
      'what it tucks is how segments and matching work; the privacy notes about a segment’s visibility are outcome messages, rendered after a save and never in a disclosure',
  },
  home: { sentences: [], reason: NOTHING_TUCKED },
  ride: {
    sentences: RIDE_KEPT_VISIBLE,
    populated: RIDE_POPULATED_KEPT_VISIBLE,
    elsewhere: [
      ...RIDE_CONTROLLED_KEPT_VISIBLE,
      ...RIDE_UNCONTROLLED_KEPT_VISIBLE,
      ...RIDE_HOLD_KEPT_VISIBLE,
    ],
    reason:
      'the release, the stall rescue, the recording-service notices and a lost control render only in states the walk does not reach; two mounted cases below cover them',
  },
  game: {
    sentences: [],
    // #1086: the release refused, the workout eased and the recording service
    // refused render only with a trainer and a ride the walk does not have.
    elsewhere: [...GAME_CHOOSER_KEPT_VISIBLE, ...GAME_RIDING_KEPT_VISIBLE],
    reason:
      'what it tucks (#1011) is how the loadout works and where the realistic world goes when it cannot load; every trainer notice and #503’s promise stay boxes above Ride. Its safety notices render only in states the walk does not reach; two mounted cases below cover them',
  },
  workouts: {
    sentences: [],
    reason:
      'it tucks the import form (#3649), a rarely used action, in a closed disclosure under the builder; its one privacy sentence, that the file is read on this device and never sent, is about the file picker beside it and is on screen whenever that picker is, so none is kept-visible. Nothing that changes a trainer is tucked',
  },
  activities: { sentences: ACTIVITIES_KEPT_VISIBLE },
  analysis: { sentences: ANALYSIS_KEPT_VISIBLE },
  // #1442: who can see a shared route is said beside a CHOSEN route, where
  // *Who can see it* is; the walk chooses none, so it is mounted below.
  routes: {
    sentences: [],
    elsewhere: ROUTES_KEPT_VISIBLE,
    reason:
      'the sharing warning renders only beside a chosen route; a mounted case below chooses one',
  },
  about: { sentences: [], reason: `${NOTHING_TUCKED}: it is the page of prose` },
  credits: { sentences: [], reason: `${NOTHING_TUCKED}: it is the page of prose` },
  more: { sentences: [], reason: `${NOTHING_TUCKED}: it is a list of links (#1429)` },
  // #3683: three questions and a suggestion; nothing on it is in a disclosure.
  'find-threshold': { sentences: [], reason: `${NOTHING_TUCKED}: it asks three questions` },
  // #2292: two cards, and each game's list of courses.
  games: { sentences: [], reason: `${NOTHING_TUCKED}: it is a card for each game` },
  'delivery-courses': { sentences: [], reason: `${NOTHING_TUCKED}: it is a list of courses` },
  'lap-race-courses': { sentences: [], reason: `${NOTHING_TUCKED}: it is a list of courses` },
  // #778: what an instance receives, before sign-in and after; and, once
  // connected (the populated walk), what disconnecting does and does not do.
  // #4015: before sign-in only its one-line summary is kept; the whole list
  // is folded under it, and kept once connected (`INSTANCE_CONNECTED_KEPT_VISIBLE`).
  // #1251: and, signed in with a key held, the hosted service's section —
  // who could read the key, and the whole consent beside its switch.
  // #3650: connected, the list of sections and what the instance receives are
  // drawn; every other kept sentence is in the section that holds its
  // control, mounted and hidden until it is chosen, and is checked in that
  // section by the per-section case below.
  instance: {
    sentences: INSTANCE_KEPT_VISIBLE,
    populated: INSTANCE_RECEIVES_KEPT_VISIBLE,
    elsewhere: [
      ...INSTANCE_CONNECTED_KEPT_VISIBLE,
      ...hostedKeptVisible(SCRIPTED_HOSTED_KEY.origin),
    ],
    reason:
      'once connected each section’s own sentences are checked in that section, opened, by the #3650 case',
  },
  // #955: that every action is logged, and the log outlives an erased account
  // — on the page a moderator acts from (the populated walk; the empty one is
  // an account that moderates nothing, which acts on nothing).
  moderation: {
    sentences: [],
    populated: MODERATION_KEPT_VISIBLE,
    reason: 'the empty walk is an account that moderates nothing, so the page has no action on it',
  },
  // #2603: the owner's log and a list of sections to come, which acts on
  // nothing; #2611: the owner's (the populated walk) AI backend — that a
  // rider's key is their own, and that a check may slow a rider's write-up.
  operate: {
    sentences: [],
    populated: OPERATE_AI_KEPT_VISIBLE,
    reason: 'the empty walk is an account that owns nothing, so the page has no section on it',
  },
  // #5132: a list of planned rides, and one of them.
  upcoming: { sentences: [], reason: NOTHING_TUCKED },
  'upcoming-event': { sentences: [], reason: NOTHING_TUCKED },
  'route-builder': { sentences: [], reason: NOTHING_TUCKED },
  'route-editor': { sentences: [], reason: NOTHING_TUCKED },
  // #2889: three ways to choose a start, and the press.
  'open-world': { sentences: [], reason: NOTHING_TUCKED },
  'activity-detail': {
    sentences: [],
    // #805, carried from #831's review: what leaves the device, and when, on
    // the ride's page. Since #1103 that is the instance paragraph alone: the
    // own-computer ask and its words (ADR 0035 D-9 B) are gone.
    // #793: what the "may be raced" box allows, and that sharing is not it.
    populated: [
      // #1102: what a write-up asked of the rider's instance sends (#1104 B3).
      // The populated fixture is signed in to an instance.
      `${INSTANCE_SENDS_LEAD} ${INSTANCE_SENDS}`,
      RACE_CONSENT_SENTENCE,
      // #836: the note box's disclosure (ADR 0040 D-11) — where the note goes.
      // #4009: its lead only; the rest is behind *How notes are used* on a
      // ride's page, and whole on Settings → AI analysis, where it is kept.
      RIDER_TEXT_DISCLOSURE_LEAD,
      // #1013: the write-up's framing (ADR 0035 D-9 A), and what a shared copy
      // would hide.
      WRITE_UP_FRAMING_LEAD,
      WRITE_UP_FRAMING_REST,
      ...ACTIVITY_DETAIL_KEPT_VISIBLE,
    ],
    // #1013: where the write-up came from, what it was sent and what it leaves
    // out — the fixture's write-up says one of each.
    elsewhere: [
      ...Object.values(WRITE_UP_SOURCE_TEXT),
      ...Object.values(WRITE_UP_POSE_TEXT),
      'could not be analysed, so the write-up says nothing about',
    ],
    reason:
      'the empty walk opens a ride that is not on the device, so nothing of the write-up renders there',
  },
  'segment-detail': { sentences: [], reason: NOTHING_TUCKED },
  'not-found': { sentences: [], reason: NOTHING_TUCKED },
};

/**
 * The six `notes` the shell renders below a view, written out LITERALLY — #993's
 * review. They used to be read from the route table, which let the table
 * classify its own sentences: moving one into `help` (a closed disclosure)
 * went unnoticed. Now the table must still list exactly these as notes, and
 * each is checked drawn and reachable on its route.
 */
const NOTES: Partial<Record<RouteId, readonly string[]>> = {
  ride: ['Recorded on this device. Nothing is sent unless you switched that on.'],
  routes: [
    'A route is private until you say otherwise, and one that starts inside a privacy zone ' +
      'cannot be shared at all.',
  ],
  camera: ['Pictures and ride details stay on this device unless you turn on sending them below.'],
  settings: [
    'Each setting that sends something says so beside it, and nothing here changes what a ride recorded.',
  ],
  instance: ['Your rides stay on this device.'],
  'side-camera': ['This phone keeps nothing about you afterwards.'],
};

/** A route's list with its literal `notes` added — #993. */
function withNotes(route: RouteDefinition): Kept {
  const kept = KEPT[route.id];
  const notes = (NOTES[route.id] ?? []).filter((note) => !kept.sentences.includes(note));
  return { ...kept, sentences: [...kept.sentences, ...notes] };
}

/** Every sentence a route lists, in every state — what bounds its marks. */
function everyListed(kept: Kept): readonly string[] {
  return [...kept.sentences, ...(kept.populated ?? []), ...(kept.elsewhere ?? [])];
}

let mounted: Mounted | undefined;
let harness: StoreHarness | undefined;

afterEach(async () => {
  mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await harness?.destroy();
  harness = undefined;
  globalThis.location.hash = '';
});

function normalise(text: string | null): string {
  return (text ?? '').replace(/\s+/g, ' ').trim();
}

/** The deepest elements whose text holds `sentence`. */
function holders(root: Element, sentence: string): Element[] {
  return [...root.querySelectorAll('*')].filter(
    (element) =>
      normalise(element.textContent).includes(sentence) &&
      ![...element.children].some((child) => normalise(child.textContent).includes(sentence)),
  );
}

/** The closed `<details>` that hides `element`, or `undefined` when it is drawn. */
function closedAbove(element: Element): Element | undefined {
  for (let node: Element | null = element; node !== null; node = node.parentElement) {
    const parent = node.parentElement;
    if (
      parent?.tagName === 'DETAILS' &&
      !parent.hasAttribute('open') &&
      node.tagName !== 'SUMMARY'
    ) {
      return parent;
    }
  }
  return undefined;
}

/**
 * The `aria-hidden` element above `element` (or `element` itself), or
 * `undefined` when assistive technology can reach it — #942. A sentence
 * drawn on the screen and hidden from a screen reader is kept visible to
 * half the riders it is kept for, and an illustration's wrapper is exactly
 * where one could land: art is `aria-hidden` (epic #935, principle 1).
 */
function ariaHiddenAbove(element: Element): Element | undefined {
  return element.closest('[aria-hidden="true"]') ?? undefined;
}

/** Every fault with a list of sentences on a rendered page. */
function keptVisibleFaults(root: Element, sentences: readonly string[]): string[] {
  const faults: string[] = [];
  for (const sentence of sentences) {
    const found = holders(root, sentence);
    if (found.length === 0) {
      faults.push(`not on the page: “${sentence}”`);
    }
    for (const element of found) {
      const hidden = closedAbove(element);
      if (hidden !== undefined) {
        faults.push(
          `tucked in a closed disclosure (“${normalise(hidden.querySelector('summary')?.textContent ?? '')}”): “${sentence}”`,
        );
      }
      if (ariaHiddenAbove(element) !== undefined) {
        faults.push(`hidden from assistive technology by aria-hidden: “${sentence}”`);
      }
    }
  }
  for (const marked of root.querySelectorAll('[data-oyl-kept-visible]')) {
    if (closedAbove(marked) !== undefined) {
      faults.push(`marked data-oyl-kept-visible and tucked: “${normalise(marked.textContent)}”`);
    }
    if (ariaHiddenAbove(marked) !== undefined) {
      faults.push(
        `marked data-oyl-kept-visible and under aria-hidden: “${normalise(marked.textContent)}”`,
      );
    }
  }
  return faults;
}

/**
 * Every sentence inside a `data-oyl-kept-visible` element that the route's own
 * lists do not name — #699's review, B1. The browser gate lets a first control
 * sit below the fold behind marked text on the routes it allows, so the mark
 * must not be spendable on ordinary prose: a marked sentence is one somebody
 * listed as safety or privacy text. A sentence is named when it holds a listed
 * fragment, or a listed entry of several sentences holds it.
 *
 * ⚠️ It reads what the walk and the mounted cases RENDER, so a mark on a
 * branch none of them reaches is not checked — Settings' "no map configured"
 * sentence is one such, in a build with no basemap.
 */
function unlistedMarkedSentences(root: Element, listed: readonly string[]): string[] {
  const entries = listed.map(normalise);
  const faults: string[] = [];
  for (const marked of root.querySelectorAll('[data-oyl-kept-visible]')) {
    // A `StatusMessage`'s glyph and label run into its sentence as one block
    // of text; the label is the tone's word, not the sentence that is kept.
    const words = marked.cloneNode(true) as Element;
    for (const label of words.querySelectorAll('.oyl-status__glyph, .oyl-status__label')) {
      label.remove();
    }
    for (const sentence of sentencesIn(words)) {
      if (!entries.some((entry) => sentence.includes(entry) || entry.includes(sentence))) {
        faults.push(`marked data-oyl-kept-visible and in no list: “${sentence}”`);
      }
    }
  }
  return faults;
}

/**
 * A heading inside a `<summary>` anywhere on the page — #699's review, N5.
 * `SectionHelp`'s and `ScreenHelp`'s summaries hold a glyph and a hidden name
 * and no slot for one, and a `StatusMessage`'s `more.summary` and
 * `SensorPairing`'s summary are two other places one could arrive: a heading
 * inside a summary is exposed differently by different browser and
 * screen-reader pairings (#654's re-review §5, scottohara.me 2022).
 */
const HEADING_IN_SUMMARY = 'summary :is(h1, h2, h3, h4, h5, h6, [role="heading"])';

function headingsInSummaries(root: Element): string[] {
  return [...root.querySelectorAll(HEADING_IN_SUMMARY)].map(
    (heading) => `a heading inside a summary: “${normalise(heading.textContent)}”`,
  );
}

const KEPT_MARK = '[data-oyl-kept-visible]';

/**
 * Every listed sentence on the page that no `data-oyl-kept-visible` element
 * holds — #1048, the reverse of {@link unlistedMarkedSentences}. The mark is
 * what the browser gate's fold rule and prose budget read, so a kept sentence
 * that lost it would be measured as ordinary prose while this file still
 * called it kept. A sentence not on the page is {@link keptVisibleFaults}'
 * finding, not this one's.
 */
function unmarkedListedSentences(root: Element, sentences: readonly string[]): string[] {
  const faults: string[] = [];
  for (const sentence of sentences) {
    if (holders(root, sentence).some((element) => element.closest(KEPT_MARK) === null)) {
      faults.push(`listed as kept visible and not marked data-oyl-kept-visible: “${sentence}”`);
    }
  }
  return faults;
}

/** Every fault the whole rule finds on a page: the list, the mark, and the summary. */
function allFaults(root: Element, kept: readonly string[], listed: readonly string[]): string[] {
  return [
    ...keptVisibleFaults(root, kept),
    ...unmarkedListedSentences(root, kept),
    ...unlistedMarkedSentences(root, listed),
    ...headingsInSummaries(root),
  ];
}

async function open(route: RouteDefinition, populated: boolean): Promise<Element> {
  const transfer = await emptyTransferPort({ withRide: route.id === 'transfer' });
  harness = transfer.harness;
  mounted = await openRoute(route, populated, undefined, {
    transfer: transfer.port,
    basemap: { archiveUrl: PUBLISHED_BASEMAP_URL, attribution: OSM_ATTRIBUTION },
    routingGraph: { manifestUrl: PUBLISHED_ROUTING_GRAPH_URL },
  });
  expect(document.querySelector('h1')?.textContent).toBe(route.title);
  const main = document.querySelector('main');
  if (main === null) throw new Error('the shell rendered no main');
  return main;
}

/** A flat four-kilometre route for the game cases — #1086. */
function gameRoute(): RidableRoute {
  const points: RoutePoint[] = [];
  for (let index = 0; index <= 400; index += 1) {
    points.push({
      position: geographicPosition(
        degreesLatitude(51.5 + (index * 10) / 111_320),
        degreesLongitude(-0.12),
      ),
      elevation: altitudeMetres(10),
    });
  }
  return { id: 'route-flat', name: 'Flat', profile: routeProfile(points), attempts: 0 };
}

const GAME_PORT: GamePort = {
  listRoutes: () => Promise.resolve([gameRoute()]),
  loadGhost: () => Promise.resolve(undefined),
  readSensors: () => ({
    rider: { power: watts(230), live: true, paired: true },
    cadence: { value: 90, live: true, paired: true },
    heartRate: { value: 140, live: true, paired: true },
  }),
};

const GAME_RENDERER: GameRenderer = {
  loadRealisticWorld: () => Promise.reject(new Error('no realistic world was chosen')),
  create: () => ({
    hasContext: true,
    prepare: () => Promise.resolve(),
    render: () => undefined,
    setQuality: () => undefined,
    setRiderKit: () => undefined,
    setSeason: () => undefined,
    resize: () => undefined,
    destroy: () => undefined,
  }),
};

/**
 * A trainer port for the game cases: a ready trainer this app holds, owned by
 * a running workout only when `workoutRunning` says so. A refused release ends
 * the workout (§4h), so the chooser's case is `ready` and the HUD's eased case
 * is the only one with a workout running.
 */
function gameTrainer(state: {
  readonly releaseFault?: string;
  readonly rescue?: WorkoutRescue;
  readonly mayStop?: boolean;
  readonly workoutRunning?: boolean;
}): GameTrainerPort {
  return {
    askForControlOnRide: () => Promise.resolve(),
    workoutRescue: () => state.rescue,
    recordingMayStop: () => state.mayStop ?? false,
    gameRideEnded: () => undefined,
    rideMovingSeconds: () => undefined,
    watchRide: () => () => undefined,
    readTrainer: () =>
      gameTrainerFrom(
        {
          paired: true,
          controllable: true,
          canSimulate: true,
          hasControl: true,
          ...(state.releaseFault === undefined ? {} : { releaseFault: state.releaseFault }),
        },
        {
          setSimulationParameters: () => Promise.resolve(),
          letGo: () => Promise.resolve({ kind: 'stopped' as const }),
        } satisfies GradientTrainer,
        state.workoutRunning ?? false,
      ),
  };
}

/** Animation frames held for the test to run, half a second of ride each. */
function rideFrames(): { pump: (frames: number) => Promise<void> } {
  const pending: FrameRequestCallback[] = [];
  let nowMs = 1_000_000;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    pending.push(callback);
    return pending.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  vi.spyOn(performance, 'now').mockImplementation(() => nowMs);
  return {
    pump: async (frames) => {
      for (let index = 0; index < frames; index += 1) {
        const next = pending.shift();
        if (next === undefined) return;
        nowMs += 500;
        await act(async () => {
          next(nowMs);
          await Promise.resolve();
        });
      }
    },
  };
}

/** Press the button whose text starts with `label`, and let React settle. */
async function pressButton(label: string): Promise<void> {
  const button = queryAll<HTMLButtonElement>(document.body, 'button').find((each) =>
    (each.textContent ?? '').startsWith(label),
  );
  if (button === undefined) throw new Error(`no "${label}" button`);
  await act(async () => {
    button.click();
    await Promise.resolve();
  });
  await settle();
}

describe('#666 — safety and privacy sentences are never in a closed disclosure', () => {
  it('the route table lists exactly the literal notes, and nothing else as one (#993)', () => {
    for (const route of ALL_ROUTES) {
      expect(route.notes ?? [], `${route.id} notes`).toEqual(NOTES[route.id] ?? []);
    }
  });

  for (const data of ['empty', 'populated'] as const) {
    for (const route of ALL_ROUTES) {
      it(`${route.id} (${route.path}), ${data}`, async () => {
        const kept = withNotes(route);
        if (kept.sentences.length === 0) {
          expect(kept.reason, `${route.id} lists nothing and gives no reason`).toBeTruthy();
        }
        const main = await open(route, data === 'populated');
        const sentences = [
          ...kept.sentences,
          ...(data === 'populated' ? (kept.populated ?? []) : []),
        ];
        expect(allFaults(main, sentences, everyListed(kept))).toEqual([]);
      });
    }
  }

  /*
   * #3642: Settings is a list of groups, each a selection of the same route.
   * Every group is opened on both walks, and each group's own sentences
   * (`settings/groups.ts` §`keptVisible`) must be in THAT group — the one that
   * holds their control — with no closed `<details>` above them. The lists
   * together are exactly what `SETTINGS_KEPT_VISIBLE` exports.
   */
  it('Settings: the groups’ lists are exactly the screen’s kept sentences (#3642)', () => {
    expect(SETTINGS_GROUPS.flatMap((group) => group.keptVisible)).toEqual(SETTINGS_KEPT_VISIBLE);
    expect(SETTINGS_KEPT_VISIBLE.length).toBeGreaterThan(10);
  });

  for (const data of ['empty', 'populated'] as const) {
    for (const group of settingsGroups(EVERYTHING_OFFERED)) {
      it(`Settings → ${group.id}, ${data}: its kept sentences are in it, never tucked (#3642)`, async () => {
        const route = routeById('settings');
        const main = await open(route, data === 'populated');
        await goToHash(hrefForSettingsGroup(group.id));
        expect(document.getElementById(SELECTED_HEADING_ID)?.textContent).toBe(
          group.label(EVERYTHING_OFFERED),
        );
        const kept = withNotes(route);
        expect(
          allFaults(main, [...kept.sentences, ...group.keptVisible], everyListed(kept)),
        ).toEqual([]);
      });
    }
  }

  /*
   * #3645: the assist sections, renamed as help, each still say under their
   * own switches that they change nothing else — the sentence twice in Games
   * and world, once in each section, neither under a closed disclosure. The
   * per-group case above finds the sentence once and stops.
   */
  for (const data of ['empty', 'populated'] as const) {
    it(`Settings → games-and-world, ${data}: the assists’ sentence is under each of them, visible (#3645)`, async () => {
      const main = await open(routeById('settings'), data === 'populated');
      await goToHash(hrefForSettingsGroup('games-and-world'));
      const found = holders(main, DELIVERY_ASSIST_STAYS_HERE);
      expect(
        found.map((each) => each.closest('section')?.querySelector('h3')?.textContent),
      ).toEqual(['Help in Delivery', 'Help in a lap race']);
      for (const each of found) expect(closedAbove(each)).toBeUndefined();
    });
  }

  /*
   * #3648: Files is a list of four jobs, each a selection of the same route.
   * Every job is opened on both walks, over a store holding one ride, and each
   * job's own sentences (`FILE_JOB_KEPT_VISIBLE`) must be in THAT job, drawn:
   * no closed `<details>` above them and nothing `hidden` — Files keeps an
   * import mounted and hidden while another job is chosen, so a sentence found
   * only there is not on the screen.
   */
  it('Files: the jobs’ lists are exactly the screen’s kept sentences (#3648)', () => {
    expect(FILE_JOBS.flatMap((job) => FILE_JOB_KEPT_VISIBLE[job.id])).toEqual(FILES_KEPT_VISIBLE);
    expect(FILE_JOB_KEPT_VISIBLE.erase).toEqual(expect.arrayContaining([...ERASE_CANNOT_REACH]));
  });

  for (const data of ['empty', 'populated'] as const) {
    for (const job of FILE_JOBS) {
      it(`Files → ${job.id}, ${data}: its kept sentences are in it, never tucked (#3648)`, async () => {
        const route = routeById('transfer');
        const main = await open(route, data === 'populated');
        await goToHash(hrefForFileJob(job.id));
        expect(document.getElementById(SELECTED_HEADING_ID)?.textContent).toBe(job.label);
        const kept = withNotes(route);
        const sentences = [...kept.sentences, ...FILE_JOB_KEPT_VISIBLE[job.id]];
        expect(allFaults(main, sentences, everyListed(kept))).toEqual([]);
        const hidden = sentences.filter((sentence) =>
          holders(main, sentence).every((element) => element.closest('[hidden]') !== null),
        );
        expect(hidden, 'kept sentences found only where nothing is drawn').toEqual([]);
      });
    }
  }

  /*
   * #3650: connected, the Instance screen is a list of sections, each a
   * selection of the same route, every one mounted and `hidden` until chosen.
   * On the list and on every section the fixture lists, what the instance
   * receives is drawn — never only where nothing is drawn — and each
   * section's own sentences are drawn in THAT section.
   */
  it('Instance: the sections’ lists and what it receives are the connected screen’s kept sentences (#3650)', () => {
    const own = instanceSectionKeptVisible(SCRIPTED_HOSTED_KEY.origin);
    expect(
      new Set([
        ...INSTANCE_RECEIVES_KEPT_VISIBLE,
        ...INSTANCE_SECTIONS.flatMap((section) =>
          section.id === 'hosted-model' ? [] : own[section.id],
        ),
      ]),
    ).toEqual(new Set(INSTANCE_CONNECTED_KEPT_VISIBLE));
  });

  for (const section of [undefined, ...POPULATED_INSTANCE_SECTIONS]) {
    it(`Instance, connected → ${section ?? 'the list'}: what it receives, and the section’s own, are drawn (#3650)`, async () => {
      const route = routeById('instance');
      const main = await open(route, true);
      if (section !== undefined) {
        await goToHash(hrefForInstanceSection(section));
        expect(
          document
            .getElementById(SELECTED_HEADING_ID)
            ?.closest('[data-oyl-instance-section]')
            ?.getAttribute('data-oyl-instance-section'),
        ).toBe(section);
      }
      const kept = withNotes(route);
      const sentences = [
        ...kept.sentences,
        ...INSTANCE_RECEIVES_KEPT_VISIBLE,
        ...(section === undefined
          ? []
          : instanceSectionKeptVisible(SCRIPTED_HOSTED_KEY.origin)[section]),
      ];
      expect(allFaults(main, sentences, everyListed(kept))).toEqual([]);
      const hidden = sentences.filter((sentence) =>
        holders(main, sentence).every((element) => element.closest('[hidden]') !== null),
      );
      expect(hidden, 'kept sentences found only where nothing is drawn').toEqual([]);
    });
  }

  it('Routes, with a route chosen: who can see a shared route stays out of its ⓘ (#1442)', async () => {
    const route = routeById('routes');
    const main = await open(route, true);
    expect(await selectFixtureItem(route)).toBe(true);
    expect(main.querySelector('select[name="visibility"]')).not.toBeNull();
    const kept = withNotes(route);
    expect(allFaults(main, [...kept.sentences, ...ROUTES_KEPT_VISIBLE], everyListed(kept))).toEqual(
      [],
    );
  });

  it('Activities, with a ride chosen: its page in the detail pane keeps what the ride’s own page keeps (#1439)', async () => {
    // The walk chooses no ride, and the chosen ride's pane IS the ride's page
    // since #1439 — with every sentence `activity-detail` holds visible.
    const route = routeById('activities');
    const main = await open(route, true);
    expect(await selectFixtureItem(route)).toBe(true);
    for (let turn = 0; turn < 10 && main.querySelector('.oyl-race-consent') === null; turn += 1) {
      await settle();
    }
    const ride = KEPT['activity-detail'];
    const kept = [...withNotes(route).sentences, ...(ride.populated ?? [])];
    expect(
      main.querySelector('.oyl-race-consent'),
      'the ride’s page did not render',
    ).not.toBeNull();
    expect(allFaults(main, kept, [...everyListed(withNotes(route)), ...everyListed(ride)])).toEqual(
      [],
    );
  });

  it('Devices, where a browser can pair: the one-gesture sentence and the limits stay out of its disclosure', async () => {
    const working: BluetoothPort = {
      getAvailability: async () => Promise.resolve(true),
      requestDevice: async () => Promise.reject(new Error('no chooser in a test')),
    };
    mounted = await mount(
      <main>
        <DevicesView
          capabilities={{ bluetooth: working, secureContext: true }}
          controller={stubRideController(idleSnapshot()).controller}
        />
      </main>,
    );
    await settle();
    const main = document.querySelector('main');
    if (main === null) throw new Error('no main');
    expect(main.querySelector('details'), 'the can-pair state has no disclosure').not.toBeNull();
    expect(allFaults(main, DEVICES_KEPT_VISIBLE, everyListed(KEPT.devices))).toEqual([]);
  });

  it('Devices in the Android shell, where it can pair: the one-gesture sentence and the phone’s limit stay out of its disclosure (#1048)', async () => {
    const shell = capacitorShellSupport({
      availability: async () => Promise.resolve({ kind: 'available' }),
      notice: (availability) => permissionNotice(availability, 'android'),
      mayShowDeviceList,
    });
    mounted = await mount(
      <main>
        <DevicesView
          capabilities={{ bluetooth: undefined, secureContext: true }}
          shell={shell}
          controller={stubRideController(idleSnapshot()).controller}
        />
      </main>,
    );
    await settle();
    const main = document.querySelector('main');
    if (main === null) throw new Error('no main');
    expect(main.querySelector('details'), 'the can-pair state has no disclosure').not.toBeNull();
    expect(allFaults(main, DEVICES_SHELL_KEPT_VISIBLE, everyListed(KEPT.devices))).toEqual([]);
  });

  it('Camera, agreed to: what is sent to the rider’s own computer, and to their instance, stays out of any disclosure', async () => {
    const controller = new CameraController({
      secureWindow: browserSecureWindow(),
      port: scriptedCamera().port,
      schedule: manualSchedule().schedule,
    });
    controller.agree({ acknowledgedBystanders: true, allowLocal: true });
    mounted = await mount(
      <main>
        <CameraView
          controller={controller}
          // #1106: signed in to an instance, so its section and what it says is sent are there.
          sidePictures={{
            sideInstanceOrigin: () => 'https://rides.example',
            askHostedPictureService: () => Promise.resolve({ kind: 'none' }),
          }}
        />
      </main>,
    );
    await settle();
    const main = document.querySelector('main');
    if (main === null) throw new Error('no main');
    expect(allFaults(main, CAMERA_KEPT_VISIBLE, everyListed(KEPT.camera))).toEqual([]);
  });

  it('Ride, a controlled trainer eased by the stall rescue whose release was refused, mid-ride', async () => {
    const riding = ridingSnapshot();
    const stub = stubRideController({
      ...riding,
      keepAliveFailed: true,
      notificationNotice: RIDE_NOTIFICATION_REFUSED,
      trainer: {
        ...riding.trainer,
        releaseFault: RELEASE_INCOMPLETE,
        ergRescue: {
          target: watts(150),
          holding: 'relief',
          reason: RESCUE_REASON,
          pending: undefined,
        },
      },
    });
    mounted = await mount(
      <main>
        <RideView controller={stub.controller} />
      </main>,
    );
    await settle();
    const main = document.querySelector('main');
    if (main === null) throw new Error('no main');
    expect(allFaults(main, RIDE_CONTROLLED_KEPT_VISIBLE, everyListed(KEPT.ride))).toEqual([]);
  });

  it('Ride, a workout’s heart-rate hold (#1240)', async () => {
    const riding = ridingSnapshot();
    const timeline = expandWorkout({
      name: 'Hold',
      blocks: [
        {
          kind: 'heart-rate-hold',
          seconds: seconds(1800),
          range: RIDE_HOLD.range,
          startShare: thresholdShare(0.5),
          ceilingShare: thresholdShare(0.8),
        },
      ],
    });
    const stub = stubRideController({
      ...riding,
      workout: {
        name: 'Hold',
        status: 'running',
        elapsedSeconds: 300,
        totalSeconds: 1800,
        holdingWatts: 165,
        nowRiding: '30 min holding 130–140 bpm',
        fault: undefined,
        rescue: undefined,
        hold: RIDE_HOLD,
        timeline,
      },
    });
    mounted = await mount(
      <main>
        <RideView controller={stub.controller} />
      </main>,
    );
    await settle();
    const main = document.querySelector('main');
    if (main === null) throw new Error('no main');
    expect(allFaults(main, RIDE_HOLD_KEPT_VISIBLE, everyListed(KEPT.ride))).toEqual([]);
  });

  it('Ride, a controllable trainer this app lost control of', async () => {
    const riding = ridingSnapshot();
    const stub = stubRideController({
      ...idleSnapshot(),
      trainer: {
        ...riding.trainer,
        hasControl: false,
        target: { kind: 'none' },
        lost: 'link-lost',
      },
    });
    mounted = await mount(
      <main>
        <RideView controller={stub.controller} />
      </main>,
    );
    await settle();
    const main = document.querySelector('main');
    if (main === null) throw new Error('no main');
    expect(allFaults(main, RIDE_UNCONTROLLED_KEPT_VISIBLE, everyListed(KEPT.ride))).toEqual([]);
  });

  it('the game’s chooser, a trainer whose release was refused (#1086)', async () => {
    mounted = await mount(
      <main>
        <GameView
          port={GAME_PORT}
          trainer={gameTrainer({ releaseFault: RELEASE_INCOMPLETE })}
          renderer={() => Promise.resolve(GAME_RENDERER)}
        />
      </main>,
    );
    await settle();
    const main = document.querySelector('main');
    if (main === null) throw new Error('no main');
    // The state production reaches: the refused release ended the workout, so
    // the trainer is `ready` and #503's promise stands beside *Not released*.
    expect(main.textContent, 'the trainer is ready, no workout running').toContain(
      'Your trainer will follow this route’s hills: the gradient is sent to it as you ride.',
    );
    expect(allFaults(main, GAME_CHOOSER_KEPT_VISIBLE, everyListed(KEPT.game))).toEqual([]);
  });

  it('the game’s HUD, a workout eased and the recording service refused, mid-ride (#1086)', async () => {
    const frames = rideFrames();
    mounted = await mount(
      <main>
        <GameView
          port={GAME_PORT}
          trainer={gameTrainer({ rescue: GAME_STALLED, mayStop: true, workoutRunning: true })}
          renderer={() => Promise.resolve(GAME_RENDERER)}
        />
      </main>,
    );
    await settle();
    await pressButton('Ride ');
    await frames.pump(2);
    const main = document.querySelector('main');
    if (main === null) throw new Error('no main');
    expect(main.querySelector('.oyl-hud__notices'), 'the ride started').not.toBeNull();
    expect(allFaults(main, GAME_RIDING_KEPT_VISIBLE, everyListed(KEPT.game))).toEqual([]);
  });

  it('the game’s HUD with every panel a rider may hide hidden still keeps its safety sentences (#2079)', async () => {
    // #2079: Settings offers no way to hide the notices, and a rider who has
    // hidden everything it does offer still sees every safety sentence.
    writeHudLayout(localStorage, { hidden: [...HUD_PANELS], textSize: 'extra-large' });
    try {
      const frames = rideFrames();
      mounted = await mount(
        <main>
          <GameView
            port={GAME_PORT}
            trainer={gameTrainer({ rescue: GAME_STALLED, mayStop: true, workoutRunning: true })}
            renderer={() => Promise.resolve(GAME_RENDERER)}
          />
        </main>,
      );
      await settle();
      await pressButton('Ride ');
      await frames.pump(2);
      const main = document.querySelector('main');
      if (main === null) throw new Error('no main');
      expect(main.querySelector('.oyl-hud__route'), 'the route panel was hidden').toBeNull();
      expect(main.querySelector('.oyl-hud__notices'), 'the notices are the HUD’s').not.toBeNull();
      expect(allFaults(main, GAME_RIDING_KEPT_VISIBLE, everyListed(KEPT.game))).toEqual([]);
    } finally {
      localStorage.removeItem(HUD_LAYOUT_STORAGE_KEY);
    }
  });

  it('Camera: the side camera’s way in comes before “What this does” — the reorder, guarded by itself', async () => {
    // #666 put the way in first so the screen's first control is above the
    // fold on a phone; the browser gate only saw that by accident (#699's
    // review, B1), because the section's own sentence is ordinary prose.
    const main = await open(routeById('camera'), false);
    const way = main.querySelector('#oyl-camera-side-way');
    const what = main.querySelector('#oyl-camera-what');
    if (way === null || what === null) {
      throw new Error('the Camera screen rendered no side camera way in, or no “What this does”');
    }
    expect(way.compareDocumentPosition(what) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(
      way.closest('section')?.querySelector('a.oyl-button[href="#/camera/side"]'),
    ).not.toBeNull();
  });

  it('the rule itself: a listed sentence moved into a closed disclosure is reported', async () => {
    mounted = await mount(
      <main>
        <p>One visible sentence.</p>
        <details>
          <summary>More about it</summary>
          <p>A tucked sentence.</p>
          <div data-oyl-kept-visible="">A marked one.</div>
        </details>
      </main>,
    );
    const main = document.querySelector('main');
    if (main === null) throw new Error('no main');
    expect(keptVisibleFaults(main, ['One visible sentence.', 'More about it'])).toEqual([
      'marked data-oyl-kept-visible and tucked: “A marked one.”',
    ]);
    expect(keptVisibleFaults(main, ['A tucked sentence.', 'Not there at all.'])).toEqual([
      'tucked in a closed disclosure (“More about it”): “A tucked sentence.”',
      'not on the page: “Not there at all.”',
      'marked data-oyl-kept-visible and tucked: “A marked one.”',
    ]);
  });
  it('the rule itself: a listed sentence that does not carry the mark is reported (#1048)', async () => {
    mounted = await mount(
      <main>
        <div data-oyl-kept-visible="">
          <p>A marked sentence.</p>
        </div>
        <p>An unmarked sentence.</p>
        <p data-oyl-kept-visible="">
          <span>Its label: </span>A sentence marked on its own paragraph.
        </p>
      </main>,
    );
    const main = document.querySelector('main');
    if (main === null) throw new Error('no main');
    expect(
      allFaults(
        main,
        [
          'A marked sentence.',
          'An unmarked sentence.',
          'Its label',
          'A sentence marked on its own paragraph.',
        ],
        ['A marked sentence.', 'An unmarked sentence.', 'A sentence marked on its own paragraph.'],
      ),
    ).toEqual([
      'listed as kept visible and not marked data-oyl-kept-visible: “An unmarked sentence.”',
    ]);
    // Absent is the presence check's finding, and only that one's.
    expect(unmarkedListedSentences(main, ['Not there at all.'])).toEqual([]);
  });

  it('the rule itself: a kept-visible sentence inside an illustration’s wrapper is reported (#942)', async () => {
    // The fixture #942 names: a card's picture and its kept sentence under one
    // `aria-hidden` wrapper — drawn, and silent to a screen reader.
    mounted = await mount(
      <main>
        <div aria-hidden="true" className="oyl-illustration">
          <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24">
            <path d="M0 0 L24 24 Z" />
          </svg>
          <p data-oyl-kept-visible="">A sentence that must stay visible.</p>
        </div>
        <p>A visible sentence.</p>
      </main>,
    );
    const main = document.querySelector('main');
    if (main === null) throw new Error('no main');
    expect(keptVisibleFaults(main, ['A visible sentence.'])).toEqual([
      'marked data-oyl-kept-visible and under aria-hidden: “A sentence that must stay visible.”',
    ]);
    expect(keptVisibleFaults(main, ['A sentence that must stay visible.'])).toEqual([
      'hidden from assistive technology by aria-hidden: “A sentence that must stay visible.”',
      'marked data-oyl-kept-visible and under aria-hidden: “A sentence that must stay visible.”',
    ]);
  });

  it('the rule itself: a marked sentence no list names, and a heading in a summary, are reported', async () => {
    mounted = await mount(
      <main>
        <div data-oyl-kept-visible="">
          <p>A listed sentence. An ordinary one somebody marked.</p>
        </div>
        <details>
          <summary>
            <h3>More about it</h3>
          </summary>
          <p>Tucked.</p>
        </details>
        <details>
          <summary>
            <span role="heading" aria-level={3}>
              And again
            </span>
          </summary>
        </details>
      </main>,
    );
    const main = document.querySelector('main');
    if (main === null) throw new Error('no main');
    expect(unlistedMarkedSentences(main, ['A listed sentence.'])).toEqual([
      'marked data-oyl-kept-visible and in no list: “An ordinary one somebody marked.”',
    ]);
    expect(
      unlistedMarkedSentences(main, ['A listed sentence.', 'An ordinary one somebody marked.']),
    ).toEqual([]);
    // A listed entry of several sentences names each of them.
    expect(
      unlistedMarkedSentences(main, ['A listed sentence. An ordinary one somebody marked.']),
    ).toEqual([]);
    expect(headingsInSummaries(main)).toEqual([
      'a heading inside a summary: “More about it”',
      'a heading inside a summary: “And again”',
    ]);
  });
});
