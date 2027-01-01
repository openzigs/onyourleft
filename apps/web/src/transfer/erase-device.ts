// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Erasing everything this device holds, and saying honestly what that does
 * and does not reach.**
 *
 * The other half of [#35](https://github.com/openzigs/onyourleft/issues/35) —
 * *"Implement account data export **and deletion**"* — in its local form.
 * `packages/store`'s `deleteAthlete` has existed since #26 and, until now,
 * **nothing in this client called it**: a rider could import their whole
 * history and had no way to remove themselves from the device again.
 *
 * ## The wording is the feature
 *
 * #35's revision block is unusually direct about this, and it is the
 * requirement this file exists to meet:
 *
 * > this issue must state **what deletion means on this instance** (complete
 * > and testable) and **what it can only request of others** (honest and
 * > visible to the user). A deletion dialogue that implies more than the
 * > architecture can deliver is the worst outcome.
 *
 * Until instances shipped the answer was **there is nowhere else to ask**.
 * Since ADR 0036 a rider can sync to an instance and ask it for analyses, so
 * an erase is complete on this device only, and {@link ERASE_CANNOT_REACH}
 * says where the other copies are (#1104 removed the screen's "There is no
 * server" sentence, which had stopped being true).
 *
 * ## The consequence a rider will not expect
 *
 * ⚠️ **Erasing destroys the signing identity, permanently.**
 * [ADR 0014](../../../../docs/adr/0014-portable-identity.md) D-7: the private
 * key is non-extractable, so it cannot be backed up, and `putDeviceKey` refuses
 * to replace a key. After an erase this device signs as a **new** identity, and
 * the ADR is explicit that this is not a bug:
 *
 * > The recovery is to create a new identity. The athlete's history then has
 * > two eras, both valid and provably by different keys — which is honest.
 *
 * Records already exported still verify forever; they carry their own public
 * key. But nothing can ever again be signed as the identity being erased. A
 * dialogue that said "this removes your data" and not that would be exactly the
 * kind that implies less than it does.
 *
 * ## Why a typed phrase rather than a second button
 *
 * This is the one irreversible action in the product. A confirm button is one
 * mis-aimed tap from a two-year history; typing {@link ERASE_CONFIRMATION}
 * cannot be done by accident, and it is a plain word rather than a checkbox so
 * that a screen reader announces the requirement rather than a state.
 *
 * {@link eraseDecision} is a pure function so the rule is testable without a
 * DOM, the same shape `analysis/thresholds.ts` uses for its refusal.
 */

import type { AthleteHoldings, AthleteId, AthleteRecord, WriteCondition } from '@onyourleft/store';

import { inBrowserCopy } from '../support/release-channel';

/** What a rider types to confirm. Lower-cased and trimmed before comparison. */
export const ERASE_CONFIRMATION = 'erase everything';

/**
 * What erasing removes, in the rider's terms rather than the schema's.
 *
 * Derived from `deleteAthlete`'s own cascade and proved exhaustive by
 * `packages/store/src/activity-store.erasure.test.ts`, which enumerates the
 * tables from `SCHEMA_VERSIONS` rather than from a list like this one. This is
 * the readable summary; that test is the guarantee.
 */
export const ERASE_REMOVES: readonly string[] = [
  'every ride, with all of its per-second samples',
  // #1431. Rides the rider deleted are held for 30 days so one deleted by
  // mistake can come back; an erase takes them too, and named so a rider who
  // was counting on bringing one back reads that they cannot afterwards.
  'every ride in Recently deleted, which cannot be brought back afterwards',
  // #221. Both of these went in the cascade and, until that issue, came out in
  // no export — so a rider who did the responsible thing lost them silently and
  // this list did not warn them. They are named separately from the ride
  // because they are separately recoverable: the export now carries the laps
  // inside each activity file and the signed record in a `.record.json` beside
  // it (ADR 0019), so a rider who reads this line has somewhere to go.
  //
  // ⚠️ **True of where each lap began and how long it lasted, and since #1312
  // not of everything a lap holds.** A course lap's climb and its part-lap
  // mark are in no file (#1321), its averages are not stated in one (they can
  // be worked out again from the lap's samples), and an import writes no lap
  // row at all (#1320) — so export everything, erase, import gives the rides
  // back with no lap table. This line is the rider's warning of exactly that.
  'the laps and splits of every ride',
  // ⚠️ And this one is the irreversible half. ADR 0014 D-7: the signing key
  // cannot be backed up, so a record destroyed here can never be minted again,
  // by this device or any other. An exported record verifies forever; an
  // unexported one is gone.
  'the signed record of every ride this device recorded, which nothing can re-create afterwards',
  'every recording this device is still holding, finished or not',
  'your privacy zones',
  // #839. On the athlete row, so `deleteAthlete` takes it; named because a
  // rider who listed a family member's name will look for it here.
  'your list of words to mask',
  'your saved routes and workouts',
  'your segments and every effort on them',
  'your thresholds',
  "this device's signing key",
  // #4449. The trim key keeps a shared copy's zone edges unknowable to anyone
  // without this device; `deleteAthlete` removes it with the signing key.
  "this device's key for where your privacy zones' edges fall on a shared copy",
  // ⚠️ Not a store row. `routing/draft-storage.ts` keeps a half-drawn route in
  // `localStorage`, and its waypoints are raw coordinates — usually starting
  // at the rider's front door. `deleteAthlete` cannot see it, so an erase that
  // only called the store would leave it behind while saying this device holds
  // nothing. It is listed here because it goes, and {@link eraseDevice} is
  // what makes that true.
  'a route you were part-way through drawing',
  // #672. Not a store row either: whether this device shows the app light or
  // dark is kept in `localStorage` so it can be read before the first paint.
  // It says nothing about where anybody rides, and it goes all the same —
  // "this device now holds nothing about you" includes a preference.
  // {@link eraseDevice} is what makes the line true.
  'whether you chose a light or a dark appearance on this device',
  // ⚠️ **ADR 0029 D-4, by name, and the second half is the half that is easy to
  // drop.** The ADR spells the line out:
  //
  //   > every photograph this device kept from a ride, and everything derived
  //   > from one
  //
  // A frame's *derivatives* — a pose skeleton, a set of joint coordinates, a
  // model's description of the rider, a thumbnail generated for a report — are
  // each a smaller artefact that says the same thing about the same person, and
  // a purge that removed the frame and left the skeleton would be exactly
  // ADR 0004 F's *"a deletion that leaves a derived artefact is not a
  // deletion"*.
  //
  // ⚠️ **There are no derivatives yet, and the line says so anyway.** Nothing
  // in this milestone analyses a frame — that is #387 and #388 — so today the
  // enumeration `activity-store.erasure.test.ts` derives from `SCHEMA_VERSIONS`
  // covers one table. The wording is written for the schema the ADR describes
  // rather than for the one that exists, because a line added later is a line
  // added by somebody who remembered, and #35's own criteria already require
  // the enumeration to be derived for exactly that reason.
  'every photograph this device kept from a ride, and everything derived from one',
  // #1063, ADR 0044 D-5, by name: a side-camera snapshot is a picture the
  // rider pressed for, kept with its ride, with the outline it was shown with.
  // The line above covers it in principle; a rider reading this list looks for
  // the word they pressed. `deleteAthlete`'s cascade removes the rows, and
  // {@link eraseDevice} throws away any still held in memory for a ride not
  // yet saved.
  'every side-camera snapshot — a picture you saved with “Save snapshot” — and the outline kept with it, including any still waiting for a ride to be saved',
  // ⚠️ **#528, by name, although the line above already covers it in
  // principle.** The side camera's framing reference is where the rider's
  // knees, hips and shoulders were in the picture last time — numbers, not a
  // photograph (ADR 0033 D-7), and therefore exactly the kind of "derived"
  // artefact a rider reading the line above would not think to include. #528's
  // criterion is that it is named here, and `deleteAthlete`'s cascade is what
  // makes the line true (`activity-store.erasure.test.ts` derives the table).
  'where you were in the side camera’s picture last time, and whether the camera had moved since the time before, which is a set of numbers read off a picture of you',
  // #388, by name, for the reason the line above is: the owner's retention
  // ruling keeps the side camera's report — sentences about the rider's body,
  // read off pictures of them — with each ride, and says it goes with the
  // athlete. `deleteAthlete`'s cascade is what makes the line true.
  'what the side camera’s report said about each ride it filmed',
  // #801, by name, for the same reason: since ADR 0035 D-6 the report keeps
  // the numbers its sentences were chosen from — how far each part of the
  // rider moved between the start and the end of the session, and the counts
  // behind that. Numbers read off pictures of the rider, on the report's own
  // row, so `deleteAthlete`'s cascade that removes the report removes them.
  'how much your position changed between the start and the end of each side-camera session, which is a set of numbers read off pictures of you',
  // #801, the model write-up (#800, ADR 0035): a model's words about the
  // rider's ride, kept with it. `deleteAthlete` cascades `rideWriteUps`.
  'every write-up of a ride your own model or a hosted model wrote for you',
  // #836. The rider's own free text for the analysis: `deleteAthlete`
  // cascades `riderTexts`. The instance's synced copy is not this device's to
  // erase — see the instance line in {@link ERASE_CANNOT_REACH}.
  'your goals, your notes on your rides and the documents you added for the analysis',
  // #1103: no line for a hosted model's key any more. From #518 it was kept in
  // `localStorage` and this list named it; #1103 deletes it at the first launch
  // (`camera/retired-hosted-key.ts`), so no device holds one to erase. An
  // erase still forgets it, and the note that it was deleted, in case either
  // is somehow left ({@link eraseDevice}'s `retiredHostedKey`).
  // #1428. Not a store row: since #1305 the last target each trainer
  // acknowledged, and when, is kept in `localStorage`
  // (`ride/trainer-target-memory.ts`), keyed by the trainer's device id — on
  // Android its Bluetooth address. `deleteAthlete` cannot see it, and
  // {@link eraseDevice}'s `trainerTargets` is what makes the line true.
  'the last power target each trainer you rode on confirmed, when it confirmed it, and which trainer that was',
  // #2669. Not a store row either: the Android app remembers each sensor the
  // rider paired — its device id (on Android, its Bluetooth address), its
  // name and what it was paired as — in `localStorage`
  // (`ride/remembered-sensors.ts`), so it can reconnect with no chooser.
  // `deleteAthlete` cannot see it; {@link eraseDevice}'s `rememberedSensors`
  // is what makes the line true.
  'the sensors, trainer and steering controller this app remembers you paired, so it can reconnect to them: their names, what each was paired as, and which device each one is',
  // #2891, ADR 0098. The ridden-block cache: `deleteAthlete` cascades
  // `riddenBlocks`. Named because it is a timestamped record of where the
  // rider rides, with the streets' names, in the policy's own terms.
  'the map blocks your open-world rides kept on this device, with the names of their streets and when you last rode through each',
];

/**
 * What erasing cannot reach, stated before the rider presses anything.
 *
 * ⚠️ **Each line is a fact about the architecture, not a disclaimer.** If one
 * stops being true — the day there is an instance, or a second device — the
 * line changes in the same pull request that makes it false. A list that
 * quietly ages into a lie is worse than no list, because a rider read it and
 * decided.
 */
export const ERASE_CANNOT_REACH: readonly string[] = [
  'files you have already exported — they are yours, and they are wherever you put them',
  'a ride you have already shared with somebody, which is a copy they hold',
  // ⚠️ **ADR 0029 D-4's first line, verbatim, since #387.** #387 sends a
  // picture to the rider's OWN computer, at an address they typed and switched
  // on (`camera/analysis-endpoint.ts`), so this is true and is said before the
  // rider presses anything:
  //
  //   > a photograph you sent to your own machine to be analysed, which is a
  //   > copy that machine holds
  //
  // D-4's SECOND line — *"a photograph you sent to a hosted model"* — was not
  // here until #1106: #518 built the app's own hosted path, and the owner
  // ruled it is sent NUMBERS ONLY and never a picture (ADR 0029's 2026-09-28
  // amendment), which is still so. #1106's line, further down, is about the
  // one path a photograph does have to a hosted service: through the rider's
  // instance, by name.
  'a photograph you sent to your own machine to be analysed, which is a copy that machine holds',
  // #518, ADR 0029's 2026-09-28 amendment. The hosted service is a third party
  // and keeps what it keeps; this project cannot compel a deletion. #1103
  // removed the path that sent it (ADR 0046 D-1), and the owner ruled on
  // 2026-10-26 (#1104 G-4) that the line is KEPT in the past tense: a rider
  // who used it before still has a copy out there.
  'a question or a ride’s numbers this app sent, before this version, to a service you chose on a key kept on this device, which is a copy that service holds',
  // #804, from #828's review, and in the past tense since #1103 for the same
  // ruling: the post-ride ask sent a ride's NUMBERS to the rider's own
  // computer (ADR 0035 D-9 B, withdrawn). The privacy policy's erase paragraph
  // says the same; `erase-device.test.ts` holds the two texts together.
  'a ride’s numbers this app sent, before this version, to your own computer for a write-up, which is a copy that computer holds',
  // #1106: **ADR 0029 D-4's SECOND line, which the comment above said was not
  // here** — *"a photograph you sent to a hosted model, which is a copy that
  // service holds"*. It is true now, by one path: with the rider's own consent
  // naming the service, their instance sends the side camera's pictures on to
  // a hosted model on the rider's own key (`camera/instance-pose.ts`). The
  // line says who sent it and that it was agreed to, because the app itself
  // still sends a hosted service no picture. The instance keeps none, so the
  // instance line below needs no change for it.
  'a photograph your instance sent on to a hosted service you agreed to, which is a copy that service holds',
  // #1104 (G-1): since #1251 the rider's instance can send a ride's numbers,
  // and the parts of their history its model looks up, masked, on to a
  // hosted service on the rider's own key (`apps/instance`
  // §`analysis/hosted.ts`). That service's copy is not the instance's to
  // erase, nor this device's.
  'a ride’s numbers and the parts of your history your instance sent to a service you agreed to, which is a copy that service holds',
  'a photograph you copied off this device yourself, which is wherever you copied it to',
  // #777, #778. An erase forgets this device's sign-in to an instance
  // (`instance/instance-port.ts` §`instanceEraser`) and sends nothing; the
  // account the instance holds, and anything it received, are the instance's.
  // #1104 (G-2): and what it worked out for the rider — the history index
  // (ADR 0040), the analyses it wrote (ADR 0046 D-12). The privacy policy's
  // erase paragraph names each of them; this line stays short because the
  // list is kept visible and #1026 holds the Files rows to 2x.
  'your account on an instance you connected to, and anything it received or worked out for you, which is a copy that instance holds',
];

/**
 * {@link ERASE_CANNOT_REACH}, without what only an instance could hold or have
 * sent on in the copy that opens in a browser, which reaches none (#5059).
 */
export function eraseCannotReach(): readonly string[] {
  return inBrowserCopy()
    ? ERASE_CANNOT_REACH.filter((line) => !/\binstance\b/.test(line))
    : ERASE_CANNOT_REACH;
}

/** The reason an erase is refused, or `undefined` when it is not. */
export type EraseRefusal =
  | 'not-confirmed'
  | 'nothing-to-erase'
  | 'export-running'
  | 'import-running'
  | 'copy-not-settled'
  | 'copy-out-of-date'
  | 'failed';

/**
 * What an app knows about a copy of what is about to go — #5068.
 *
 * - `exporting`: *Export everything* is still making or saving its file.
 * - `importing`: rides are being written, so no copy holds them all.
 * - `unknown`: no export of everything has been confirmed as saved, and the
 *   rider has not said that they have a copy or want none.
 * - `settled`: one or the other. ⚠️ A confirmed copy is still compared with
 *   what the device holds when Erase is pressed (`held.ts`): a ride recorded,
 *   imported, restored or edited since is not in it.
 *
 * ⚠️ A browser is never told whether a download was saved, so there it is
 * always `settled` and the erase asks what it always asked.
 */
export type CopyState = 'exporting' | 'importing' | 'unknown' | 'settled';

/** Whether an erase may go ahead, and why not when it may not. */
export interface EraseDecision {
  readonly ready: boolean;
  readonly refusal: EraseRefusal | undefined;
}

/**
 * Whether the typed phrase confirms an erase.
 *
 * Trimmed and lower-cased, because a rider who typed `Erase Everything ` meant
 * it and a comparison that rejected them would be pedantry rather than safety.
 * Nothing else is accepted: a prefix, a suffix or an empty box is not
 * confirmation.
 *
 * ⚠️ **In the apps an erase never rests on an export nobody confirmed** — #5068.
 * Until then an app said *Saved* over a file that was never written, and a rider
 * who believed it and erased lost their only copy.
 */
export function eraseDecision(
  typed: string,
  holds: boolean,
  copy: CopyState = 'settled',
): EraseDecision {
  if (!holds) {
    return { ready: false, refusal: 'nothing-to-erase' };
  }
  if (copy === 'exporting') {
    return { ready: false, refusal: 'export-running' };
  }
  if (copy === 'importing') {
    return { ready: false, refusal: 'import-running' };
  }
  if (typed.trim().toLowerCase() !== ERASE_CONFIRMATION) {
    return { ready: false, refusal: 'not-confirmed' };
  }
  if (copy === 'unknown') {
    return { ready: false, refusal: 'copy-not-settled' };
  }
  return { ready: true, refusal: undefined };
}

/**
 * Said wherever an app has not seen a copy of what `held.ts` compares: after an
 * export that fell short, and beside the erase — #5068. ⚠️ Never *complete*: no
 * copy holds all that an erase takes ({@link ERASE_NOT_IN_THE_COPY_TEXT}).
 */
export const COPY_NOT_CONFIRMED_TEXT =
  'This app cannot confirm that you have a copy of all the rides, routes, workouts and pictures ' +
  'on this device now.';

/**
 * Said after {@link COPY_NOT_CONFIRMED_TEXT} once an export has ended and there
 * are recordings that were never saved as rides, which no export carries — #5189.
 * It is true beside any other reason too. ⚠️ Draft wording for the maintainer.
 */
export function recordingsNotInCopyText(count: number): string {
  return count === 1
    ? 'This device holds a recording that is not saved as a ride, and no export carries it. ' +
        'Save or discard it on the Ride screen, then export again.'
    : `This device holds ${String(count)} recordings that are not saved as rides, and no export ` +
        'carries them. Save or discard them on the Ride screen, then export again.';
}

/**
 * What *Erase this device* says about a copy, in the apps — #5068. ⚠️ The second
 * sentence is for a rider who exported with a version that said *Saved* and
 * saved nothing: 0.10.0 and every one before it.
 */
export const ERASE_NO_COPY_TEXT =
  `${COPY_NOT_CONFIRMED_TEXT} ` +
  'Older versions of this app could say that an export was saved when it was not, so check that ' +
  'you can find the file.';

/** The box a rider without a confirmed copy ticks before the erase. */
export const ERASE_COPY_SETTLED_LABEL = 'I have a copy of my rides, or I do not want one';

/** Said instead once *Export everything* has saved all that `held.ts` compares. */
export function eraseCopySavedText(time: string): string {
  return `Export everything saved a copy of every ride on this device at ${time}, in the folder you chose.`;
}

/**
 * All that an erase takes and the copy *Export everything* saves as FIT does not
 * hold: the list behind the job's ⓘ. `not-in-the-copy.test.ts` holds it to a
 * real export, table by table and field by field.
 */
export const ERASE_NOT_IN_THE_COPY = {
  deleted: 'rides in Recently deleted',
  draft: 'a route you have not finished drawing',
  bots: 'what this app kept about AI group rides, races with AI riders and the AI pacer',
  drafting: 'when a ride was in a draft, and how strong the draft was',
  workout:
    'whether a ride was a threshold test or in the open world, and the threshold power its workout used',
  ride: 'each ride’s calories, load and route, whether it is public, and whether others may race it',
  unsigned:
    'for a ride with no signed record: its time zone, its average power, and any part of its name that a file name cannot hold',
  file: 'which file a ride was imported from',
  laps: 'each lap’s averages, highest values and climb',
  recordings: 'the recording that a saved ride was made from',
  efforts: 'your efforts on segments, and how far your rides were searched for them',
  words: 'your list of words to mask',
  keys: 'this device’s private signing key, its key for shared copies, and the keys of other devices you trust here',
  signIn: 'this device’s sign-in to an instance',
  instance:
    'what this device and an instance last agreed on, which workouts that changed, and the analyses you are waiting for',
  sensors:
    'the sensors, trainer and steering controller you paired, and the last power target each trainer confirmed',
  map: 'the map kept around your routes and open-world rides',
  theme: 'your light or dark choice',
} as const;

/** Said over that list. */
export const ERASE_NOT_IN_THE_COPY_LEAD = 'Not in the copy that Export everything saves as FIT:';

/** And under it: what a copy does hold, though not as it is now. */
export const ERASE_IN_THE_COPY_TEXT =
  'Your goals, notes, documents, ride write-ups, thresholds, segments and privacy zones are in ' +
  'the copy as they were when it was made.';

/**
 * What a saved copy lacks, said beside the button. ⚠️ Short, so that it is read:
 * it names what a rider cannot get back and would look for, and
 * {@link ERASE_NOT_IN_THE_COPY} has all of it.
 */
export const ERASE_NOT_IN_THE_COPY_TEXT =
  'Not in the copy: rides in Recently deleted, a route you have not finished drawing, what this ' +
  'app kept about AI group rides, this device’s sign-in and paired sensors, and some small ' +
  'details. The ⓘ beside “Erase this device” lists them all.';

/** What to tell a rider whose erase was refused. One sentence each. */
export const ERASE_REFUSAL_TEXT: Readonly<Record<EraseRefusal, string>> = {
  'not-confirmed': `Type ${ERASE_CONFIRMATION} exactly, to confirm.`,
  'nothing-to-erase': 'There is nothing on this device to erase.',
  'export-running':
    'Nothing was erased. An export is still running. Wait until it is saved, or stop it.',
  'import-running':
    'Nothing was erased. An import is still running. Wait until it ends, or cancel it.',
  'copy-out-of-date':
    'Nothing was erased. This device now holds a ride, route, workout or picture that is not in ' +
    'the copy you saved. ' +
    'Export everything again, or tick the box to erase without it.',
  'copy-not-settled':
    'Nothing was erased. Tick the box first, to say that you have a copy or do not want one.',
  failed:
    'Nothing was erased — the device refused. Your data is still here, which is the safe way for ' +
    'this to fail.',
};

/** The store calls an erase makes. Narrowed so a test needs no ActivityStore. */
export interface EraseStore {
  deleteAthlete(
    id: AthleteId,
    condition?: WriteCondition<AthleteHoldings>,
  ): Promise<{
    readonly activities: number;
    readonly routes: number;
    readonly workouts: number;
    readonly segments: number;
    /** #384. Usually zero — ADR 0029 D-2 keeps nothing unless the rider asked. */
    readonly cameraFrames: number;
    /** #1431. Rides held in Recently deleted. */
    readonly recentlyDeleted: number;
    readonly leftBehind: number;
  }>;
  /**
   * Puts the athlete row back.
   *
   * ⚠️ **Not optional, and not tidiness.** `deleteAthlete` removes the row
   * every write path checks — `putActivity`, `putRecordingSession`,
   * `putPrivacyZone` and `putDeviceKey` all call `#requireAthlete` — and
   * `ensureLocalAthlete` runs **once, at start-up**. Without this the tab
   * survives the erase and every subsequent write throws
   * `StoreReferentialError`, which is #184 exactly: the recorder catches its
   * own write failure and carries on in memory, so a ride runs normally right
   * up to the moment the tab closes and takes the whole thing with it.
   *
   * The new row carries no history, so this is not a leak. It is the
   * difference between "erased" and "broken".
   */
  ensureAthlete(record: AthleteRecord): Promise<AthleteRecord>;
}

/** What an erase has to forget outside the store. @see routing/draft-storage */
export interface EraseSideStores {
  forget(): void;
}

/** What an erase removed, for the sentence afterwards. */
export interface EraseOutcome {
  readonly activities: number;
  readonly routes: number;
  readonly workouts: number;
  readonly segments: number;
  /**
   * Kept pictures removed — #384.
   *
   * ⚠️ **Counted and reported, because a rider who kept photographs of
   * themselves in their house is the rider most entitled to see the number go
   * to zero.** `eraseSentence` below names it only when it is non-zero, which
   * is how every other count here behaves and is right: a device that kept none
   * should not be told about a feature it never used.
   */
  readonly cameraFrames: number;
  /**
   * Rides in Recently deleted removed — #1431. Named only when non-zero, like
   * the pictures: no restore copy outlives an erase, and a rider who had some
   * is told they went.
   */
  readonly recentlyDeleted: number;
  /**
   * What is still here, because it names no rider and this device has another
   * one — #5274. Said, so that the sentence never claims an empty device.
   */
  readonly leftBehind: number;
}

/**
 * Erase this athlete, forget what lives outside the store, and put the row back.
 *
 * Thin on purpose where the store is concerned: the cascade, its transaction
 * and its exhaustiveness are `packages/store`'s, and duplicating any of that
 * here would be a second place for the table list to be wrong. What this adds
 * is the decision, the words, the things on this device `deleteAthlete`
 * cannot reach (a half-drawn route, the palette choice), and the row that has
 * to exist afterwards.
 *
 * The order matters. The drafts are forgotten **after** the cascade, so a
 * failed delete does not lose a half-drawn route for nothing; the row is
 * recreated **last**, so it cannot be deleted by the cascade it precedes.
 *
 * ⚠️ **The unit preference goes with the athlete, and the recreated row is
 * what decides what it becomes** (#238). It is a field on the athlete row —
 * ADR 0020 D-2 put it there so it travels with the account export — so
 * `deleteAthlete` takes it, and `options.athlete` is what comes back.
 * `local-athlete.ts` §`localAthleteRecord` names no preference, so today an
 * erase returns this device to the default. Nothing here substitutes that
 * default; the screen a rider is looking at has to be told, which is
 * `TransferView.tsx` §`onUnitsReset`. Without that the client renders miles
 * over a row that no longer says so until the next reload — the disagreement
 * between the disk and the UI that `views/SettingsView.tsx` refuses in the
 * other direction.
 */
export async function eraseDevice(
  store: EraseStore,
  athleteId: AthleteId,
  options: {
    readonly drafts?: EraseSideStores | undefined;
    /** The palette choice (#672) — `design/theme-selection.ts` §`themeEraser`. */
    readonly theme?: EraseSideStores | undefined;
    /** A hosted key from before #1103, and the note that it was deleted — `camera/retired-hosted-key.ts` §`retiredHostedKeyEraser`. */
    readonly retiredHostedKey?: EraseSideStores | undefined;
    /** This device's sign-in to an instance (#777) — `instance/instance-port.ts` §`instanceEraser`. */
    readonly instance?: EraseSideStores | undefined;
    /**
     * The side-camera snapshots held in this tab's memory for a ride not yet
     * saved (#1063) — `camera/snapshot-keeper.ts`. Forgotten FIRST, so a ride
     * whose save lands while the erase runs cannot write one after it.
     *
     * ⚠️ `forget()` does NOT stop a write already in flight: that write holds
     * its own list of snapshots. What makes it safe is `putCameraFrame`'s
     * check, inside its transaction, that the snapshot's ride is held by its
     * athlete — once `deleteAthlete` has run the ride is gone and the put is
     * refused (#1063's review). Do not "simplify" that check away.
     */
    readonly heldSnapshots?: EraseSideStores | undefined;
    /** The note of jobs asked of the instance and not yet seen to end (#1102) — `ride-analysis/instance-analysis.ts` §`instanceAnalysisEraser`. */
    readonly instanceAnalysis?: EraseSideStores | undefined;
    /** The last target each trainer acknowledged, keyed by its device id (#1305) — `ride/trainer-target-memory.ts`. */
    readonly trainerTargets?: EraseSideStores | undefined;
    /** The sensors the Android shell remembers, by device id (#2669) — `ride/remembered-sensors.ts`. */
    readonly rememberedSensors?: EraseSideStores | undefined;
    /** Which saved workouts a sync changed, by id — `workouts/changed-by-sync.ts` §`changedBySyncEraser`. */
    readonly changedWorkouts?: EraseSideStores | undefined;
    /**
     * The iOS restoration hold, its sensors and the recording id it names
     * (#1763) — `ride/shell-ride-controller.ts` §`forgetHold`. Forgotten
     * FIRST, so a relaunch can never name a recording the erase took.
     */
    readonly restorationHold?: EraseSideStores | undefined;
    readonly athlete?: AthleteRecord | undefined;
    /**
     * The copy this erase rests on, asked again in the transaction that removes
     * everything (#5068, `held.ts` §`stillHolds`). A refusal is a
     * `StoreConflictError`, and nothing in the store has gone.
     *
     * ⚠️ The two forgotten first cannot join that transaction. The hold names a
     * recording and holds none of it, and a caller that rests on a copy has
     * just found no snapshot waiting (`held.ts` §`heldInCopy`).
     */
    readonly copy?: WriteCondition<AthleteHoldings> | undefined;
  } = {},
): Promise<EraseOutcome> {
  options.restorationHold?.forget();
  options.heldSnapshots?.forget();
  const counts = await store.deleteAthlete(athleteId, options.copy);
  options.drafts?.forget();
  options.theme?.forget();
  options.retiredHostedKey?.forget();
  options.instance?.forget();
  options.instanceAnalysis?.forget();
  options.trainerTargets?.forget();
  options.rememberedSensors?.forget();
  options.changedWorkouts?.forget();
  if (options.athlete !== undefined) {
    await store.ensureAthlete(options.athlete);
  }
  return {
    activities: counts.activities,
    routes: counts.routes,
    workouts: counts.workouts,
    segments: counts.segments,
    cameraFrames: counts.cameraFrames,
    recentlyDeleted: counts.recentlyDeleted,
    leftBehind: counts.leftBehind,
  };
}

/** Said in place of "holds nothing", when the erase left something (#5274). */
export const ERASE_LEFT_BEHIND_TEXT =
  'Some damaged data is still on this device. It does not say whose it is, so it may be about you or about another rider here.';

/** What was removed, in one sentence. Counts, never names. */
export function eraseSentence(outcome: EraseOutcome): string {
  const parts = [`${String(outcome.activities)} ride${outcome.activities === 1 ? '' : 's'}`];
  if (outcome.routes > 0) {
    parts.push(`${String(outcome.routes)} route${outcome.routes === 1 ? '' : 's'}`);
  }
  if (outcome.workouts > 0) {
    parts.push(`${String(outcome.workouts)} workout${outcome.workouts === 1 ? '' : 's'}`);
  }
  if (outcome.segments > 0) {
    parts.push(`${String(outcome.segments)} segment${outcome.segments === 1 ? '' : 's'}`);
  }
  if (outcome.cameraFrames > 0) {
    // ⚠️ "picture", not "camera frame". The list a rider reads before pressing
    // is in their words, and so is the sentence afterwards.
    parts.push(`${String(outcome.cameraFrames)} picture${outcome.cameraFrames === 1 ? '' : 's'}`);
  }
  if (outcome.recentlyDeleted > 0) {
    parts.push(
      // Lower case, as every other part: nothing in this sentence is a name.
      `${String(outcome.recentlyDeleted)} deleted ride${outcome.recentlyDeleted === 1 ? '' : 's'} held for restore`,
    );
  }
  // ⚠️ No ride name, no route name, no date. ADR 0004 decision D binds every
  // layer that formats location data into a string, and a route's name is
  // routinely a place. "Removed 4 rides" says what happened; "Removed Home to
  // work" would put it back on the screen after the athlete asked for it to be
  // gone, and possibly into a screenshot.
  const rest =
    outcome.leftBehind > 0 ? ERASE_LEFT_BEHIND_TEXT : 'This device now holds nothing about you.';
  return `Removed ${parts.join(', ')}. ${rest}`;
}
