// SPDX-License-Identifier: Apache-2.0

/**
 * Synthetic wire text for a group line in a room — #3433, ADR 0104 D-2.4 to
 * D-2.7. Read by `group-line.test.ts` only.
 *
 * Every refusal fixture is one of the {@link VALID} messages with **one**
 * thing changed, so the reason and the detail a test asserts are those of the
 * one check that fired. None is from a real room or a real rider: the rider
 * numbers are made up, and the values a detail must never repeat are chosen
 * to be recognisable — two of them shaped like a latitude and a longitude, so
 * a detail that echoed one would be a coordinate in a log (ADR 0004 D).
 */

import type { RefusalReason } from '../codec';

/** Two humans, 11 and 12, and three bots, 901 to 903, flagged `FLAG_BOT` (8). */
const RIDERS = [
  [11, 18_422, 1_050, 30, 0],
  [12, 18_398, 1_046, 32, 0],
  [901, 18_440, 1_052, 0, 8],
  [902, 18_412, 1_049, 35, 8],
  [903, 18_388, 1_045, 31, 8],
];

/** A changing line: 901 has pulled off and is drifting back; 12 leads. */
const LINE = {
  phase: 'changing',
  order: [
    [11, 'on-front'],
    [902, 'second-wheel'],
    [12, 'in-line'],
    [903, 'last-wheel'],
    [901, 'drifting-back'],
  ],
  aside: 901,
  speedCentimetresPerSecond: 1_050,
  leader: 12,
};

const ROOM_CONFIG = {
  kind: 'ride',
  ridingPosition: 'hoods',
  reportIntervalMs: 500,
  frameIntervalMs: 1000,
  drafting: 'on',
  groupLine: { rulesVersion: 2, drop: 'no-drop', leader: 'on' },
};

/** The line a room is riding, for a `line-order`: `DecodeExpectations.lineMembers`. */
export const LINE_MEMBERS: readonly number[] = [11, 902, 12, 903, 901];

function frame(line: Record<string, unknown>, riders: unknown[] = RIDERS): string {
  return JSON.stringify({ type: 'frame', tick: 1_260, riders, line });
}

function welcome(config: Record<string, unknown>): string {
  return JSON.stringify({
    type: 'welcome',
    riderId: 12,
    routeRef: { sha256: 'c'.repeat(64) },
    roomConfig: config,
  });
}

function order(frontFirst: unknown[]): string {
  return JSON.stringify({ type: 'line-order', sequence: 4, atMs: 1_727_600_000_000, frontFirst });
}

function pace(step: unknown): string {
  return JSON.stringify({ type: 'line-pace', sequence: 3, atMs: 1_727_600_000_000, step });
}

/** `text`, a message, with one key more. */
function withKey(text: string, key: string, value: unknown): string {
  return JSON.stringify({ [key]: value, ...(JSON.parse(text) as Record<string, unknown>) });
}

/** The unaltered messages each refusal below alters. */
export const VALID = {
  frame: frame(LINE),
  welcome: welcome(ROOM_CONFIG),
  order: order([902, 11, 12, 903, 901]),
  pace: pace('down'),
  press: JSON.stringify({
    type: 'line-press',
    sequence: 2,
    atMs: 1_727_600_000_000,
    press: 'sit-in',
  }),
} as const;

/** Which decoder a fixture goes to: what a client receives, or what a room does. */
export type Side = 'client-receives' | 'room-receives';

export interface RefusalFixture {
  readonly name: string;
  readonly side: Side;
  readonly text: string;
  readonly reason: RefusalReason;
  /** The field the detail must name, and the constraint, in the detail's own words. */
  readonly detail: string;
  /** Text from the message the detail must never carry. */
  readonly hidden: string;
  /** For a `line-order`: the room's line. `undefined` is a room with no line. */
  readonly lineMembers?: readonly number[];
}

const WITHOUT_LEADER = { ...LINE, leader: undefined };

/** One per refusal #3433's acceptance criteria name, then the relations around them. */
export const REFUSALS: readonly RefusalFixture[] = [
  // Criterion 2: the line part.
  {
    name: 'an unknown phase',
    side: 'client-receives',
    text: frame({ ...LINE, phase: 'sprinting' }),
    reason: 'bad-value',
    detail: 'frame.line.phase must be one of forming, steady, changing',
    hidden: 'sprinting',
  },
  {
    name: 'an unknown role',
    side: 'client-receives',
    text: frame({ ...LINE, order: LINE.order.map((m, i) => (i === 2 ? [12, 'domestique'] : m)) }),
    reason: 'bad-value',
    detail: 'frame.line.order[2][1] must be one of on-front',
    hidden: 'domestique',
  },
  {
    name: 'a member twice',
    side: 'client-receives',
    text: frame({ ...LINE, order: [...LINE.order.slice(0, 4), [11, 'drifting-back']] }),
    reason: 'bad-value',
    detail: 'frame.line.order must not repeat a riderId',
    hidden: '11',
  },
  {
    name: 'more than ROTATION_LINE_MOST members',
    side: 'client-receives',
    text: frame(
      {
        ...WITHOUT_LEADER,
        aside: undefined,
        order: Array.from({ length: 9 }, (_, i) => [7_001 + i, 'in-line']),
      },
      Array.from({ length: 9 }, (_, i) => [7_001 + i, 18_000, 1_000, 0, 8]),
    ),
    reason: 'too-long',
    detail: 'frame.line.order holds more than 8',
    hidden: '7001',
  },
  {
    name: 'a non-finite speed',
    side: 'client-receives',
    // `JSON.parse` reads an overflowing literal as Infinity: the one way JSON carries one.
    text: frame(LINE).replace(
      '"speedCentimetresPerSecond":1050',
      '"speedCentimetresPerSecond":1e999',
    ),
    reason: 'bad-value',
    detail: 'frame.line.speedCentimetresPerSecond must be a finite number',
    hidden: '1e999',
  },
  {
    name: 'a speed shaped like a longitude',
    side: 'client-receives',
    text: frame({ ...LINE, speedCentimetresPerSecond: -0.1276 }),
    reason: 'bad-value',
    detail: 'frame.line.speedCentimetresPerSecond must be a whole number',
    hidden: '0.1276',
  },
  {
    name: 'an aside member not in the order',
    side: 'client-receives',
    text: frame({ ...LINE, aside: 12_345 }),
    reason: 'bad-value',
    detail: 'frame.line.aside must be a member of the line’s order',
    hidden: '12345',
  },
  {
    name: 'an aside member shaped like a latitude',
    side: 'client-receives',
    text: frame({ ...LINE, aside: 51.4779 }),
    reason: 'bad-value',
    detail: 'frame.line.aside must be a whole number',
    hidden: '51.4779',
  },
  // Criterion 4: the leader, the drop rule and the leader's inputs.
  {
    name: 'a leader number that is not a member',
    side: 'client-receives',
    text: frame({ ...LINE, leader: 4_343 }),
    reason: 'bad-value',
    detail: 'frame.line.leader must be a member of the line’s order',
    hidden: '4343',
  },
  {
    name: 'an unknown drop rule',
    side: 'client-receives',
    text: welcome({ ...ROOM_CONFIG, groupLine: { ...ROOM_CONFIG.groupLine, drop: 'half-drop' } }),
    reason: 'bad-value',
    detail: 'welcome.roomConfig.groupLine.drop must be one of no-drop, drop, soft-drop',
    hidden: 'half-drop',
  },
  {
    name: 'an order input that names a member twice',
    side: 'room-receives',
    text: order([902, 11, 12, 903, 902]),
    reason: 'bad-value',
    detail: 'line-order.frontFirst must not repeat an item',
    hidden: '902',
    lineMembers: LINE_MEMBERS,
  },
  {
    name: 'an order input that names a member not in the line',
    side: 'room-receives',
    text: order([902, 11, 6_161, 903, 901]),
    reason: 'bad-value',
    detail: 'line-order.frontFirst[2] must be a member of the line',
    hidden: '6161',
    lineMembers: LINE_MEMBERS,
  },
  {
    name: 'a pace input of two steps',
    side: 'room-receives',
    text: pace(2),
    reason: 'bad-value',
    detail: 'line-pace.step must be one of down, up',
    hidden: '2',
  },
  {
    name: 'a pace input that is not a step',
    side: 'room-receives',
    text: pace('up-up'),
    reason: 'bad-value',
    detail: 'line-pace.step must be one of down, up',
    hidden: 'up-up',
  },
  // The relations around them.
  {
    name: 'a leader who is a bot',
    side: 'client-receives',
    text: frame({ ...LINE, leader: 903 }),
    reason: 'bad-value',
    detail: 'frame.line.leader must be a human, never a bot',
    hidden: '903',
  },
  {
    name: 'a member who is not a rider of the frame',
    side: 'client-receives',
    text: frame(LINE, RIDERS.slice(0, 4)),
    reason: 'bad-value',
    // 903, the last of the frame's riders, is left out of it.
    detail: 'frame.line.order[3][0] must be a rider of this frame',
    hidden: '903',
  },
  {
    name: 'a line of one',
    side: 'client-receives',
    text: frame({ ...WITHOUT_LEADER, aside: undefined, order: [[11, 'on-front']] }),
    reason: 'bad-value',
    detail: 'frame.line.order holds fewer than 2',
    hidden: '11',
  },
  {
    name: 'a frame rider flagged finished',
    side: 'client-receives',
    // 5: FLAG_PLAUSIBILITY | FLAG_FINISHED, inside the slot's range and refused as a relation.
    text: frame(
      LINE,
      RIDERS.map((rider, i) => (i === 1 ? [12, 18_398, 1_046, 32, 5] : rider)),
    ),
    reason: 'bad-value',
    detail: 'frame.riders[1][4] must not carry the finished flag',
    hidden: '5',
  },
  {
    name: 'a group line in a race',
    side: 'client-receives',
    text: welcome({ ...ROOM_CONFIG, kind: 'race' }),
    reason: 'bad-value',
    detail: 'welcome.roomConfig.groupLine is only in a room of kind ride',
    hidden: 'no-drop',
  },
  {
    name: 'a seed in the welcome',
    side: 'client-receives',
    text: welcome({ ...ROOM_CONFIG, groupLine: { ...ROOM_CONFIG.groupLine, seed: 3_433_104 } }),
    reason: 'unknown-key',
    detail: 'welcome.roomConfig.groupLine carries "seed", which is not part of this format',
    hidden: '3433104',
  },
  {
    name: 'a cue in the line part',
    side: 'client-receives',
    text: frame({ ...LINE, cue: 'pull-off' }),
    reason: 'unknown-key',
    detail: 'frame.line carries "cue", which is not part of this format',
    hidden: 'pull-off',
  },
  {
    name: 'an order input that leaves a member out',
    side: 'room-receives',
    text: order([902, 11, 12, 903]),
    reason: 'bad-value',
    detail: 'line-order.frontFirst must name every member of the line',
    hidden: '903',
    lineMembers: LINE_MEMBERS,
  },
  {
    name: 'an order input where the room has no line',
    side: 'room-receives',
    text: VALID.order,
    reason: 'bad-value',
    detail: 'line-order arrived where there is no line to order',
    hidden: '902',
  },
  {
    name: 'an order input longer than a line',
    side: 'room-receives',
    text: order(Array.from({ length: 9 }, (_, i) => 7_001 + i)),
    reason: 'too-long',
    detail: 'line-order.frontFirst holds more than 8',
    hidden: '7001',
    lineMembers: LINE_MEMBERS,
  },
  {
    name: 'an unknown press',
    side: 'room-receives',
    text: VALID.press.replace('"sit-in"', '"attack"'),
    reason: 'bad-value',
    detail: 'line-press.press must be one of pull-off, sit-in, sit-out',
    hidden: 'attack',
  },
  {
    name: 'a pace input naming its sender',
    side: 'room-receives',
    text: withKey(pace('up'), 'riderId', 12),
    reason: 'unknown-key',
    detail: 'line-pace carries "riderId", which is not part of this format',
    hidden: '12',
  },
  {
    name: 'a pace input carrying a power target',
    side: 'room-receives',
    text: withKey(pace('up'), 'targetWatts', 300),
    reason: 'unknown-key',
    detail: 'line-pace carries "targetWatts", which is not part of this format',
    hidden: '300',
  },
  {
    name: 'an order input claiming the leadership',
    side: 'room-receives',
    text: withKey(VALID.order, 'leader', 12),
    reason: 'outcome-from-client',
    detail: 'line-order carries "leader", an outcome the room decides',
    hidden: '12',
    lineMembers: LINE_MEMBERS,
  },
];
