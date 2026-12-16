// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A rider can always take their own shared efforts off** (#4473) — through
 * the routes a device calls, sealed, against the real store, and read back the
 * way another rider reads a board.
 *
 * Withdrawing one's own efforts must not depend on whether the segment is one
 * the rider may still see, and must say nothing about that segment. And
 * `GET /v1/segment-efforts` lists the caller's own shared efforts, and nobody
 * else's — three riders at least, as every test about whose rows are whose.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { contentHashOf, signActivityRecord } from '@onyourleft/domain';

import {
  startIdentityInstance,
  testDevice,
  type IdentityInstance,
} from '../auth/identity-testing.ts';
import { claimsFor, longGpx } from '../sync/sync-testing.ts';
import { sha256Bytes, toBase64 } from '../sync/sync.ts';
import { definitionFixture, publish, RIDE_STARTED_AT } from './segments-testing.ts';
import type { Board, SharedEffortView } from './segments.ts';

interface Rider {
  readonly token: string;
  readonly athleteId: string;
  readonly content: string;
}

let world: IdentityInstance;
/** A different file for every rider's ride: the same bytes from two riders would be one file. */
let rideSeconds = 60;

beforeAll(async () => {
  world = await startIdentityInstance({ bodyLimitBytes: 256 * 1024 });
});
afterAll(() => world.close());

/**
 * A signed-in rider named `name`, with one synced ride: a file of its own, or
 * the file `sameAs` holds when given (two riders may sync the same bytes).
 */
async function rider(name: string, sameAs?: number): Promise<Rider & { readonly file: number }> {
  const device = await testDevice();
  const session = await world.signIn(device, { displayName: name });
  if (session.status !== 200) throw new Error(`sign-in answered ${String(session.status)}`);
  const token = session.body.sessionToken as string;
  if (sameAs === undefined) rideSeconds += 1;
  const file = sameAs ?? rideSeconds;
  const bytes = longGpx(file);
  const record = await signActivityRecord(
    {
      claims: claimsFor(`own-${String(file)}`),
      contentHash: await contentHashOf(bytes, sha256Bytes),
    },
    device.signingKey,
  );
  const synced = await world.call('POST', '/v1/sync/records', {
    token,
    body: { record, file: toBase64(bytes) },
  });
  if (synced.status !== 200) throw new Error(JSON.stringify(synced.body));
  return {
    token,
    athleteId: session.body.athleteId as string,
    content: (synced.body as { contentSha256: string }).contentSha256,
    file,
  };
}

let segmentNumber = 0;
/** A segment of its own for each test, published by `who`. */
async function segmentBy(who: Rider): Promise<string> {
  segmentNumber += 1;
  return publish(world, who.token, definitionFixture(`Own efforts ${String(segmentNumber)}`));
}

function share(
  who: Rider,
  segmentId: string,
  efforts: readonly { elapsedSeconds: number; visibility?: 'public' | 'private-match' }[],
) {
  return world.call('POST', `/v1/segments/${segmentId}/efforts/${who.content}`, {
    token: who.token,
    body: {
      efforts: efforts.map((effort, index) => ({
        startedAt: RIDE_STARTED_AT + 60 + index * 600,
        elapsedSeconds: effort.elapsedSeconds,
        visibility: effort.visibility ?? 'public',
      })),
    },
  });
}

/** A rider whose ride is public here, with one public effort on `segmentId`. */
async function onTheBoard(
  name: string,
  segmentId: string,
  elapsedSeconds: number,
  sameAs?: number,
) {
  const who = await rider(name, sameAs);
  const visible = await world.call('POST', `/v1/sync/records/${who.content}/visibility`, {
    token: who.token,
    body: { visibility: 'public' },
  });
  expect(visible.status).toBe(200);
  expect((await share(who, segmentId, [{ elapsedSeconds }])).status).toBe(200);
  return who;
}

async function riders(viewer: Rider, segmentId: string): Promise<number[]> {
  const answer = await world.call('GET', `/v1/segments/${segmentId}/leaderboard`, {
    token: viewer.token,
  });
  if (answer.status !== 200) throw new Error(JSON.stringify(answer.body));
  return (answer.body as Board).rows.map((row) => row.elapsedSeconds);
}

async function listed(who: Rider, query = ''): Promise<readonly SharedEffortView[]> {
  const answer = await world.call('GET', `/v1/segment-efforts${query}`, { token: who.token });
  if (answer.status !== 200) throw new Error(JSON.stringify(answer.body));
  return (answer.body as { items: SharedEffortView[] }).items;
}

/** The segment `publisher` published is no longer one `who` may see. */
async function outOfSight(publisher: Rider, who: Rider, segmentId: string): Promise<void> {
  expect(
    (await world.call('POST', `/v1/blocks/${who.athleteId}`, { token: publisher.token })).status,
  ).toBeLessThan(300);
  expect((await world.call('GET', `/v1/segments/${segmentId}`, { token: who.token })).status).toBe(
    404,
  );
}

describe('withdrawing one’s own efforts (#4473)', () => {
  it('takes them off a segment the rider can no longer see, and off every other rider’s board', async () => {
    const ann = await rider('Ann');
    const segmentId = await segmentBy(ann);
    const bea = await onTheBoard('Bea', segmentId, 301);
    const cy = await onTheBoard('Cy', segmentId, 302);
    expect(await riders(cy, segmentId)).toEqual([301, 302]);

    await outOfSight(ann, bea, segmentId);
    // Still on the board another rider reads: that is what must be withdrawable.
    expect(await riders(cy, segmentId)).toEqual([301, 302]);

    const withdrawn = await share(bea, segmentId, []);
    expect(withdrawn.status).toBe(200);
    expect(withdrawn.body).toEqual({ efforts: 0 });
    // Read back the way another rider reads it, and the way the rider lists their own.
    expect(await riders(cy, segmentId)).toEqual([302]);
    expect((await listed(bea)).filter((each) => each.segmentId === segmentId)).toEqual([]);
  });

  it('the control: takes them off a segment the rider still sees, the same way', async () => {
    const ann = await rider('Ann');
    const segmentId = await segmentBy(ann);
    const bea = await onTheBoard('Bea', segmentId, 301);
    const cy = await onTheBoard('Cy', segmentId, 302);
    expect(
      (await world.call('GET', `/v1/segments/${segmentId}`, { token: bea.token })).status,
    ).toBe(200);

    const withdrawn = await share(bea, segmentId, []);
    expect(withdrawn.status).toBe(200);
    expect(withdrawn.body).toEqual({ efforts: 0 });
    expect(await riders(cy, segmentId)).toEqual([302]);
  });

  it('still refuses to SHARE an effort on a segment the rider can no longer see', async () => {
    const ann = await rider('Ann');
    const segmentId = await segmentBy(ann);
    const bea = await onTheBoard('Bea', segmentId, 301);
    const cy = await onTheBoard('Cy', segmentId, 302);
    await outOfSight(ann, bea, segmentId);

    expect((await share(bea, segmentId, [{ elapsedSeconds: 250 }])).status).toBe(404);
    expect(await riders(cy, segmentId)).toEqual([301, 302]);
  });

  it('says nothing about the segment: the same answer whether the rider sees it, cannot, or it is not there', async () => {
    const ann = await rider('Ann');
    const dan = await rider('Dan');
    const hidden = await segmentBy(ann);
    const seen = await segmentBy(dan);
    const bea = await onTheBoard('Bea', hidden, 301);
    expect((await share(bea, seen, [{ elapsedSeconds: 290 }])).status).toBe(200);
    await outOfSight(ann, bea, hidden);
    // The one Dan published is still one Bea sees.
    expect((await world.call('GET', `/v1/segments/${seen}`, { token: bea.token })).status).toBe(
      200,
    );

    const fromHidden = await share(bea, hidden, []);
    const fromSeen = await share(bea, seen, []);
    const fromNothing = await share(bea, 'f'.repeat(32), []);
    expect(fromHidden).toEqual(fromSeen);
    expect(fromHidden).toEqual(fromNothing);
    // No path, name, owner or anybody's effort: the count of what it kept, none.
    expect(JSON.stringify(fromHidden.body)).toBe('{"efforts":0}');
    // Only an id that cannot name a segment is refused.
    expect((await share(bea, 'not-a-segment', [])).status).toBe(404);
  });

  it('only from the rider’s own synced ride: another rider’s file is `not_found`, and theirs stays', async () => {
    const ann = await rider('Ann');
    const segmentId = await segmentBy(ann);
    const bea = await onTheBoard('Bea', segmentId, 301);
    const cy = await onTheBoard('Cy', segmentId, 302);
    const answer = await world.call('POST', `/v1/segments/${segmentId}/efforts/${cy.content}`, {
      token: bea.token,
      body: { efforts: [] },
    });
    expect(bea.content).not.toBe(cy.content);
    expect(answer.status).toBe(404);
    expect(await riders(ann, segmentId)).toEqual([301, 302]);
  });
});

describe('withdrawing from a file another rider also synced (#4473)', () => {
  it('takes off only the caller’s own efforts: the other rider’s from the same file stay on the board', async () => {
    const ann = await rider('Ann');
    const segmentId = await segmentBy(ann);
    const bea = await onTheBoard('Bea', segmentId, 301);
    const cy = await onTheBoard('Cy', segmentId, 302, bea.file);
    expect(cy.content).toBe(bea.content);
    expect(await riders(ann, segmentId)).toEqual([301, 302]);

    expect((await share(bea, segmentId, [])).status).toBe(200);
    expect(await riders(ann, segmentId)).toEqual([302]);
    expect(
      (await listed(cy, `?segmentId=${segmentId}`)).map((each) => each.elapsedSeconds),
    ).toEqual([302]);
  });
});

describe('listing one’s own shared efforts: `GET /v1/segment-efforts` (#4473)', () => {
  it('answers each of three riders their own efforts, and nobody else’s', async () => {
    const ann = await rider('Ann');
    const first = await segmentBy(ann);
    const second = await segmentBy(ann);
    const bea = await onTheBoard('Bea', first, 301);
    const cy = await onTheBoard('Cy', first, 302);
    const dee = await onTheBoard('Dee', first, 303);
    expect(
      (await share(bea, second, [{ elapsedSeconds: 280, visibility: 'private-match' }])).status,
    ).toBe(200);

    const theirs = (who: Rider) =>
      listed(who).then((items) =>
        items
          .filter((each) => each.segmentId === first || each.segmentId === second)
          .map((each) => ({
            segmentId: each.segmentId,
            content: each.content,
            elapsedSeconds: each.elapsedSeconds,
            visibility: each.visibility,
          }))
          .sort((a, b) => a.elapsedSeconds - b.elapsedSeconds),
      );
    expect(await theirs(bea)).toEqual([
      { segmentId: second, content: bea.content, elapsedSeconds: 280, visibility: 'private-match' },
      { segmentId: first, content: bea.content, elapsedSeconds: 301, visibility: 'public' },
    ]);
    expect(await theirs(cy)).toEqual([
      { segmentId: first, content: cy.content, elapsedSeconds: 302, visibility: 'public' },
    ]);
    expect(await theirs(dee)).toEqual([
      { segmentId: first, content: dee.content, elapsedSeconds: 303, visibility: 'public' },
    ]);
    // The publisher shared nothing, so is listed nothing — not the efforts on their segment.
    expect(await theirs(ann)).toEqual([]);
  });

  it('lists an effort on a segment the rider can no longer see, and nothing else of that segment', async () => {
    const ann = await rider('Ann');
    const segmentId = await segmentBy(ann);
    const bea = await onTheBoard('Bea', segmentId, 301);
    await outOfSight(ann, bea, segmentId);

    const items = (await listed(bea)).filter((each) => each.segmentId === segmentId);
    expect(items).toEqual([
      {
        segmentId,
        content: bea.content,
        startedAt: RIDE_STARTED_AT + 60,
        elapsedSeconds: 301,
        visibility: 'public',
      },
    ]);
  });

  it('with `?segmentId=`, answers that segment’s efforts only, however many the rider shared elsewhere', async () => {
    const ann = await rider('Ann');
    const wanted = await segmentBy(ann);
    const bea = await onTheBoard('Bea', wanted, 301);
    // Twenty efforts on each of five other segments: a hundred the filter leaves out.
    for (let other = 0; other < 5; other += 1) {
      const elsewhere = await segmentBy(ann);
      const twenty = Array.from({ length: 20 }, (_, index) => ({
        startedAt: RIDE_STARTED_AT + 60 + index * 100,
        elapsedSeconds: 200 + index,
        visibility: 'public',
      }));
      const shared = await world.call('POST', `/v1/segments/${elsewhere}/efforts/${bea.content}`, {
        token: bea.token,
        body: { efforts: twenty },
      });
      expect(shared.status).toBe(200);
    }
    expect((await listed(bea)).length).toBe(101);

    expect(await listed(bea, `?segmentId=${wanted}`)).toEqual([
      {
        segmentId: wanted,
        content: bea.content,
        startedAt: RIDE_STARTED_AT + 60,
        elapsedSeconds: 301,
        visibility: 'public',
      },
    ]);
    // Another rider asking for the same segment gets their own, none.
    const cy = await rider('Cy');
    expect(await listed(cy, `?segmentId=${wanted}`)).toEqual([]);
  });

  it('refuses a `segmentId` that cannot name a segment, or one given twice, naming it', async () => {
    const bea = await rider('Bea');
    for (const query of [
      '?segmentId=not-a-segment',
      `?segmentId=${'a'.repeat(32)}&segmentId=${'b'.repeat(32)}`,
    ]) {
      const answer = await world.call('GET', `/v1/segment-efforts${query}`, { token: bea.token });
      expect(answer.status).toBe(400);
      expect(JSON.stringify(answer.body)).toContain('segmentId');
    }
  });
});
