// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the rooms tests share (#784, #785): a room's body as a rider's app
 * sends it, and a room made through the real route. Test support, never
 * shipped.
 */

import { testDevice, type IdentityInstance } from '../auth/identity-testing.ts';
import { NO_LEGAL_SETTINGS } from '../legal.ts';

/**
 * A route's GPX, as a rider's app would send it — three points, no name, no
 * times. The instance reads its length and nothing else: it is relayed by
 * content hash.
 */
export const ROOM_GPX =
  '<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="On Your Left" xmlns="http://www.topografix.com/GPX/1/1"><trk><trkseg>' +
  '<trkpt lat="51.500000" lon="-0.120000"><ele>10.0</ele></trkpt>' +
  '<trkpt lat="51.501000" lon="-0.120000"><ele>12.0</ele></trkpt>' +
  '<trkpt lat="51.502000" lon="-0.120000"><ele>11.0</ele></trkpt>' +
  '</trkseg></trk></gpx>';

/** A new room's body, valid in every field. */
export function roomBody(
  overrides: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    kind: 'race',
    ridingPosition: 'hoods',
    loop: false,
    lengthMetres: 222.4,
    grades: [
      [0, 2],
      [110, -1],
    ],
    gpx: ROOM_GPX,
    ...overrides,
  };
}

/** A rider signed in on a new device: their session, their athlete id and a recovery code. */
export async function riderIn(
  world: IdentityInstance,
  device: Parameters<IdentityInstance['signIn']>[0],
): Promise<{ readonly token: string; readonly athleteId: string; readonly recoveryCode: string }> {
  const session = await world.signIn(device);
  return {
    token: session.body.sessionToken as string,
    athleteId: session.body.athleteId as string,
    recoveryCode: (session.body.recoveryCodes as string[])[0] as string,
  };
}

/** `DELETE /v1/account` as `rider`, with the step-up it needs (#898). */
export function erasedAccount(
  world: IdentityInstance,
  rider: { readonly token: string; readonly recoveryCode: string },
): ReturnType<IdentityInstance['call']> {
  return world.call('DELETE', '/v1/account', {
    token: rider.token,
    body: { recoveryCode: rider.recoveryCode },
  });
}

/** A room made through `POST /v1/rooms`, as `token`'s athlete. */
export async function madeRoom(
  world: IdentityInstance,
  token: string,
  overrides: Readonly<Record<string, unknown>> = {},
): Promise<{ readonly roomId: string; readonly code: string; readonly routeSha256: string }> {
  const answer = await world.call('POST', '/v1/rooms', { token, body: roomBody(overrides) });
  if (answer.status !== 200) throw new Error(`no room: ${JSON.stringify(answer)}`);
  return answer.body as { roomId: string; code: string; routeSha256: string };
}

/**
 * #788: the options a world needs for public rooms — on, as the operator
 * turns them on, with #775's thresholds at nothing, so an athlete is eligible
 * once approved and confirmed 18 or over: what these tests measure.
 */
export const PUBLIC_ROOMS_ON = {
  config: { legal: { ...NO_LEGAL_SETTINGS, publicRooms: true } },
  publicRooms: { minimumAccountDays: 0, minimumCompletedRides: 0 },
} as const;

/** An athlete who confirmed they are 18 or over as they signed in (#775): eligible under {@link PUBLIC_ROOMS_ON}. */
export async function adultIn(
  world: IdentityInstance,
): Promise<{ readonly token: string; readonly athleteId: string; readonly recoveryCode: string }> {
  const session = await world.signIn(await testDevice(), { confirmsAdult: true });
  return {
    token: session.body.sessionToken as string,
    athleteId: session.body.athleteId as string,
    recoveryCode: (session.body.recoveryCodes as string[])[0] as string,
  };
}

/** A public room's body (#788): starting `inMinutes` after the world's clock. */
export function publicRoomBody(
  world: IdentityInstance,
  inMinutes = 30,
  overrides: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  return roomBody({
    visibility: 'public',
    startsAt: Math.floor(world.clock.ms / 1000) + inMinutes * 60,
    ...overrides,
  });
}

/** A public room made through `POST /v1/rooms`, as `token`'s athlete (#788). */
export async function madePublicRoom(
  world: IdentityInstance,
  token: string,
  inMinutes = 30,
  overrides: Readonly<Record<string, unknown>> = {},
): Promise<{ readonly roomId: string; readonly routeSha256: string }> {
  const answer = await world.call('POST', '/v1/rooms', {
    token,
    body: publicRoomBody(world, inMinutes, overrides),
  });
  if (answer.status !== 200) throw new Error(`no public room: ${JSON.stringify(answer)}`);
  return answer.body as { roomId: string; routeSha256: string };
}
