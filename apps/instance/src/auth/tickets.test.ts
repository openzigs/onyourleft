// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Room tickets (#772) and what another rider may see (#774), through the real
 * routes and the real room core (`room/core/room.ts`) with THIS book as its
 * admission — the verifier #779's core calls at hello.
 */

import { afterEach, describe, expect, it } from 'vitest';

import { createRoom, type Admission, type Outbound } from '../room/core/room.ts';
import { FLAT_COURSE, helloText, reportText } from '../room/core/room-testing.ts';
import { roomSettings, type RoomSettings } from '../room/core/settings.ts';
import { DEFAULT_LIMITS } from './identity.ts';
import { createTicketBook, TICKET_LIFETIME_MS, UNSPENT_TICKETS_PER_ATHLETE } from './tickets.ts';
import { startIdentityInstance, testDevice, type IdentityInstance } from './identity-testing.ts';

let world: IdentityInstance | undefined;
afterEach(async () => {
  await world?.close();
  world = undefined;
});

const ROOM = 'room-1';

async function withRoom(
  options: Parameters<typeof startIdentityInstance>[0] = {},
): Promise<IdentityInstance> {
  world = await startIdentityInstance(options);
  await world.freshRead(async (store) => {
    for (const id of [ROOM, 'room-2']) {
      await store.putRoom({
        id,
        kind: 'race',
        visibility: 'private',
        routeSha256: 'a'.repeat(64),
        physicsVersion: 1,
      });
    }
  });
  return world;
}

async function rider(w: IdentityInstance, displayName: string) {
  const session = await w.signIn(await testDevice(), { displayName });
  return {
    athleteId: session.body.athleteId as string,
    token: session.body.sessionToken as string,
  };
}

/** What the ticket route answers: the ticket, and the rejoin token beside it (#3793). */
async function mintedFor(
  w: IdentityInstance,
  token: string,
  mass: number,
  room = ROOM,
): Promise<{ ticket: string; rejoinToken: string }> {
  const answer = await w.call('POST', `/v1/rooms/${room}/ticket`, {
    token,
    body: { declaredMassKilograms: mass },
  });
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  const body = answer.body as { ticket: string; expiresAt: number; rejoinToken: string };
  // Unix SECONDS, like every other expiresAt in the API (#861's review).
  expect(Number.isInteger(body.expiresAt)).toBe(true);
  expect(body.expiresAt * 1000 - w.clock.ms).toBeGreaterThan(0);
  expect(body.expiresAt * 1000 - w.clock.ms).toBeLessThanOrEqual(30_000);
  return { ticket: body.ticket, rejoinToken: body.rejoinToken };
}

/** What a room worker's question is answered: the ticket spent, for one room. */
const admits =
  (w: IdentityInstance, room = ROOM) =>
  (ticket: string) =>
    w.identity.roomSessions.admit(room, ticket, 'a-socket');

/** The room core over it, each hello's ticket asked first, as `room-host.ts` does. */
function roomFor(w: IdentityInstance, settings: RoomSettings) {
  const admitted = new Map<string, Admission | undefined>();
  const room = createRoom(settings, (ticket) => admitted.get(ticket));
  const hello = async (connection: number, ticket: string): Promise<Outbound[]> => {
    admitted.set(ticket, await admits(w)(ticket));
    return room.receive(connection, helloText(ticket), 0);
  };
  return { room, hello };
}

async function ticketFor(
  w: IdentityInstance,
  token: string,
  mass: number,
  room = ROOM,
): Promise<string> {
  return (await mintedFor(w, token, mass, room)).ticket;
}

describe('a room ticket (#772)', () => {
  it('admits its athlete, with the mass they declared, once', async () => {
    const w = await withRoom();
    const anna = await rider(w, 'Anna');
    const ticket = await ticketFor(w, anna.token, 64.5);
    const admit = admits(w);
    expect(await admit(ticket)).toEqual({
      athleteId: anna.athleteId,
      declaredMassKilograms: 64.5,
      displayName: 'Anna',
      blocks: [],
    });
    expect(await admit(ticket), 'reused').toBeUndefined();
  });

  it('names its athlete by the public projection, so a hidden name is `Rider` — #1347', async () => {
    const w = await withRoom();
    const anna = await rider(w, 'Anna');
    const bea = await rider(w, 'Bea');
    await w.freshRead((store) =>
      store.moderate({
        action: 'hide_display_name',
        actorAthleteId: anna.athleteId,
        targetAthleteId: bea.athleteId,
        reportId: null,
        reason: 'test',
        at: 1,
      }),
    );
    const admit = admits(w);
    expect((await admit(await ticketFor(w, bea.token, 70)))?.displayName).toBe('Rider');
    expect((await admit(await ticketFor(w, anna.token, 70)))?.displayName).toBe('Anna');
  });

  it('refuses an expired ticket', async () => {
    const w = await withRoom();
    const ticket = await ticketFor(w, (await rider(w, 'Anna')).token, 70);
    w.clock.ms += TICKET_LIFETIME_MS;
    expect(await admits(w)(ticket)).toBeUndefined();
  });

  it('refuses the session token presented as a ticket', async () => {
    const w = await withRoom();
    const anna = await rider(w, 'Anna');
    await ticketFor(w, anna.token, 70);
    expect(await admits(w)(anna.token)).toBeUndefined();
  });

  it('refuses a ticket for another room', async () => {
    const w = await withRoom();
    const ticket = await ticketFor(w, (await rider(w, 'Anna')).token, 70, 'room-2');
    expect(await admits(w)(ticket)).toBeUndefined();
  });

  it('is not minted without a live session, for a room that does not exist, or for an implausible mass', async () => {
    const w = await withRoom();
    const anna = await rider(w, 'Anna');
    expect(
      (await w.call('POST', `/v1/rooms/${ROOM}/ticket`, { body: { declaredMassKilograms: 70 } }))
        .status,
    ).toBe(401);
    expect(
      (
        await w.call('POST', '/v1/rooms/no-such-room/ticket', {
          token: anna.token,
          body: { declaredMassKilograms: 70 },
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await w.call('POST', `/v1/rooms/${ROOM}/ticket`, {
          token: anna.token,
          body: { declaredMassKilograms: 2 },
        })
      ).status,
    ).toBe(400);
  });

  it('is what the room core’s hello takes: a reused ticket, an expired one and a session token are each refused there', async () => {
    const w = await withRoom();
    const anna = await rider(w, 'Anna');
    const { hello } = roomFor(
      w,
      roomSettings({ kind: 'race', ridingPosition: 'hoods', course: FLAT_COURSE }),
    );
    const ticket = await ticketFor(w, anna.token, 70);
    const refused = (out: Outbound[], connection: number) =>
      out.some(
        (o) =>
          o.kind === 'send' &&
          o.connection === connection &&
          o.message.type === 'refuse' &&
          o.message.reason === 'ticket-refused',
      );
    expect(refused(await hello(1, ticket), 1)).toBe(false);
    expect(refused(await hello(2, ticket), 2), 'reused').toBe(true);
    expect(refused(await hello(3, anna.token), 3), 'session token').toBe(true);
    const late = await ticketFor(w, anna.token, 70);
    w.clock.ms += TICKET_LIFETIME_MS + 1;
    expect(refused(await hello(4, late), 4), 'expired').toBe(true);
  });
});

describe('a ticket’s rejoin token (#3793)', () => {
  it('names its ticket’s athlete for its room, as often as it is asked, and spends nothing', async () => {
    const w = await withRoom();
    const anna = await rider(w, 'Anna');
    const { ticket, rejoinToken } = await mintedFor(w, anna.token, 70);
    // What a URL can carry: unpadded base64url, and not the ticket.
    expect(rejoinToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(rejoinToken).not.toBe(ticket);
    expect(w.identity.rejoinerOf(ROOM, rejoinToken)).toBe(anna.athleteId);
    expect(w.identity.rejoinerOf(ROOM, rejoinToken), 'asked again').toBe(anna.athleteId);
    // Asking spent nothing: the ticket still admits her, once.
    expect((await admits(w)(ticket))?.athleteId).toBe(anna.athleteId);
  });

  it('admits nobody: presented as a ticket it is refused, and its ticket is still good', async () => {
    const w = await withRoom();
    const anna = await rider(w, 'Anna');
    const { ticket, rejoinToken } = await mintedFor(w, anna.token, 70);
    expect(await admits(w)(rejoinToken)).toBeUndefined();
    expect((await admits(w)(ticket))?.athleteId).toBe(anna.athleteId);
  });

  it('names nobody for another room, for the ticket itself, or for a token nobody minted', async () => {
    const w = await withRoom();
    const anna = await rider(w, 'Anna');
    const { ticket, rejoinToken } = await mintedFor(w, anna.token, 70);
    expect(w.identity.rejoinerOf('room-2', rejoinToken), 'another room').toBeUndefined();
    expect(w.identity.rejoinerOf(ROOM, ticket), 'the ticket').toBeUndefined();
    expect(w.identity.rejoinerOf(ROOM, anna.token), 'the session token').toBeUndefined();
    expect(w.identity.rejoinerOf(ROOM, 'x'.repeat(43)), 'made up').toBeUndefined();
  });

  it('ends with its ticket: once that is spent, has expired, or was refused for another room', async () => {
    const w = await withRoom();
    const anna = await rider(w, 'Anna');
    const spent = await mintedFor(w, anna.token, 70);
    expect(await admits(w)(spent.ticket)).toBeDefined();
    expect(w.identity.rejoinerOf(ROOM, spent.rejoinToken), 'spent').toBeUndefined();
    // A ticket presented to the wrong room is spent there, and its token with it.
    const misused = await mintedFor(w, anna.token, 70);
    expect(await admits(w, 'room-2')(misused.ticket)).toBeUndefined();
    expect(w.identity.rejoinerOf(ROOM, misused.rejoinToken), 'misused').toBeUndefined();
    const late = await mintedFor(w, anna.token, 70);
    w.clock.ms += TICKET_LIFETIME_MS;
    expect(w.identity.rejoinerOf(ROOM, late.rejoinToken), 'expired').toBeUndefined();
  });
});

describe('what one athlete can make the book hold (#3815)', () => {
  const admission = (athleteId: string) => ({
    athleteId,
    declaredMassKilograms: 70,
    displayName: athleteId,
  });
  function book() {
    const clock = { ms: 1_000_000 };
    let next = 0;
    return {
      clock,
      tickets: createTicketBook(
        () => clock.ms,
        () => `token-${String((next += 1))}`,
      ),
    };
  }

  it('holds at most UNSPENT_TICKETS_PER_ATHLETE of one athlete’s, dropping the oldest, and leaves another athlete’s alone', () => {
    const { tickets } = book();
    const bea = tickets.mint(ROOM, admission('bea'));
    const anna = Array.from({ length: UNSPENT_TICKETS_PER_ATHLETE + 2 }, () =>
      tickets.mint(ROOM, admission('anna')),
    );
    expect(tickets.size).toBe(UNSPENT_TICKETS_PER_ATHLETE + 1);
    const admit = tickets.admitterFor(ROOM);
    // The two oldest are gone, their rejoin tokens with them.
    for (const dropped of anna.slice(0, 2)) {
      expect(tickets.holderOf(ROOM, dropped.rejoinToken)).toBeUndefined();
      expect(admit(dropped.ticket)).toBeUndefined();
    }
    // The newest still admit, and so does the other athlete's.
    for (const kept of anna.slice(2)) {
      expect(tickets.holderOf(ROOM, kept.rejoinToken)).toBe('anna');
      expect(admit(kept.ticket)?.athleteId).toBe('anna');
    }
    expect(admit(bea.ticket)?.athleteId).toBe('bea');
    expect(tickets.size).toBe(0);
  });

  it('counts only what is unspent: spending one makes room without dropping another', () => {
    const { tickets } = book();
    const held = Array.from({ length: UNSPENT_TICKETS_PER_ATHLETE }, () =>
      tickets.mint(ROOM, admission('anna')),
    );
    const admit = tickets.admitterFor(ROOM);
    expect(admit(held[0]?.ticket ?? '')?.athleteId).toBe('anna');
    tickets.mint(ROOM, admission('anna'));
    for (const kept of held.slice(1)) expect(admit(kept.ticket)?.athleteId).toBe('anna');
  });

  it('sweeps on a mint every ticket that has expired, and none that has not', () => {
    const { clock, tickets } = book();
    for (const athlete of ['a', 'b', 'c']) tickets.mint(ROOM, admission(athlete));
    clock.ms += TICKET_LIFETIME_MS / 2;
    const later = ['d', 'e'].map((athlete) => tickets.mint(ROOM, admission(athlete)));
    clock.ms += TICKET_LIFETIME_MS / 2;
    // The first three have expired; the two minted later have not.
    tickets.mint(ROOM, admission('f'));
    expect(tickets.size).toBe(3);
    const admit = tickets.admitterFor(ROOM);
    for (const kept of later) expect(admit(kept.ticket)).toBeDefined();
  });
});

describe('the ticket route’s per-athlete limit (#3815)', () => {
  it('answers rate_limited past the limit, for that athlete only, until the window ends', async () => {
    const w = await withRoom({
      limits: { ...DEFAULT_LIMITS, ticketsPerAthlete: { limit: 2, windowMs: 60_000 } },
    });
    w.clock.ms = Math.floor(w.clock.ms / 60_000) * 60_000;
    const device = await testDevice();
    const first = await w.signIn(device, { displayName: 'Anna' });
    const second = await w.signIn(device);
    // Two sessions of ONE athlete: the sealed limit counts each on its own.
    expect(second.body.athleteId).toBe(first.body.athleteId);
    expect(second.body.sessionToken).not.toBe(first.body.sessionToken);
    const anna = { token: first.body.sessionToken as string };
    const annaAgain = second.body.sessionToken as string;
    const bea = await rider(w, 'Bea');
    const mint = (token: string) =>
      w.call('POST', `/v1/rooms/${ROOM}/ticket`, { token, body: { declaredMassKilograms: 70 } });
    expect((await mint(anna.token)).status).toBe(200);
    expect((await mint(anna.token)).status).toBe(200);
    const over = await mint(anna.token);
    expect(over.status).toBe(429);
    expect((over.body as { error: { code: string } }).error.code).toBe('rate_limited');
    // Her other session is the same athlete, and so the same allowance.
    expect((await mint(annaAgain)).status).toBe(429);
    expect((await mint(bea.token)).status).toBe(200);
    w.clock.ms += 60_000;
    expect((await mint(anna.token)).status).toBe(200);
  });

  it('holds the athlete it counted as one key, and forgets it once the window ends with no further request (#4288)', async () => {
    // Half a minute, so its window ends where every minute-long one does not.
    const window = 30_000;
    const w = await withRoom({
      limits: { ...DEFAULT_LIMITS, ticketsPerAthlete: { limit: 30, windowMs: window } },
    });
    w.clock.ms = Math.floor(w.clock.ms / 60_000) * 60_000 + 60_000;
    const anna = await rider(w, 'Anna');
    const mint = () =>
      w.call('POST', `/v1/rooms/${ROOM}/ticket`, {
        token: anna.token,
        body: { declaredMassKilograms: 70 },
      });
    expect((await mint()).status).toBe(200);
    expect((await mint()).status).toBe(200);
    const minted = w.identity.heldRateLimitKeys();
    // Half a minute on, the athlete's key alone has gone: every other key the
    // sign-in and the mints counted is a minute's or longer.
    w.clock.ms += window;
    w.identity.sweepRateLimits();
    expect(w.identity.heldRateLimitKeys()).toBe(minted - 1);
    // And a mint in the new window counts the athlete again, and only that.
    expect((await mint()).status).toBe(200);
    expect(w.identity.heldRateLimitKeys()).toBe(minted);
  });
});

describe('what another rider sees (#774)', () => {
  it('never carries A’s declared mass to B — in a frame, the finish, or A’s profile', async () => {
    const w = await withRoom();
    const a = await rider(w, 'Anna');
    const b = await rider(w, 'Bea');
    // Masses no frame's integers could spell by accident.
    const MASS_A = 73.4567;
    const { room, hello } = roomFor(
      w,
      roomSettings({
        kind: 'race',
        ridingPosition: 'hoods',
        course: { ...FLAT_COURSE, lengthMetres: 60 },
        countdownMs: 0,
      }),
    );
    const toB: string[] = [];
    const keep = (out: Outbound[]) => {
      for (const o of out)
        if (o.kind === 'send' && o.connection === 2) toB.push(JSON.stringify(o.message));
    };
    keep(await hello(1, await ticketFor(w, a.token, MASS_A)));
    keep(await hello(2, await ticketFor(w, b.token, 81.2345)));
    keep(room.start(0));
    for (let t = 0; t < 60 && room.view().phase !== 'finished'; t += 1) {
      keep(room.receive(1, reportText(t, t * 1000 + 500, 300), t * 1000 + 500));
      keep(room.receive(2, reportText(t, t * 1000 + 500, 200), t * 1000 + 500));
      keep(room.tick((t + 1) * 1000));
    }
    expect(room.view().phase).toBe('finished');
    expect(toB.some((line) => line.includes('"finish"'))).toBe(true);
    expect(toB.some((line) => line.includes('"frame"'))).toBe(true);

    const profile = await w.call('GET', `/v1/athletes/${a.athleteId}`, { token: b.token });
    expect(profile.body).toEqual({ athleteId: a.athleteId, displayName: 'Anna' });
    toB.push(JSON.stringify(profile.body));

    const everything = toB.join('\n');
    expect(everything).not.toContain('73.4567');
    expect(everything).not.toMatch(/mass/i);
  });

  it('answers not_found for an athlete who does not exist', async () => {
    const w = await withRoom();
    const b = await rider(w, 'Bea');
    expect((await w.call('GET', '/v1/athletes/nobody', { token: b.token })).status).toBe(404);
  });
});
