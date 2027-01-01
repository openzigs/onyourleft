// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The erase decision, its wording, and the erase itself against the real store.
 *
 * The wording assertions are not decoration. #35: *"A deletion dialogue that
 * implies more than the architecture can deliver is the worst outcome."* A test
 * that re-typed the sentences would pass against a dialogue that had been
 * softened, so these read the exported constants — the same reason
 * `PUBLIC_ROUTE_WARNING` is a constant and not a string in a component.
 */

import {
  instanceAnalysisEraser,
  PENDING_JOBS_STORAGE_KEY,
} from '../ride-analysis/instance-analysis';
import { instanceEraser, INSTANCE_SESSION_STORAGE_KEY } from '../instance/instance-port';
import {
  createTrainerTargetMemory,
  REMEMBERED_TARGET_MAX_AGE_SECONDS,
  TRAINER_TARGETS_STORAGE_KEY,
} from '../ride/trainer-target-memory';
import {
  createRememberedSensors,
  REMEMBERED_SENSORS_STORAGE_KEY,
} from '../ride/remembered-sensors';
import { INSTANCE_ACCOUNT_STORAGE_KEY } from '../instance/sign-in';
import {
  ATHLETE_A,
  cameraFrameFor,
  ATHLETE_B,
  createStoreHarness,
  framingReferenceFor,
  sideCameraReportFor,
  rideWriteUpFor,
  resetFixtureIds,
  rideFor,
  routeFor,
  seedAthletes,
  snapshotFor,
  streamSetFor,
  workoutFor,
} from '@onyourleft/store/testing';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type { ActivityId } from '@onyourleft/store';
import { unixSeconds, watts } from '@onyourleft/domain';
import { deviceId } from '@onyourleft/sensors';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  changedBySyncEraser,
  markChangedBySync,
  SYNC_CHANGED_WORKOUTS_STORAGE_KEY,
  workoutsChangedBySync,
} from '../workouts/changed-by-sync';
import {
  ERASE_CANNOT_REACH,
  ERASE_CONFIRMATION,
  ERASE_REFUSAL_TEXT,
  ERASE_REMOVES,
  eraseDecision,
  eraseDevice,
  eraseSentence,
} from './erase-device';

let harness: ReturnType<typeof createStoreHarness>;

beforeEach(() => {
  resetFixtureIds();
  harness = createStoreHarness();
});

afterEach(async () => {
  await harness.destroy();
});

describe('the decision', () => {
  it('refuses an empty box', () => {
    expect(eraseDecision('', true)).toStrictEqual({ ready: false, refusal: 'not-confirmed' });
  });

  it('refuses a near miss', () => {
    // A prefix is not confirmation, and neither is a superset. Somebody typing
    // "erase" and pressing the button has not confirmed anything.
    expect(eraseDecision('erase', true).ready).toBe(false);
    expect(eraseDecision('erase everything now', true).ready).toBe(false);
  });

  it('accepts the phrase however it was capitalised or spaced', () => {
    // A rider who typed it meant it. Rejecting a trailing space would be
    // pedantry dressed as safety.
    expect(eraseDecision('  Erase Everything ', true).ready).toBe(true);
    expect(eraseDecision(ERASE_CONFIRMATION, true).ready).toBe(true);
  });

  it('refuses when there is nothing to erase, before it looks at the phrase', () => {
    // Ordered this way so a rider with an empty device is told the true reason
    // rather than being asked to type a confirmation that would do nothing.
    expect(eraseDecision(ERASE_CONFIRMATION, false)).toStrictEqual({
      ready: false,
      refusal: 'nothing-to-erase',
    });
  });

  it('has wording for every refusal it can return', () => {
    // The record is keyed by the union, so a new refusal is a compile error
    // rather than an `undefined` on a rider's screen.
    for (const refusal of ['not-confirmed', 'nothing-to-erase'] as const) {
      expect(ERASE_REFUSAL_TEXT[refusal].length).toBeGreaterThan(10);
    }
  });
});

describe('what the rider is told before they press it', () => {
  it('names the signing key among what goes', () => {
    // ADR 0014 D-7: the key cannot be backed up and cannot be replaced. A
    // dialogue that listed rides and not this would imply less than it does.
    expect(ERASE_REMOVES.join(' ')).toContain('signing key');
  });

  it('names the per-second samples rather than only the rides', () => {
    // A rider thinking "I can re-import my FIT files" is reasoning about the
    // rides. The streams are the part an export of a lossy format loses.
    expect(ERASE_REMOVES.join(' ')).toContain('per-second');
  });

  it('names the signed records and the laps, the two the export used to leave', () => {
    // #221's sixth criterion. Both go in `deleteAthlete`'s cascade, and until
    // that issue neither came out in the export — so the rider who read this
    // list, exported everything and then erased lost both without being told.
    // The list is the last thing read before an irreversible action, so a line
    // missing from it is a rider consenting to something they were not shown.
    const text = ERASE_REMOVES.join(' ');
    expect(text).toContain('signed record');
    expect(text).toContain('laps');
  });

  it('names the pictures AND everything derived from one — #384, ADR 0029 D-4', () => {
    // ⚠️ The second half is the half that is easy to drop, and the ADR spells
    // it out: a pose skeleton, a set of joint coordinates, a model's
    // description of the rider, a thumbnail generated for a report — each is a
    // smaller artefact saying the same thing about the same person, and
    // *"a deletion that leaves a derived artefact is not a deletion"*.
    const text = ERASE_REMOVES.join(' ');
    expect(text).toContain('photograph');
    expect(text).toContain('everything derived from one');
  });

  it('names side-camera snapshots as pictures, with their outline, held ones included — #1063', () => {
    // ADR 0044 D-5: the erase removes every snapshot and its outline; D-3 rule
    // 4: one still held in memory for a ride not yet saved goes too.
    const line = ERASE_REMOVES.find((each) => each.includes('side-camera snapshot'));
    expect(line).toBeDefined();
    expect(line).toContain('picture');
    expect(line).toContain('Save snapshot');
    expect(line).toContain('outline');
    expect(line).toContain('waiting for a ride to be saved');
  });

  it('names the side camera’s framing reference — #528, ADR 0033 D-7', () => {
    // Numbers read off a picture of the rider, not a picture, so the line
    // above does not obviously cover it for a rider reading the list before an
    // irreversible action.
    expect(ERASE_REMOVES.join(' ')).toContain('side camera');
  });

  it('names the side camera’s pose summaries and the ride write-ups — #801', () => {
    const text = ERASE_REMOVES.join(' ');
    expect(text).toContain('how much your position changed');
    expect(text).toContain('write-up of a ride');
  });

  it('names the side camera’s reports — #388, the owner’s retention ruling', () => {
    expect(ERASE_REMOVES.join(' ')).toContain('side camera’s report');
  });

  it('names the copy on the rider’s own machine, and NOT a hosted one — #387', () => {
    // ADR 0029 D-4 writes two `ERASE_CANNOT_REACH` lines. #387 made the first
    // true — a picture can now be sent to the rider's own computer — and it is
    // there verbatim. The second is about a hosted model, which #387 did not
    // build and the address rule refuses; claiming it would be the list ageing
    // into a lie in the *frightening* direction.
    const text = ERASE_CANNOT_REACH.join(' ');
    expect(ERASE_CANNOT_REACH).toContain(
      'a photograph you sent to your own machine to be analysed, which is a copy that machine holds',
    );
    // D-4's second line is about a PHOTOGRAPH sent to a hosted model. The
    // app's own hosted path is never sent one (#518), so D-4's wording — *"you
    // sent"* — is still not here. Since #1106 there is one line about a
    // photograph and a hosted service, and it says who sent it: the rider's
    // instance, to a service they agreed to.
    expect(text).not.toContain('photograph you sent to a hosted');
    expect(
      ERASE_CANNOT_REACH.filter((entry) =>
        /hosted[^,]*photograph|photograph[^,]*hosted/.test(entry),
      ),
    ).toStrictEqual([
      'a photograph your instance sent on to a hosted service you agreed to, which is a copy that service holds',
    ]);
    // And what was already true: a picture the rider copied off the device.
    expect(text).toContain('copied off this device');
  });

  it('names the copy a hosted service holds of a question and of a ride’s numbers, in the past tense since #1103 — #518, #803', () => {
    // ADR 0029's 2026-09-28 amendment wrote the line for a question; #803
    // sent a ride's numbers there too. #1103 removed the path, and the owner
    // ruled (#1104 G-4, 2026-10-26) the line stays, in the past tense.
    expect(ERASE_CANNOT_REACH).toContain(
      'a question or a ride’s numbers this app sent, before this version, to a service you chose on a key kept on this device, which is a copy that service holds',
    );
  });

  it('names the ride’s numbers sent to a hosted service, as the privacy policy does — #803, #1103', () => {
    const policy = readFileSync(
      fileURLToPath(new URL('../../../../docs/privacy-policy.md', import.meta.url)),
      'utf8',
    );
    const erase = policy.slice(
      policy.indexOf('## Deleting your data'),
      policy.indexOf('## Children'),
    );
    const straight = (text: string): string => text.replace(/[‘’]/g, "'").replace(/\s+/g, ' ');
    const said =
      "a question or a ride's numbers this app sent, before this version, to a service you chose on a key kept on this device, which is a copy that service holds";
    expect(straight(erase)).toContain(said);
    expect(ERASE_CANNOT_REACH.map(straight)).toContain(said);
  });

  it('names the rider’s goals, ride notes and documents among what an erase removes — #836', () => {
    const text = ERASE_REMOVES.join(' ');
    expect(text).toContain('your goals');
    expect(text).toContain('notes on your rides');
    expect(text).toContain('documents you added');
  });

  it('names the map blocks an open-world ride kept, with their street names, among what an erase removes — #2891', () => {
    const line = ERASE_REMOVES.find((each) =>
      each.includes('map blocks your open-world rides kept'),
    );
    expect(line).toBeDefined();
    expect(line).toContain('the names of their streets');
    expect(line).toContain('when you last rode through each');
  });

  it('names no hosted key among what an erase removes: #1103 deletes it at launch', () => {
    // From #518 the list named it, because this device kept it. #1103 deletes
    // it on the first launch (`camera/retired-hosted-key.ts`), so the line
    // would name something no device holds.
    expect(ERASE_REMOVES.join(' ')).not.toContain('key you entered for a hosted model');
  });

  it('names the remembered trainer target, here and in the policy’s device-storage table — #1428', () => {
    // Not a store row (#1305 keeps it in `localStorage`), and keyed on Android
    // by the trainer's Bluetooth address, so a rider reading the list before an
    // irreversible action is told it goes, and the policy says it is there.
    const line = ERASE_REMOVES.find((entry) => entry.includes('trainer'));
    expect(line).toContain('last power target each trainer');
    expect(line).toContain('which trainer that was');

    const policy = readFileSync(
      fileURLToPath(new URL('../../../../docs/privacy-policy.md', import.meta.url)),
      'utf8',
    );
    const table = policy.slice(
      policy.indexOf('## What the app holds, and where'),
      policy.indexOf('## Location'),
    );
    const row = table.split('\n').find((entry) => entry.includes('last power target')) ?? '';
    // What it holds, why, how long, and that it never leaves the device.
    expect(row).toMatch(/^\| The last power target each trainer .* which trainer that was/);
    expect(row).toContain('Bluetooth address');
    expect(row).toContain('far under the trainer');
    expect(row).toContain(`Trusted for ${REMEMBERED_TARGET_MAX_AGE_SECONDS / 60} minutes`);
    expect(row).toContain('*Erase everything* removes it');
    expect(row).toContain('never leaves the device');
  });

  it('names the remembered sensors, here and in the policy’s device-storage table — #2669', () => {
    // Not a store row (`ride/remembered-sensors.ts` keeps it in
    // `localStorage`), and keyed by a Bluetooth address, so a rider reading
    // the list is told it goes and the policy says what it is.
    const line = ERASE_REMOVES.find((entry) => entry.includes('remembers you paired'));
    expect(line).toContain('so it can reconnect to them');
    // #2672: and the steering controller, which is kept in the same memory.
    expect(line).toContain('steering controller');

    const policy = readFileSync(
      fileURLToPath(new URL('../../../../docs/privacy-policy.md', import.meta.url)),
      'utf8',
    );
    const table = policy.slice(
      policy.indexOf('## What the app holds, and where'),
      policy.indexOf('## Location'),
    );
    const row =
      table
        .split('\n')
        .find((entry) =>
          entry.includes('the sensors, trainer and steering controller you paired'),
        ) ?? '';
    expect(row).toContain('Bluetooth address');
    expect(row).toContain('or steering controller)');
    expect(row).toContain('reconnect to it by itself');
    expect(row).toContain('*Forget* on the Devices screen removes that device');
    expect(row).toContain('*Erase everything* removes them all');
    expect(row).toContain('never sent to an instance and never put in an export');
  });

  it('says an exported file is out of reach, and that a shared ride is a copy', () => {
    const text = ERASE_CANNOT_REACH.join(' ');
    expect(text).toContain('already exported');
    expect(text).toContain('copy they hold');
  });

  it('lists nothing it cannot actually do', () => {
    // The list is short on purpose and every entry is a fact about the
    // architecture. If it ever grows a "we will ask other instances" line, that
    // line must arrive with the instance that makes it true.
    // Five since #518, whose hosted path made the fifth true; six since #804,
    // whose press sends a ride's numbers to the rider's own computer; seven
    // since #777, which connects this device to an instance — and arrived
    // with it, as this comment asked.
    // Eight since #1106, whose instance path can send a photograph on to a
    // hosted service the rider agreed to: ADR 0029 D-4's second line, true at last.
    // Nine since #1104 (G-1): the instance sends a ride's numbers and looked-up
    // history on to a hosted service the rider agreed to (#1251).
    expect(ERASE_CANNOT_REACH.length).toBeLessThanOrEqual(9);
  });

  it('names the photograph an instance sent on to a hosted service, as the privacy policy does — #1106', () => {
    const policy = readFileSync(
      fileURLToPath(new URL('../../../../docs/privacy-policy.md', import.meta.url)),
      'utf8',
    );
    const erase = policy.slice(
      policy.indexOf('## Deleting your data'),
      policy.indexOf('## Children'),
    );
    const straight = (text: string): string => text.replace(/[‘’]/g, "'").replace(/\s+/g, ' ');
    const line =
      'a photograph your instance sent on to a hosted service you agreed to, which is a copy that service holds';
    // The policy's erase paragraph says it, and so does the screen before the press.
    expect(straight(erase)).toContain(line);
    expect(ERASE_CANNOT_REACH).toContain(line);
  });

  it('names the ride’s numbers and history an instance sent on to a hosted service, as the privacy policy does — #1104', () => {
    const policy = readFileSync(
      fileURLToPath(new URL('../../../../docs/privacy-policy.md', import.meta.url)),
      'utf8',
    );
    const erase = policy.slice(
      policy.indexOf('## Deleting your data'),
      policy.indexOf('## Children'),
    );
    const straight = (text: string): string => text.replace(/[‘’]/g, "'").replace(/\s+/g, ' ');
    const line =
      "a ride's numbers and the parts of your history your instance sent to a service you agreed to, which is a copy that service holds";
    expect(straight(erase)).toContain(line);
    expect(ERASE_CANNOT_REACH.map(straight)).toContain(line);
    // And the instance's own copy names what it worked out, not only what it
    // received: the screen in a clause, the policy item by item.
    expect(ERASE_CANNOT_REACH.join(' ')).toContain('anything it received or worked out for you');
    for (const held of [
      'the searchable copy it keeps for the analysis',
      'the analyses it wrote',
      'any key of yours it holds',
      'your list of words to mask, and your privacy zones (their names, where they are and how large)',
    ]) {
      expect(straight(erase), held).toContain(held);
    }
  });

  it('names what an instance holds, as the privacy policy does — #777, #778', () => {
    const policy = readFileSync(
      fileURLToPath(new URL('../../../../docs/privacy-policy.md', import.meta.url)),
      'utf8',
    );
    const erase = policy.slice(
      policy.indexOf('## Deleting your data'),
      policy.indexOf('## Children'),
    );
    const straight = (text: string): string => text.replace(/[‘’]/g, "'").replace(/\s+/g, ' ');
    expect(straight(erase)).toContain('your account on an instance you connected to');
    expect(straight(erase)).toContain('which is a copy that instance holds');
    const line = ERASE_CANNOT_REACH.find((entry) =>
      straight(entry).includes('your account on an instance you connected to'),
    );
    expect(straight(line ?? '')).toContain('which is a copy that instance holds');
  });

  it('names the ride’s numbers sent to the rider’s own computer, in the past tense, as the privacy policy does — #804, #1103', () => {
    const policy = readFileSync(
      fileURLToPath(new URL('../../../../docs/privacy-policy.md', import.meta.url)),
      'utf8',
    );
    const erase = policy.slice(
      policy.indexOf('## Deleting your data'),
      policy.indexOf('## Children'),
    );
    const straight = (text: string): string => text.replace(/[‘’]/g, "'").replace(/\s+/g, ' ');
    const said =
      "a ride's numbers this app sent, before this version, to your own computer for a write-up, which is a copy that computer holds";
    // The policy's erase paragraph says it…
    expect(straight(erase)).toContain(said);
    // …and so does the screen, before the rider presses anything.
    expect(ERASE_CANNOT_REACH.map(straight)).toContain(said);
  });
});

describe('erasing, against the real store', () => {
  async function seed(owner: typeof ATHLETE_A, rides: number): Promise<ActivityId[]> {
    const ids: ActivityId[] = [];
    for (let index = 0; index < rides; index += 1) {
      const ride = rideFor(owner, { hasPosition: true });
      ids.push(ride.id);
      await harness.write(async (store) => {
        await store.putActivity(ride);
        await store.putStreamSet(streamSetFor(ride, { sampleCount: 20 }));
        // #388. The side camera's report on this ride, named in ERASE_REMOVES —
        // with its pose summary (#801), named there too.
        await store.putSideCameraReport(sideCameraReportFor(owner, ride.id));
        // #801. A model's write-up of this ride, named in ERASE_REMOVES.
        await store.putRideWriteUp(rideWriteUpFor(owner, ride.id));
        // #1063. A side-camera snapshot kept with this ride, named there too.
        await store.putCameraFrame(snapshotFor(owner, ride.id));
      });
    }
    await harness.write(async (store) => {
      await store.putRoute(routeFor(owner));
      await store.putWorkout(workoutFor(owner));
      // #384. The most sensitive row the store holds, and the one ADR 0029
      // D-11 makes the erase the only remedy for.
      await store.putCameraFrame(cameraFrameFor(owner));
      // #528. Numbers read off a picture of the rider, named in ERASE_REMOVES.
      await store.putFramingReference(framingReferenceFor(owner));
      // #1431. A ride the rider deleted, held in Recently deleted.
      const deleted = rideFor(owner, { name: 'Deleted' });
      await store.putActivity(deleted);
      await store.moveActivityToRecentlyDeleted(owner, deleted.id, unixSeconds(0));
    });
    return ids;
  }

  it('removes this athlete and reports what went', async () => {
    await seedAthletes(harness);
    const erased = await seed(ATHLETE_A, 2);

    const outcome = await harness.write(async (store) => eraseDevice(store, ATHLETE_A));

    expect(outcome.activities).toBe(2);
    expect(outcome.routes).toBe(1);
    expect(outcome.workouts).toBe(1);
    // One kept picture and a snapshot of each of the two rides (#1063).
    expect(outcome.cameraFrames).toBe(3);
    expect(outcome.recentlyDeleted).toBe(1);
    // #1431: no restore copy outlives an erase.
    expect(
      await harness.read(async (store) => store.listRecentlyDeleted(ATHLETE_A, unixSeconds(0))),
    ).toStrictEqual([]);
    // Read back through a fresh connection: the erase has to have reached disk,
    // not just the handle that ran it.
    const left = await harness.read(async (store) => store.listActivitySummaries(ATHLETE_A));
    expect(left).toStrictEqual([]);
    // ⚠️ **The assertion #384 calls the worst version of this bug** — *"a frame
    // the rider believes was erased, and was not"*. Read on a connection
    // nothing wrote through, which is the only read that can tell.
    const pictures = await harness.read(async (store) => store.listCameraFrames(ATHLETE_A));
    expect(pictures).toStrictEqual([]);
    // #528: ERASE_REMOVES names the framing reference, and this is what makes
    // that line true rather than a promise.
    const reference = await harness.read(async (store) => store.getFramingReference(ATHLETE_A));
    expect(reference).toBeUndefined();
    // #388: ERASE_REMOVES names the side camera's reports, and this is what
    // makes that line true.
    for (const id of erased) {
      const report = await harness.read(async (store) => store.getSideCameraReport(ATHLETE_A, id));
      expect(report).toBeUndefined();
      // #801: the write-up line is true too.
      const writeUp = await harness.read(async (store) => store.getRideWriteUp(ATHLETE_A, id));
      expect(writeUp).toBeUndefined();
      // #1063: and the snapshot line — the ride's page finds none.
      const snapshots = await harness.read(async (store) => store.listRideSnapshots(ATHLETE_A, id));
      expect(snapshots).toStrictEqual([]);
    }
  });

  it('throws away the snapshots held in memory BEFORE the cascade — #1063, ADR 0044 D-3 rule 4', async () => {
    await seedAthletes(harness);
    const order: string[] = [];
    await harness.write(async (store) =>
      eraseDevice(
        {
          deleteAthlete: async (owner) => {
            order.push('cascade');
            return store.deleteAthlete(owner);
          },
          ensureAthlete: async (record) => store.ensureAthlete(record),
        },
        ATHLETE_A,
        {
          heldSnapshots: {
            forget: () => {
              order.push('held snapshots');
            },
          },
        },
      ),
    );
    expect(order).toStrictEqual(['held snapshots', 'cascade']);
  });

  it('lets go of the iOS restoration hold, and the recording it names, BEFORE the cascade — #1763', async () => {
    await seedAthletes(harness);
    const order: string[] = [];
    await harness.write(async (store) =>
      eraseDevice(
        {
          deleteAthlete: async (owner) => {
            order.push('cascade');
            return store.deleteAthlete(owner);
          },
          ensureAthlete: async (record) => store.ensureAthlete(record),
        },
        ATHLETE_A,
        {
          restorationHold: {
            forget: () => {
              order.push('restoration hold');
            },
          },
        },
      ),
    );
    expect(order).toStrictEqual(['restoration hold', 'cascade']);
  });

  it('leaves another athlete alone', async () => {
    await seedAthletes(harness);
    await seed(ATHLETE_A, 1);
    await seed(ATHLETE_B, 2);

    await harness.write(async (store) => eraseDevice(store, ATHLETE_A));

    const theirPictures = await harness.read(async (store) => store.listCameraFrames(ATHLETE_B));
    // Their kept picture and a snapshot of each of their two rides (#1063).
    expect(theirPictures).toHaveLength(3);
    const theirs = await harness.read(async (store) => store.listActivitySummaries(ATHLETE_B));
    expect(theirs).toHaveLength(2);
  });

  it('puts the athlete row back, so the next write does not fail', async () => {
    // ⚠️ The regression this exists to stop is #184, exactly. `deleteAthlete`
    // removes the row every write path checks, and `ensureLocalAthlete` runs
    // once at start-up — so without the recreate, the tab survives the erase
    // and the next ride fails its first checkpoint referentially. The recorder
    // catches that and carries on in memory, so the ride runs normally right up
    // to the moment the tab closes and takes the whole thing with it.
    await seedAthletes(harness);
    await seed(ATHLETE_A, 1);

    await harness.write(async (store) =>
      eraseDevice(store, ATHLETE_A, {
        athlete: { id: ATHLETE_A, displayName: 'You', createdAt: unixSeconds(1_800_000_000) },
      }),
    );

    // The write that would have thrown.
    const after = rideFor(ATHLETE_A, { hasPosition: true });
    await expect(harness.write(async (store) => store.putActivity(after))).resolves.toBeDefined();
  });

  it('leaves no row at all when no replacement was given', async () => {
    // The other half, so the recreate is a decision the caller makes rather
    // than something this function does unconditionally: a caller that wants
    // the device genuinely empty — a test, or an uninstall path — gets that.
    await seedAthletes(harness);
    await seed(ATHLETE_A, 1);

    await harness.write(async (store) => eraseDevice(store, ATHLETE_A));

    await expect(
      harness.read(async (store) => store.getAthlete(ATHLETE_A)),
    ).resolves.toBeUndefined();
  });

  it('forgets the half-drawn route, which the store cannot see', async () => {
    // A route draft lives in `localStorage`, and its waypoints are raw
    // coordinates — usually starting at the rider's front door. `deleteAthlete`
    // cannot reach it, so an erase that only called the store would leave it
    // behind while saying this device holds nothing about you.
    await seedAthletes(harness);
    await seed(ATHLETE_A, 1);
    const forgotten: string[] = [];

    await harness.write(async (store) =>
      eraseDevice(store, ATHLETE_A, {
        drafts: {
          forget: () => {
            forgotten.push('draft');
          },
        },
      }),
    );

    expect(forgotten).toStrictEqual(['draft']);
  });

  it('forgets the palette choice after the cascade, as it does the draft (#672)', async () => {
    await seedAthletes(harness);
    await seed(ATHLETE_A, 1);
    const forgotten: string[] = [];
    await harness.write(async (store) =>
      eraseDevice(store, ATHLETE_A, {
        drafts: { forget: () => void forgotten.push('draft') },
        theme: { forget: () => void forgotten.push('theme') },
      }),
    );
    expect(forgotten).toStrictEqual(['draft', 'theme']);
  });

  it('forgets the hosted model and its key after the cascade (#518)', async () => {
    await seedAthletes(harness);
    await seed(ATHLETE_A, 1);
    const forgotten: string[] = [];
    await harness.write(async (store) =>
      eraseDevice(store, ATHLETE_A, {
        retiredHostedKey: { forget: () => void forgotten.push('retired-hosted-key') },
      }),
    );
    expect(forgotten).toStrictEqual(['retired-hosted-key']);
  });

  it('forgets this device’s sign-in to an instance after the cascade, over real storage (#777)', async () => {
    await seedAthletes(harness);
    await seed(ATHLETE_A, 1);
    const kept = new Map<string, string>([
      [INSTANCE_SESSION_STORAGE_KEY, 'token'],
      [INSTANCE_ACCOUNT_STORAGE_KEY, '{"origin":"https://ride.example"}'],
      // #1106: what the rider agreed to send that instance, which names its address.
      ['oyl.side-analyser-instance.v1', 'https://ride.example'],
      ['oyl.side-analyser-instance-hosted.v1', 'https://models.example'],
      ['oyl.units.other', 'kept'],
    ]);
    await harness.write(async (store) =>
      eraseDevice(store, ATHLETE_A, {
        instance: instanceEraser({
          getItem: (key) => kept.get(key) ?? null,
          removeItem: (key) => void kept.delete(key),
          get length() {
            return kept.size;
          },
          key: (index) => [...kept.keys()][index] ?? null,
        }),
      }),
    );
    expect([...kept.keys()]).toStrictEqual(['oyl.units.other']);
  });

  it('forgets the pending-job note after the cascade, over real storage, and only that key (#1102)', async () => {
    await seedAthletes(harness);
    await seed(ATHLETE_A, 1);
    const kept = new Map<string, string>([
      [PENDING_JOBS_STORAGE_KEY, '{"ride":{"jobId":"j"}}'],
      ['oyl.units.other', 'kept'],
    ]);
    await harness.write(async (store) =>
      eraseDevice(store, ATHLETE_A, {
        instanceAnalysis: instanceAnalysisEraser({
          getItem: (key) => kept.get(key) ?? null,
          removeItem: (key) => void kept.delete(key),
        }),
      }),
    );
    expect([...kept.keys()]).toStrictEqual(['oyl.units.other']);
  });

  it('forgets which workouts a sync changed, after the cascade, over real storage, and only that key', async () => {
    await seedAthletes(harness);
    await seed(ATHLETE_A, 1);
    const rows = new Map<string, string>([['oyl.units.other', 'kept']]);
    const storage = {
      getItem: (key: string) => rows.get(key) ?? null,
      setItem: (key: string, value: string) => void rows.set(key, value),
      removeItem: (key: string) => void rows.delete(key),
    };
    // Written as a sync writes it, and there to be read before the erase.
    markChangedBySync(storage, 'workout-a', 1);
    expect([...workoutsChangedBySync(storage)]).toStrictEqual(['workout-a']);
    expect(rows.has(SYNC_CHANGED_WORKOUTS_STORAGE_KEY)).toBe(true);

    await harness.write(async (store) =>
      eraseDevice(store, ATHLETE_A, { changedWorkouts: changedBySyncEraser(storage) }),
    );

    // Read back as the Ride screen reads it, and off the storage itself.
    expect([...workoutsChangedBySync(storage)]).toStrictEqual([]);
    expect([...rows.keys()]).toStrictEqual(['oyl.units.other']);
  });

  it('forgets every trainer’s acknowledged target, on the device and in the page, and only that key (#1305)', async () => {
    await seedAthletes(harness);
    await seed(ATHLETE_A, 1);
    const rows = new Map<string, string>([['oyl.units.other', 'kept']]);
    const storage = {
      getItem: (key: string) => rows.get(key) ?? null,
      setItem: (key: string, value: string) => void rows.set(key, value),
      removeItem: (key: string) => void rows.delete(key),
    };
    // The trainer's device id: on Android, its Bluetooth address.
    const address = deviceId('C4:7C:8D:6A:00:01');
    const memory = createTrainerTargetMemory(storage);
    memory.remember(address, watts(250), unixSeconds(1000));
    expect(rows.has(TRAINER_TARGETS_STORAGE_KEY)).toBe(true);

    await harness.write(async (store) => eraseDevice(store, ATHLETE_A, { trainerTargets: memory }));

    expect([...rows.keys()]).toStrictEqual(['oyl.units.other']);
    expect(createTrainerTargetMemory(storage).recall(address, unixSeconds(1000))).toBeUndefined();
    // The page's copy went too: the next acknowledgement, from another
    // trainer, rewrites the key without the erased one in it.
    memory.remember(deviceId('neo'), watts(150), unixSeconds(1001));
    expect(rows.get(TRAINER_TARGETS_STORAGE_KEY)).not.toContain('C4:7C');
    expect(createTrainerTargetMemory(storage).recall(address, unixSeconds(1001))).toBeUndefined();
  });

  it('forgets every remembered sensor, on the device and in the page, and only that key (#2669)', async () => {
    await seedAthletes(harness);
    await seed(ATHLETE_A, 1);
    const rows = new Map<string, string>([['oyl.units.other', 'kept']]);
    const storage = {
      getItem: (key: string) => rows.get(key) ?? null,
      setItem: (key: string, value: string) => void rows.set(key, value),
      removeItem: (key: string) => void rows.delete(key),
    };
    const address = deviceId('C4:7C:8D:6A:00:02');
    const memory = createRememberedSensors(storage);
    memory.remember({ id: address, name: 'KICKR 1F2A', role: 'trainer' });
    expect(rows.has(REMEMBERED_SENSORS_STORAGE_KEY)).toBe(true);

    await harness.write(async (store) =>
      eraseDevice(store, ATHLETE_A, { rememberedSensors: memory }),
    );

    expect([...rows.keys()]).toStrictEqual(['oyl.units.other']);
    // The app opened again remembers nothing to reconnect to.
    expect(createRememberedSensors(storage).list()).toEqual([]);
    // The page's copy went too: the next pairing rewrites the key without it.
    memory.remember({ id: deviceId('strap'), name: 'HRM-Pro', role: 'heart-rate' });
    expect(rows.get(REMEMBERED_SENSORS_STORAGE_KEY)).not.toContain('00:02');
  });

  it('does not forget the pending-job note when the cascade threw (#1102)', async () => {
    const forgotten: string[] = [];
    const refusing = {
      deleteAthlete: () => Promise.reject(new Error('refused')),
      ensureAthlete: () => Promise.reject(new Error('unreachable')),
    };
    await expect(
      eraseDevice(refusing, ATHLETE_A, {
        instanceAnalysis: { forget: () => void forgotten.push('analysis') },
      }),
    ).rejects.toThrow('refused');
    expect(forgotten).toStrictEqual([]);
  });

  it('does not forget the instance sign-in when the cascade threw (#777)', async () => {
    const forgotten: string[] = [];
    const refusing = {
      deleteAthlete: () => Promise.reject(new Error('refused')),
      ensureAthlete: () => Promise.reject(new Error('unreachable')),
    };
    await expect(
      eraseDevice(refusing, ATHLETE_A, {
        instance: { forget: () => void forgotten.push('instance') },
      }),
    ).rejects.toThrow('refused');
    expect(forgotten).toStrictEqual([]);
  });

  it('does not forget the hosted key when the cascade threw (#518)', async () => {
    const forgotten: string[] = [];
    const refusing = {
      deleteAthlete: () => Promise.reject(new Error('refused')),
      ensureAthlete: () => Promise.reject(new Error('unreachable')),
    };
    await expect(
      eraseDevice(refusing, ATHLETE_A, {
        retiredHostedKey: { forget: () => void forgotten.push('retired-hosted-key') },
      }),
    ).rejects.toThrow('refused');
    expect(forgotten).toStrictEqual([]);
  });

  it('does not forget the palette choice when the cascade threw (#672)', async () => {
    const forgotten: string[] = [];
    const refusing = {
      deleteAthlete: () => Promise.reject(new Error('refused')),
      ensureAthlete: () => Promise.reject(new Error('unreachable')),
    };
    await expect(
      eraseDevice(refusing, ATHLETE_A, { theme: { forget: () => void forgotten.push('theme') } }),
    ).rejects.toThrow('refused');
    expect(forgotten).toStrictEqual([]);
  });

  it('does not forget the draft when the cascade threw', async () => {
    // Ordered so a failed delete does not lose a half-drawn route for nothing.
    const forgotten: string[] = [];
    const refusing = {
      deleteAthlete: () => Promise.reject(new Error('refused')),
      ensureAthlete: () => Promise.reject(new Error('unreachable')),
    };

    await expect(
      eraseDevice(refusing, ATHLETE_A, {
        drafts: {
          forget: () => {
            forgotten.push('draft');
          },
        },
      }),
    ).rejects.toThrow('refused');
    expect(forgotten).toStrictEqual([]);
  });

  it('is idempotent — a second press is not an error', async () => {
    await seedAthletes(harness);
    await seed(ATHLETE_A, 1);

    await harness.write(async (store) => eraseDevice(store, ATHLETE_A));
    const again = await harness.write(async (store) => eraseDevice(store, ATHLETE_A));

    expect(again.activities).toBe(0);
  });

  it('does not say that the device holds nothing when something is left — #5274', async () => {
    await seedAthletes(harness);
    await seed(ATHLETE_A, 1);
    const route = routeFor(ATHLETE_A);
    await harness.write(async (store) => store.putRoute(route));
    await harness.discard();
    await new Promise<void>((resolve, reject) => {
      const opening = indexedDB.open(harness.databaseName);
      opening.onerror = () => {
        reject(new Error('the database refused'));
      };
      opening.onsuccess = () => {
        const change = opening.result.transaction('routes', 'readwrite');
        change.objectStore('routes').put({ ...route, createdBy: ' ' });
        change.oncomplete = () => {
          opening.result.close();
          resolve();
        };
      };
    });
    const outcome = await harness.write(async (store) => eraseDevice(store, ATHLETE_A));
    expect(outcome.leftBehind).toBe(1);
    expect(eraseSentence(outcome).split('. ').slice(1).join('. ')).toBe(
      'Some damaged data is still on this device. It does not say whose it is, ' +
        'so it may be about you or about another rider here.',
    );
  });
});

describe('the sentence afterwards', () => {
  it('counts the rides that were in Recently deleted, and only when there were some — #1431', () => {
    const counts = {
      activities: 2,
      routes: 0,
      workouts: 0,
      segments: 0,
      cameraFrames: 0,
      leftBehind: 0,
    };
    expect(eraseSentence({ ...counts, recentlyDeleted: 3 })).toBe(
      'Removed 2 rides, 3 deleted rides held for restore. This device now holds nothing about you.',
    );
    expect(eraseSentence({ ...counts, recentlyDeleted: 0 })).not.toContain('deleted');
  });

  it('counts what went', () => {
    expect(
      eraseSentence({
        activities: 4,
        routes: 2,
        workouts: 0,
        segments: 1,
        cameraFrames: 0,
        recentlyDeleted: 0,
        leftBehind: 0,
      }),
    ).toBe('Removed 4 rides, 2 routes, 1 segment. This device now holds nothing about you.');
  });

  it('says one ride rather than 1 rides', () => {
    expect(
      eraseSentence({
        activities: 1,
        routes: 0,
        workouts: 0,
        segments: 0,
        cameraFrames: 0,
        recentlyDeleted: 0,
        leftBehind: 0,
      }),
    ).toContain('1 ride.');
  });

  it('names nothing that could be a place', () => {
    // ADR 0004 decision D, applied to the one screen that runs immediately
    // after an athlete asked for their location history to be gone. A route is
    // routinely named after where it goes.
    const sentence = eraseSentence({
      activities: 3,
      routes: 1,
      workouts: 1,
      segments: 1,
      cameraFrames: 2,
      recentlyDeleted: 1,
      leftBehind: 0,
    });
    expect(sentence).toMatch(/^Removed [\d\s,a-z]+\. This device now holds nothing about you\.$/);
  });
});
