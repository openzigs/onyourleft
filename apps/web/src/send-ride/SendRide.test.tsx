// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * *Send to Strava*, pressed — #5064: what file the press produced, what address
 * it opened, in what order, and what the rider was told. The ride and the zone
 * are in a store on disk, and the file is read back from its own bytes.
 */

import { decodeFitActivity } from '@onyourleft/fit';
import { activityId, type ActivityId } from '@onyourleft/store';
import {
  ATHLETE_B,
  createStoreHarness,
  resetFixtureIds,
  streamSetFor,
  type StoreHarness,
} from '@onyourleft/store/testing';
import {
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  metres,
  unixSeconds,
} from '@onyourleft/domain';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { TRIM_JITTER_FRACTION } from '../detail/privacy';
import { scriptedAppFiles } from '../testing/app-files';
import {
  activateWithKeyboard,
  mount,
  queryAll,
  settle,
  settledWhen,
  type Mounted,
} from '../testing/mount';
import { RIDE_UNREADABLE_TEXT } from '../transfer/export-activity';
import { FILE_SAVED_TEXT, NOT_SAVED } from '../transfer/save-file';

import {
  NOT_AFFILIATED_TEXT,
  OPEN_UPLOAD_PAGE_LABEL,
  SEND_RIDE_LABEL,
  UNPLACED_LEFT_OUT_TEXT,
  UPLOAD_PAGE_URL,
  WHOLE_RIDE_TEXT,
  ZONES_LEFT_OUT_TEXT,
} from './send-ride';
import { SendRide } from './SendRide';
import {
  nearestTo,
  recordingSendRidePort,
  seedRideFromHome,
  type RecordingSendRidePort,
} from './testing';

let harness: StoreHarness;
let mounted: Mounted | undefined;

beforeEach(() => {
  resetFixtureIds();
  harness = createStoreHarness();
});

afterEach(async () => {
  mounted?.unmount();
  mounted = undefined;
  await harness.destroy();
});

function button(): HTMLButtonElement {
  const found = queryAll<HTMLButtonElement>(document.body, 'button').find(
    (each) => each.textContent === SEND_RIDE_LABEL,
  );
  if (found === undefined) throw new Error('no such button');
  return found;
}

const said = (): string => document.querySelector('[role="status"]')?.textContent ?? '';
const link = (): HTMLAnchorElement | null => document.querySelector('a');

async function press(port: RecordingSendRidePort, id: ActivityId): Promise<void> {
  mounted = await mount(<SendRide port={port} id={id} />);
  expect(link()).toBeNull();
  await activateWithKeyboard(button());
  await settledWhen(() => said() !== '', 'the outcome being said');
}

/** The line a rider can read before the press, which must be the button's own description. */
function warning(): string | undefined {
  const described = button().getAttribute('aria-describedby');
  const line = described === null ? null : document.getElementById(described);
  // Nothing says it but the line the button is described by, and the message.
  const elsewhere = queryAll<HTMLElement>(document.body, 'p').filter(
    (each) => each !== line && each.textContent === WHOLE_RIDE_TEXT,
  );
  expect(elsewhere).toStrictEqual([]);
  return line?.textContent;
}

/** Every read the line waits for has answered, whatever it answered. */
async function mountAndRead(port: RecordingSendRidePort, id: ActivityId): Promise<void> {
  let asked = 0;
  let answered = 0;
  const counted =
    <A extends readonly unknown[], R>(read: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      asked += 1;
      try {
        return await read(...args);
      } finally {
        answered += 1;
      }
    };
  const { store } = port;
  mounted = await mount(
    <SendRide
      port={{
        ...port,
        store: {
          ...store,
          getActivity: counted((owner, ride) => store.getActivity(owner, ride)),
          listPrivacyZones: counted((owner) => store.listPrivacyZones(owner)),
        },
      }}
      id={id}
    />,
  );
  await settledWhen(() => asked > 0 && asked === answered, 'the reads answering');
  await settle();
}

describe('the whole ride in the file, for a rider with no privacy zone — #5287', () => {
  it('is said before the press, and then of the file, which does hold where the ride starts and ends', async () => {
    const { ride, streams } = await seedRideFromHome(harness, {}, { zone: false });
    const port = recordingSendRidePort(harness);
    await mountAndRead(port, ride.id);
    expect(warning()).toBe(WHOLE_RIDE_TEXT);
    expect(port.did).toStrictEqual([]);

    await activateWithKeyboard(button());
    await settledWhen(() => said() !== '', 'the outcome being said');
    expect(said()).toContain(WHOLE_RIDE_TEXT);
    // Said once: the message has taken the line's place.
    expect(warning()).toBeUndefined();

    const { activity } = decodeFitActivity(port.files[0]?.bytes ?? new Uint8Array());
    const last = streams.sampleCount - 1;
    for (const [record, index] of [
      [activity.records[0], 0],
      [activity.records.at(-1), last],
    ] as const) {
      expect(record?.position?.latitude).toBeCloseTo(
        streams.channels.latitude?.[index] ?? Number.NaN,
        5,
      );
    }
  });

  it('stays said after a press that saved nothing', async () => {
    const { ride } = await seedRideFromHome(harness, {}, { zone: false });
    const port = recordingSendRidePort(harness, () => Promise.resolve('cancelled'));
    await mountAndRead(port, ride.id);
    await activateWithKeyboard(button());
    await settledWhen(() => said() !== '', 'the outcome being said');
    expect(warning()).toBe(WHOLE_RIDE_TEXT);
    expect(said()).not.toContain(WHOLE_RIDE_TEXT);
  });

  it('is not said of a ride with no position, whose file holds none', async () => {
    const { ride } = await seedRideFromHome(harness, { hasPosition: false }, { zone: false });
    await harness.write(async (store) =>
      store.putStreamSet(
        streamSetFor(ride, { sampleCount: 400, channels: ['power', 'speed', 'altitude'] }),
      ),
    );
    const port = recordingSendRidePort(harness);
    await mountAndRead(port, ride.id);
    expect(warning()).toBeUndefined();
    await activateWithKeyboard(button());
    await settledWhen(() => said() !== '', 'the outcome being said');
    expect(said()).toContain(FILE_SAVED_TEXT);
    expect(said()).not.toContain(WHOLE_RIDE_TEXT);
    const { activity } = decodeFitActivity(port.files[0]?.bytes ?? new Uint8Array());
    expect(activity.records.length).toBeGreaterThan(200);
    expect(activity.records.filter((each) => each.position !== undefined)).toStrictEqual([]);
  });

  it('is not said to a rider whose zone took something out, before or after', async () => {
    const { ride } = await seedRideFromHome(harness);
    await mountAndRead(recordingSendRidePort(harness), ride.id);
    expect(warning()).toBeUndefined();
    await activateWithKeyboard(button());
    await settledWhen(() => said() !== '', 'the outcome being said');
    expect(said()).toContain(ZONES_LEFT_OUT_TEXT);
    expect(said()).not.toContain(WHOLE_RIDE_TEXT);
  });

  it('is said when the only zone on the device is another rider’s', async () => {
    const { ride, home } = await seedRideFromHome(harness, {}, { zone: false });
    await harness.write(async (store) => store.putPrivacyZone({ ...home, athleteId: ATHLETE_B }));
    await mountAndRead(recordingSendRidePort(harness), ride.id);
    expect(warning()).toBe(WHOLE_RIDE_TEXT);
  });

  it('claims nothing of zones that cannot be read, and then saves no file', async () => {
    const { ride } = await seedRideFromHome(harness, {}, { zone: false });
    const port = recordingSendRidePort(harness);
    const unreadable: RecordingSendRidePort = {
      ...port,
      store: {
        ...port.store,
        listPrivacyZones: () => Promise.reject(new Error('latitude 51.5 is broken')),
      },
    };
    await mountAndRead(unreadable, ride.id);
    expect(warning()).toBeUndefined();
    await activateWithKeyboard(button());
    await settledWhen(() => said() !== '', 'the outcome being said');
    expect(port.did).toStrictEqual([]);
    expect(said()).toContain(RIDE_UNREADABLE_TEXT);
    expect(said()).not.toContain(WHOLE_RIDE_TEXT);
    expect(said()).not.toContain('51.5');
  });
});

describe('a press that saves the file', () => {
  it('saves the ride with nothing of a privacy zone in it, then opens the upload page', async () => {
    const { ride, home } = await seedRideFromHome(harness);
    const port = recordingSendRidePort(harness);
    await press(port, ride.id);

    expect(port.did).toStrictEqual(['save', 'open']);
    const { activity, faults } = decodeFitActivity(port.files[0]?.bytes ?? new Uint8Array());
    expect(faults).toStrictEqual([]);
    const positions = activity.records.flatMap((record) =>
      record.position === undefined ? [] : [record.position],
    );
    expect(positions.length).toBeGreaterThan(200);
    expect(nearestTo(home, positions)).toBeGreaterThan(home.radius * (1 - TRIM_JITTER_FRACTION));
    // The ride's page has those points still: it was the copy that was trimmed.
    const kept = await harness.read(async (store) => store.getStreamSet(ride.athleteId, ride.id));
    expect(kept?.channels.latitude?.[0]).toBeDefined();
  });

  it('opens one address for every ride: nothing of the ride is in it', async () => {
    const { ride } = await seedRideFromHome(harness);
    const port = recordingSendRidePort(harness);
    await press(port, ride.id);
    expect(port.opened).toStrictEqual(['https://www.strava.com/upload/select']);
    expect(link()?.getAttribute('href')).toBe(UPLOAD_PAGE_URL);
  });

  it('says where the file is, what to do on the page, and that the zones are left out', async () => {
    const { ride } = await seedRideFromHome(harness);
    await press(recordingSendRidePort(harness), ride.id);
    expect(said()).toContain(FILE_SAVED_TEXT);
    // The name it was offered under, and no promise that it was kept.
    expect(said()).toContain(
      'Its name is “Tuesday loop.fit”, unless it was changed as it was saved.',
    );
    expect(said()).toContain('On Strava’s page, choose that file.');
    expect(said()).toContain(ZONES_LEFT_OUT_TEXT);
    expect(document.body.textContent).toContain(NOT_AFFILIATED_TEXT);
    // The page again, for a browser that did not open it by itself.
    expect(link()?.textContent).toBe(OPEN_UPLOAD_PAGE_LABEL);
    expect(link()?.target).toBe('_blank');
    expect(link()?.rel).toBe('noreferrer');
  });

  it('says a browser has the file and never that it is saved, and says nothing of zones it met none of', async () => {
    const { ride, home } = await seedRideFromHome(harness);
    const elsewhere = geographicPosition(degreesLatitude(0), degreesLongitude(0));
    await harness.write(async (store) => store.putPrivacyZone({ ...home, centre: elsewhere }));
    const port = recordingSendRidePort(harness, () => Promise.resolve('downloads'));
    await press(port, ride.id);
    expect(port.did).toStrictEqual(['save', 'open']);
    expect(said()).toContain(
      'Your browser has this ride’s file, and usually saves it in Downloads.',
    );
    expect(said()).not.toContain('Saved');
    expect(said()).not.toContain('privacy zones');
    expect(said()).not.toContain(UNPLACED_LEFT_OUT_TEXT);
  });

  it('says that a start with no recorded position was left out', async () => {
    const { ride, home, streams } = await seedRideFromHome(harness);
    const { latitude, longitude, ...others } = streams.channels;
    await harness.write(async (store) => {
      await store.putStreamSet({
        ...streams,
        channels: {
          ...others,
          latitude: latitude?.map((each, index) => (index < 60 ? undefined : each)),
          longitude: longitude?.map((each, index) => (index < 60 ? undefined : each)),
        },
      });
      await store.putPrivacyZone({ ...home, radius: metres(30) });
    });
    await press(recordingSendRidePort(harness), ride.id);
    expect(said()).toContain(UNPLACED_LEFT_OUT_TEXT);
    // No recorded point was in a zone, so the file is not said to have lost one.
    expect(said()).not.toContain(ZONES_LEFT_OUT_TEXT);
  });

  it('says what the file could not hold', async () => {
    // A device with a dead clock records 1970, before a FIT file's first instant.
    const { ride } = await seedRideFromHome(harness, { startedAt: unixSeconds(0) });
    await press(recordingSendRidePort(harness), ride.id);
    expect(said()).toContain(
      'Not everything fitted in it: a timestamp this format cannot hold was left out.',
    );
  });

  it('does one thing for two presses', async () => {
    const { ride } = await seedRideFromHome(harness);
    let answer: (where: 'chosen') => void = () => undefined;
    const port = recordingSendRidePort(
      harness,
      async () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    mounted = await mount(<SendRide port={port} id={ride.id} />);
    await activateWithKeyboard(button());
    await activateWithKeyboard(button());
    await settledWhen(() => port.did.length > 0, 'the save being asked for');
    expect(button().getAttribute('aria-busy')).toBe('true');
    await activateWithKeyboard(button());
    answer('chosen');
    await settledWhen(() => said() !== '', 'the outcome being said');
    expect(port.did).toStrictEqual(['save', 'open']);
    expect(button().getAttribute('aria-busy')).toBeNull();
  });
});

describe('a press in an app, over its save screen', () => {
  it('says saved and opens the page only once the file is on the rider’s disk', async () => {
    const { ride, home } = await seedRideFromHome(harness);
    let choose: () => void = () => undefined;
    const app = scriptedAppFiles(
      async () =>
        new Promise((resolve) => {
          choose = () => {
            resolve('choose');
          };
        }),
    );
    const port = recordingSendRidePort(harness, app.saver.save);
    mounted = await mount(<SendRide port={port} id={ride.id} />);
    await activateWithKeyboard(button());
    await settledWhen(() => app.screens.length === 1, 'the save screen being opened');
    expect(port.opened).toStrictEqual([]);
    expect(said()).toBe('');

    choose();
    await settledWhen(() => said() !== '', 'the outcome being said');
    expect(port.did).toStrictEqual(['save', 'open']);
    expect(said()).toContain(`Saved: ${FILE_SAVED_TEXT}`);
    expect(app.saved.map((file) => file.name)).toStrictEqual(['Tuesday loop.fit']);
    const { activity } = decodeFitActivity(app.saved[0]?.bytes ?? new Uint8Array());
    const positions = activity.records.flatMap(({ position }) =>
      position === undefined ? [] : [position],
    );
    expect(positions.length).toBeGreaterThan(200);
    expect(nearestTo(home, positions)).toBeGreaterThan(home.radius * (1 - TRIM_JITTER_FRACTION));
  });

  it('opens no page over a file it could not check, never calls it saved, and links the page', async () => {
    const { ride } = await seedRideFromHome(harness);
    const app = scriptedAppFiles(() => 'unchecked', { platform: 'ios' });
    const port = recordingSendRidePort(harness, app.saver.save);
    await press(port, ride.id);
    expect(app.saved).toHaveLength(1);
    expect(port.opened).toStrictEqual([]);
    expect(said()).toContain(`Not checked: ${NOT_SAVED.unchecked.text}`);
    expect(said()).not.toContain('Saved');
    // What the file does not hold is said of this one too.
    expect(said()).toContain(ZONES_LEFT_OUT_TEXT);
    expect(link()?.getAttribute('href')).toBe(UPLOAD_PAGE_URL);
    expect(document.body.textContent).toContain(NOT_AFFILIATED_TEXT);
  });
});

describe('a press while a ride is being recorded', () => {
  it('opens nothing by itself, says the file is saved, and has the page as a link', async () => {
    const { ride } = await seedRideFromHome(harness);
    const port = recordingSendRidePort(harness, undefined, () => true);
    await press(port, ride.id);
    expect(port.did).toStrictEqual(['save']);
    expect(said()).toContain(`Saved: ${FILE_SAVED_TEXT}`);
    expect(link()?.textContent).toBe(OPEN_UPLOAD_PAGE_LABEL);
    expect(link()?.getAttribute('href')).toBe(UPLOAD_PAGE_URL);
  });

  it('is asked once the file is saved: a ride that ended meanwhile keeps nothing shut', async () => {
    const { ride } = await seedRideFromHome(harness);
    let riding = true;
    const port = recordingSendRidePort(
      harness,
      () => {
        riding = false;
        return Promise.resolve('chosen');
      },
      () => riding,
    );
    await press(port, ride.id);
    expect(port.did).toStrictEqual(['save', 'open']);
  });
});

describe('a press that saves no file opens no page', () => {
  it.each([
    ['cancelled', 'when the rider left the save screen', NOT_SAVED.cancelled.text],
    ['failed', 'when the save failed, and says why', NOT_SAVED.failed.text],
    ['damaged', 'when an older file may be damaged, and says so', NOT_SAVED.damaged.text],
  ] as const)('%s: %s', async (how, _when, text) => {
    const { ride } = await seedRideFromHome(harness);
    const app = scriptedAppFiles(
      () => (({ cancelled: 'leave', failed: 'fail', damaged: 'damage' }) as const)[how],
    );
    const port = recordingSendRidePort(harness, app.saver.save);
    await press(port, ride.id);
    expect(app.screens).toStrictEqual(['Tuesday loop.fit']);
    expect(app.saved).toStrictEqual([]);
    expect(port.opened).toStrictEqual([]);
    expect(said()).toMatch(/Not saved:/);
    expect(said()).toContain(text);
    // No word of the error's own, and nothing to press for a file that is not there.
    expect(said()).not.toContain('EIO');
    expect(link()).toBeNull();
  });

  it('when all of the ride is inside a privacy zone', async () => {
    const { ride, home } = await seedRideFromHome(harness);
    await harness.write(async (store) => store.putPrivacyZone({ ...home, radius: metres(5_000) }));
    const port = recordingSendRidePort(harness);
    await press(port, ride.id);
    expect(port.did).toStrictEqual([]);
    expect(said()).toContain('All of this ride is inside your privacy zones.');
  });

  it('when the ride is gone, and when it cannot be read', async () => {
    await seedRideFromHome(harness);
    const port = recordingSendRidePort(harness);
    await press(port, activityId('no-such-ride'));
    expect(port.did).toStrictEqual([]);
    expect(said()).toContain('Not saved: ');
    expect(said()).toContain('The file was not saved. This ride is no longer on this device.');
    mounted?.unmount();

    const unreadable: RecordingSendRidePort = {
      ...port,
      store: {
        ...port.store,
        getActivity: () => Promise.reject(new Error('latitude 51.5 is broken')),
      },
    };
    await press(unreadable, activityId('any'));
    expect(port.did).toStrictEqual([]);
    expect(said()).toContain('This device could not read the ride.');
    expect(said()).not.toContain('51.5');
  });
});
