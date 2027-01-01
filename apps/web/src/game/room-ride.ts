// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A game ride in a room** — #782, #783: what `GameView` does with a room
 * connection on each frame, as pure functions, and every sentence the rider
 * is told about the room.
 *
 * Kept out of `GameView.tsx` so that the rule is one function a test can call
 * with numbers: which riders are drawn (`net/interest.ts`), where
 * (`net/snapshots.ts`, through the connection, as far from this rider as the
 * room has them: {@link drawnOthers}), whether the rider is corrected
 * (`net/correction.ts`), and what the HUD says — a count and one chosen gap
 * (#783) and, in a race, the room's standings ({@link raceStandings}, #1347,
 * [ADR 0051](../../../../docs/adr/0051-live-race-standings.md), which
 * supersedes ADR 0028 D-7.7 on the owner's ruling of 2026-10-14). A group ride
 * still has no list: nobody leads one (ADR 0028 D-7.2).
 */

import { pacerGap } from '@onyourleft/domain';
import { FLAG_COASTING, FLAG_FINISHED, FLAG_PLAUSIBILITY } from '@onyourleft/protocol';
import type { RoomRaceFact } from '@onyourleft/store';

import type { AnnouncementEvent } from './hud/announce';
import type { RoomConnection } from '../net/room-port';
import type { DrawnRemoteRider } from '../net/snapshots';
import type {
  RoomRace,
  RoomSessionStatus,
  RoomStandings,
  RoomStandingsRow,
} from '../net/room-session';
import { InterestSet } from '../net/interest';
import { roomErrorMetres } from '../net/correction';
import type { RemoteRiderInput } from './scene';
import type { GameSimulation } from './simulation';
import type { ChosenRider, RoomHud } from './hud/fields';
import { gapAgainst } from './hud/fields';
import { ACCOUNT_UNCONFIRMED_TEXT } from '../instance/account-unconfirmed';

/**
 * What the rider is told when the room's connection is lost and coming back —
 * #782's "the HUD says the room is lost in words". ⚠️ Draft wording awaiting
 * the owner's approval, like every new sentence in the room work.
 */
export const ROOM_LOST_TEXT =
  'The room’s connection was lost and is coming back by itself. The other riders are still ' +
  'until it does; your own ride carries on.';

/** The same, spoken by the HUD's one region (`announce.ts` rank 5a′). */
export const ROOM_LOST_SPOKEN = 'Room connection lost: the other riders stop until it is back.';

/** Said once the session stopped trying — past the room's rejoin window. */
export const ROOM_GONE_TEXT =
  'The room could not be reached again, so you are riding on your own. Your ride carries on.';

/** Why a room would not have this ride, in words. */
export const ROOM_REFUSED_TEXT: Readonly<
  Record<Extract<RoomSessionStatus, { kind: 'refused' }>['reason'], string>
> = {
  'room-full': 'The room is full, so you are riding on your own.',
  'room-closed': 'The room has closed, so you are riding on your own.',
  // #3749: the instance holds what its operator set; the session asks nothing more.
  'instance-full': 'This instance is full. Try again in a few minutes.',
  'protocol-mismatch':
    'This app and the room are different versions. Update the app to ride in it.',
  'physics-mismatch': 'This app and the room are different versions. Update the app to ride in it.',
  'ticket-refused': 'The room did not let this device in. Check you are connected to its instance.',
  'not-signed-in':
    'This device is not signed in to the room’s instance, so you are riding on your own.',
  replaced: 'You joined this room on another device, so this one left it.',
  // #782's review: each refusal the instance can give says what it is (N6),
  // and a rider with no declared weight is asked for one rather than raced at
  // a default (N5).
  'not-eligible':
    'Your account on the room’s instance cannot join this room, so you are riding on your own.',
  'no-such-room': 'The room’s instance has no such room, so you are riding on your own.',
  'instance-refused':
    'The room’s instance would not let this device in, so you are riding on your own.',
  'no-declared-mass':
    'Set your weight in Settings to ride in a room: a room rides you at the weight you declare. ' +
    'You are riding on your own.',
  'invalid-room': 'That is not a room this app can join, so you are riding on your own.',
  // #1210: ⚠️ draft wording for the owner (ADR 0047 D-14 Q6).
  'cannot-seal':
    'This device cannot reach the room’s instance encrypted right now, so you are riding on ' +
    'your own. The Instance screen says why.',
  'not-the-rooms-route':
    'The room is not riding the route this device fetched for it, so you are riding on your own.',
  // #3983: the hosted sign-up holds the ticket until the address is confirmed.
  'account-unconfirmed': `You are riding on your own. ${ACCOUNT_UNCONFIRMED_TEXT}`,
};

/** The label the HUD gives the room: never anything but this word. */
export const ROOM_NOTICE_LABEL = 'Room';

/** What the HUD's notice slot says about a room right now, or nothing. */
export function roomNotice(status: RoomSessionStatus | undefined): string | undefined {
  switch (status?.kind) {
    case 'lost':
      return ROOM_LOST_TEXT;
    case 'gone':
      return ROOM_GONE_TEXT;
    case 'refused':
      return ROOM_REFUSED_TEXT[status.reason];
    default:
      return undefined;
  }
}

/**
 * Said while the recording under a ride in a room is PAUSED — #785, #1360's
 * review (N1). A ride in a room always records (the owner's ruling of
 * 2026-10-14), but a paused recording is left paused: only the rider's own
 * *Resume* resumes one (#516), and the game's *Resume* resumes only a pause
 * its own *Pause* made (#2656, `GameView.tsx` §`recordingPausedHereRef`) —
 * any other is the Ride screen's to resume, and going there leaves the room.
 * Not said while the game's *Pause* holds the ride: its *Resume* is in view.
 * The likeliest way here is a recovered ride, which comes back paused.
 * ⚠️ Draft wording awaiting the owner's approval.
 */
export const ROOM_RECORDING_PAUSED_TEXT =
  'Recording paused: this ride is not being recorded, and resuming it on the Ride screen leaves ' +
  'the room.';

/**
 * The room's notice with the recording's state beside it — #1360's review
 * (N1): the room's own word first (lost, gone, refused), and else, while the
 * recording under the ride is paused, {@link ROOM_RECORDING_PAUSED_TEXT}.
 */
export function roomRideNotice(
  status: RoomSessionStatus | undefined,
  recordingPaused: boolean,
): string | undefined {
  if (status === undefined) return undefined;
  return roomNotice(status) ?? (recordingPaused ? ROOM_RECORDING_PAUSED_TEXT : undefined);
}

/**
 * What a seat is called on the HUD where the room publishes no name — #783: a
 * group ride, and a race's rider before the room has named them. ⚠️ A seat and
 * not a person: names come from the room's public projection only (#774), and
 * only a race sends them (#1347, `raceStandings`).
 */
export function seatLabel(riderId: number): string {
  return `Rider ${String(riderId + 1)}`;
}

/**
 * How far ahead or behind another rider still counts as NEARBY on the HUD:
 * **200 m**, about as far up the road as a rider is drawn clearly before the
 * fog takes them. A count, never a list. Chosen.
 */
export const NEARBY_METRES = 200;

/** One frame of a room ride: who to draw, and what the HUD says. */
export interface RoomFrame {
  readonly remoteRiders: readonly RemoteRiderInput[];
  readonly hud: RoomHud;
  /** A race's standings, while the room is sending them (#1347). @see raceStandings */
  readonly standings: RaceStandingsView | undefined;
}

/**
 * The most lines of a race's standings the HUD shows at once — #1347: the
 * rider's own line and up to three either side of it, so the list is the
 * same height in a race of eight as in a race of a hundred, and it is the
 * part of the field the rider is racing. Chosen. Each line keeps its place
 * number, so a rider who is 31st reads that from the line itself.
 */
export const STANDINGS_LINES = 7;

/** One line of a race's standings, in words. ⚠️ Draft wording awaiting the owner's approval. */
export interface StandingsLine {
  /** The room's rider id: a stable key, never shown. */
  readonly riderId: number;
  /** 1 for the furthest up the road (or the first over the line). */
  readonly place: number;
  /** "You", the rider's public name, or "A rider" before the room names them. */
  readonly who: string;
  /** The room's time gap to this rider — "+12 s" behind, "−8 s" ahead — or `''` on the own line. */
  readonly gap: string;
  /** Live W/kg, "Finished" or "Coasting" — never watts (ruling Q17). */
  readonly figure: string;
  /** The room's plausibility rule has flagged them (ADR 0028 D-2 rule 3): "Flagged". */
  readonly flagged: boolean;
  readonly you: boolean;
}

/** A race's standings on the HUD. */
export interface RaceStandingsView {
  /** At most {@link STANDINGS_LINES} around the rider's own; a solo lap race's whole field of eight (#2328). */
  readonly lines: readonly StandingsLine[];
  /** The rider's own place, and how many are in the race — "4th of 12". */
  readonly place: number | undefined;
  readonly of: number;
  /** A line under the summary: whether a solo race's AI bots are racing (#2710). */
  readonly note?: string | undefined;
  /**
   * The leader's line, where {@link lines} does not start at the front — #2286.
   * A laptop's window draws the standings compact (`theme.css` §"A ROOM
   * RACE'S STANDINGS IN A LAPTOP'S WINDOW"): the rider's place, the riders
   * just ahead and behind, and the leader, as #1967 keeps the leader in a
   * solo lap race's list. A tablet's list and a screen reader's are
   * {@link lines}, unchanged.
   */
  readonly leader?: StandingsLine | undefined;
}

/** What the list says, ⚠️ draft wording for the owner. */
export const STANDINGS_TEXT = {
  you: 'You',
  unnamed: 'A rider',
  finished: 'Finished',
  coasting: 'Coasting',
  flagged: 'Flagged',
  /** The sentence above the lines, which a screen reader meets first. */
  summary: (place: number | undefined, of: number): string =>
    place === undefined
      ? `${String(of)} rider${of === 1 ? '' : 's'} racing.`
      : `You are ${String(place)} of ${String(of)}.`,
} as const;

/**
 * A gap's size in whole seconds, as {@link gapText} writes it — shared with
 * `hud/lap-race-hud.ts` §`behindCue`, whose window must round the way the
 * list does (#2455 AC2).
 */
export function wholeSeconds(seconds: number): number {
  return Math.round(Math.abs(seconds));
}

/** A gap as the list says it: "+12 s", "−1:05", "0 s". */
export function gapText(seconds: number): string {
  const whole = wholeSeconds(seconds);
  if (whole === 0) return '0 s';
  const sign = seconds > 0 ? '+' : '\u2212';
  if (whole < 60) return `${sign}${String(whole)} s`;
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = String(whole % 60).padStart(2, '0');
  return hours > 0
    ? `${sign}${String(hours)}:${String(minutes).padStart(2, '0')}:${rest}`
    : `${sign}${String(minutes)}:${rest}`;
}

function standingsLine(row: RoomStandingsRow, place: number): StandingsLine {
  const finished = (row.flags & FLAG_FINISHED) !== 0;
  const coasting = (row.flags & FLAG_COASTING) !== 0;
  return {
    riderId: row.riderId,
    place,
    who: row.you ? STANDINGS_TEXT.you : (row.displayName ?? STANDINGS_TEXT.unnamed),
    gap: row.you ? '' : gapText(row.gapSeconds),
    figure: finished
      ? STANDINGS_TEXT.finished
      : coasting
        ? STANDINGS_TEXT.coasting
        : `${row.wattsPerKilogram.toFixed(1)} W/kg`,
    flagged: (row.flags & FLAG_PLAUSIBILITY) !== 0,
    you: row.you,
  };
}

/**
 * A race's standings for the HUD — #1347, ADR 0051: the ROOM's rows in the
 * room's order, put into words, and windowed around the rider's own line.
 * Nothing is computed here but the window: the order, the gaps and the W/kg
 * are the room's (`net/room-session.ts` §`RoomStandings`).
 *
 * `undefined` — no list on the HUD — in a group ride, before the room's first
 * standings, and while the room's connection is lost: a gap that has stopped
 * moving is a gap that is wrong, so the list goes with the room and the
 * notice says why (`ROOM_LOST_TEXT`).
 */
export function raceStandings(room: RoomConnection): RaceStandingsView | undefined {
  const status = room.status().kind;
  if (status !== 'joined') return undefined;
  const standings = room.standings();
  if (standings === undefined || standings.rows.length === 0) return undefined;
  return windowedStandings(standings.rows.map((row, index) => standingsLine(row, index + 1)));
}

/**
 * Every line of a race's standings, leader first, windowed to
 * {@link STANDINGS_LINES} around the rider's own — the room's (#1347) and,
 * since #1904, a solo lap race's, so the two panels read the same (ADR 0051).
 *
 * With `keepLeader` (a solo lap race's, #1967, the owner's ruling of
 * 2026-10-31: "Always show the leader"), a window that would not start at the
 * front gives its first line to the leader instead, and the rest stay around
 * the rider's own: with seven lines, three ahead and two behind, or as many
 * as there are. A solo race passes `lines` for its whole field (#2328), so
 * only a field longer than that is windowed. The list is never longer than
 * `lines` ({@link STANDINGS_LINES} unless given),
 * and a room's race is windowed as ADR 0051 D-7 has it.
 */
export function windowedStandings(
  all: readonly StandingsLine[],
  options: { readonly keepLeader?: boolean; readonly lines?: number } = {},
): RaceStandingsView {
  const most = options.lines ?? STANDINGS_LINES;
  const own = all.findIndex((line) => line.you);
  const centre = own === -1 ? 0 : own;
  const half = Math.floor(most / 2);
  const first = Math.max(0, Math.min(centre - half, all.length - most));
  const place = own === -1 ? undefined : own + 1;
  if (options.keepLeader === true && first > 0) {
    const rest = most - 1;
    // `first > 0` puts both terms past the leader, so it is never shown twice.
    const from = Math.min(centre - half, all.length - rest);
    return { lines: [...all.slice(0, 1), ...all.slice(from, from + rest)], place, of: all.length };
  }
  const lines = all.slice(first, first + most);
  // #2286: the leader beside a window that does not start at the front.
  const leader = first > 0 ? all[0] : undefined;
  return { lines, place, of: all.length, ...(leader === undefined ? {} : { leader }) };
}

/** A room ride's memory between frames. */
export interface RoomRideState {
  readonly interest: InterestSet;
  /** The local instant of the last own-rider entry corrected from, so a frame is acted on once. */
  correctedFrom: number | undefined;
  /** The rider followed on the HUD, by room rider id. */
  following: number | undefined;
  /** What {@link drawnOthers} drew last (#4957). `undefined` before the first frame. */
  drawn: DrawnField | undefined;
}

/** Where everybody was drawn on one frame — #4957, {@link drawnOthers}' memory. */
interface DrawnField {
  readonly atMs: number;
  /** Where this rider was drawn, on their own odometer. */
  readonly ownMetres: number;
  /** How far further on than the room this device had them. @see offsetFrom */
  readonly offsetMetres: number;
  /** Every other rider, by room rider id. */
  readonly riders: ReadonlyMap<number, number>;
}

export function roomRideState(k?: number): RoomRideState {
  return {
    interest: new InterestSet(k),
    correctedFrom: undefined,
    following: undefined,
    drawn: undefined,
  };
}

/**
 * How long what a new frame corrects takes to ease away, in milliseconds:
 * **500**, the time constant of an exponential, so a frame's correction is
 * seven eighths gone when the next one comes at the default 1 Hz. Chosen.
 */
export const EASE_MS = 500;

/**
 * The most a rider is eased, in metres: **30**. It tells a late frame from a
 * jump. A rider at 15 m/s is out by 22.5 m after a second and a half with no
 * frame past `CARRY_LIMIT_FRAMES`, which is when the room is called lost
 * (`net/room-session.ts` §`FRAME_SILENCE_INTERVALS`), so a correction no larger
 * than this can be one rider's own riding and is eased. A larger one is the room
 * putting them elsewhere, and they are drawn there at once.
 *
 * ⚠️ It is not a limit on how fast an eased rider is drawn. A correction starts
 * at its size over {@link EASE_MS}, on top of their riding: 13 m after a quiet
 * room is about 26 m/s more at first, and up to 60 m/s more is let through. Chosen.
 */
export const EASED_METRES = 30;

/** How far on from the room this rider is at `atMs`, or `last` while the room is not riding them. */
function offsetFrom(room: RoomConnection, ownMetres: number, atMs: number, last: number): number {
  const roomOwn = room.ownAt(atMs);
  return roomOwn === undefined ? last : ownMetres - roomOwn;
}

/**
 * Every other rider, where to draw them now — #4957: **as far from this rider
 * as the room has them**, both of them at one instant.
 *
 * ## Why the gap, and not the room's distance
 *
 * This rider is drawn at their own odometer, which the room's word is let
 * differ from by up to `CORRECTION_THRESHOLD_METRES`, 8 m, and does: in the
 * room #4957 was looked at in, each of the two devices was about 4 m behind the
 * room at 32 km/h, for as long as it was watched. Drawn at the room's distance,
 * a wheel 2 m ahead is then 6 m ahead, and a rider 2 m behind is drawn in
 * FRONT. The draft is worked out from the gap the room has, so the gap the room
 * has is what is drawn. Nothing here moves this rider, or is read by anything
 * that does: `correctToward` is still the only way the room moves them.
 *
 * ## Smoothly
 *
 * Between two frames everybody moves at the speed the newest gave them. A new
 * frame changes where they should be at once, and what it changes is eased
 * away over {@link EASE_MS}: the difference is measured by asking the NEW frame
 * where it would have had them on the frame drawn before this one, so only what
 * the room corrected is eased and never the riding in between. **Nobody is
 * drawn moving backwards**: a rider the room places behind where they are drawn
 * waits there for it to catch up.
 *
 * ⚠️ **For a rider who has stopped it never does**, and they are left standing
 * where they were carried to, on purpose: the only way back is to roll them
 * backwards (ADR 0119 D-3). From 39 km/h that leaves them 3.6 m on from the
 * room's place for them after braking at 5 m/s², and 1.0 m after coasting to a
 * stop at 0.4 m/s² (`room-drawn-gap.test.ts`). A room coasts its riders and has
 * no brakes, so what is left is about the second or less. It goes when they
 * ride on.
 *
 * When the room is not riding this rider (it has gone quiet, or they are across
 * a race's line) there is no newer gap to draw, and the others go on from the
 * last offset rather than being towed along by a rider who rides on.
 */
function drawnOthers(
  room: RoomConnection,
  memory: RoomRideState,
  ownMetres: number,
  nowMs: number,
): readonly DrawnRemoteRider[] {
  const before = memory.drawn;
  const last = before?.offsetMetres ?? 0;
  const offsetMetres = offsetFrom(room, ownMetres, nowMs, last);
  // Where the newest word would have had each of them on the frame drawn before.
  const wouldHaveBeen = new Map<number, number>();
  let kept = 0;
  if (before !== undefined) {
    const offsetThen = offsetFrom(room, before.ownMetres, before.atMs, last);
    for (const rider of room.others(before.atMs)) {
      wouldHaveBeen.set(rider.riderId, rider.distanceMetres + offsetThen);
    }
    kept = Math.exp(-Math.max(0, nowMs - before.atMs) / EASE_MS);
  }
  const riders = new Map<number, number>();
  const drawn = room.others(nowMs).map((rider) => {
    const has = rider.distanceMetres + offsetMetres;
    const was = before?.riders.get(rider.riderId);
    const then = wouldHaveBeen.get(rider.riderId);
    const distanceMetres =
      was === undefined || then === undefined || Math.abs(was - then) > EASED_METRES
        ? has
        : Math.max(was, has + (was - then) * kept);
    riders.set(rider.riderId, distanceMetres);
    return { ...rider, distanceMetres };
  });
  memory.drawn = { atMs: nowMs, ownMetres, offsetMetres, riders };
  return drawn;
}

/**
 * One frame: correct the rider toward the room when a new frame says to, pick
 * the riders to draw, and build the HUD's count and one gap.
 */
export function roomFrame(
  room: RoomConnection,
  memory: RoomRideState,
  simulation: GameSimulation,
  nowMs: number,
): RoomFrame {
  const own = room.own();
  const local = simulation.state.ride.distance as number;
  // #787, ADR 0038 D-4: ride at the draft the room will give this rider on
  // its next tick, predicted from its newest frame; the room corrects the rest.
  simulation.draftWith(room.draftFactor());
  if (own !== undefined && own.atLocalMs !== memory.correctedFrom) {
    // The frame before, or — on the first — when the ride began: how long the
    // two could have been coming apart for (#922).
    const since = memory.correctedFrom ?? nowMs - (simulation.state.ridden as number) * 1000;
    memory.correctedFrom = own.atLocalMs;
    const error = roomErrorMetres(
      {
        distanceMetres: own.rider.distanceMetres,
        speedMetresPerSecond: own.rider.speedMetresPerSecond,
        atLocalMs: own.atLocalMs,
      },
      {
        distanceMetres: local,
        speedMetresPerSecond: simulation.state.ride.speed,
        sinceLocalMs: since,
      },
      nowMs,
    );
    if (error !== undefined) simulation.correctToward(error);
  }
  // #4957: where the scene draws this rider on this frame, between two steps
  // of the simulation, so that a gap to them does not step with it.
  const ownDrawn = simulation.drawnAt(nowMs).riderDistance;
  const others = drawnOthers(room, memory, ownDrawn, nowMs);
  const drawn = new Set(
    memory.interest.update(
      others.map((rider) => ({ riderId: rider.riderId, distanceMetres: rider.distanceMetres })),
      ownDrawn,
      nowMs,
    ),
  );
  if (memory.following !== undefined && !drawn.has(memory.following)) memory.following = undefined;
  // #1347: in a race, each rider by the name the room sent — its public
  // projection (#774) and nothing else; a group ride's room names nobody.
  const names = new Map<number, string>();
  for (const row of room.standings()?.rows ?? []) {
    if (row.displayName !== undefined) names.set(row.riderId, row.displayName);
  }
  const remoteRiders = others
    .filter((rider) => drawn.has(rider.riderId))
    .map((rider) => {
      // #783: the name on the road is the name the HUD gives them — the
      // room's, or the seat label of the one rider followed — or none.
      const label =
        names.get(rider.riderId) ??
        (rider.riderId === memory.following ? seatLabel(rider.riderId) : undefined);
      return {
        riderId: rider.riderId,
        distanceMetres: rider.distanceMetres,
        speedMetresPerSecond: rider.speedMetresPerSecond,
        ...(label === undefined ? {} : { label }),
        ...(rider.riderId === memory.following ? { followed: true } : {}),
      };
    });
  const followed = remoteRiders.find((rider) => rider.riderId === memory.following);
  const chosen: ChosenRider | undefined =
    followed === undefined
      ? undefined
      : {
          label: followed.label ?? seatLabel(followed.riderId),
          // The drawn gap, from the odometer the state holds.
          gap: pacerGap(gapAgainst(simulation.state, local + (followed.distanceMetres - ownDrawn))),
        };
  return {
    remoteRiders,
    hud: {
      nearby: remoteRiders.filter(
        (rider) => Math.abs(rider.distanceMetres - ownDrawn) <= NEARBY_METRES,
      ).length,
      ...(chosen === undefined ? {} : { chosen }),
      draft: draftReading(room),
    },
    standings: raceStandings(room),
  };
}

/**
 * The HUD's draft — #787, ADR 0038 D-5: the share of this rider's aerodynamic
 * drag the ROOM's draft removed on its last tick, from the room's own frame
 * (`FrameRider.draftPercent`) — never this client's prediction, and never
 * watts. `'off'` in a room made with drafting off; `undefined` before the
 * room has sent this rider a frame.
 */
export function draftReading(room: RoomConnection): RoomHud['draft'] {
  const status = room.status();
  if (status.kind === 'joined' && status.config.drafting === 'off') return 'off';
  return room.own()?.rider.draftPercent;
}

/**
 * A rider is "in the draft" from this share of drag on — #787's spoken cue.
 * ⚠️ **Unsourced — the author's choice**, like ADR 0038's reach: about 21 m
 * behind one rider in the model, well past where a rider would say they were on
 * a wheel, and above the leading rider's own 1–2 %, so the front of a line is
 * never told it is drafting.
 */
export const DRAFT_IN_PERCENT = 10;

/**
 * …and "out of the draft" below this. Lower than {@link DRAFT_IN_PERCENT} on
 * purpose: a rider holding a gap right at one threshold would otherwise be told
 * "in" and "out" on alternate frames. Unsourced, the author's choice.
 */
export const DRAFT_OUT_PERCENT = 5;

/** What the rider hears — ⚠️ draft wording for the owner. */
export const DRAFT_SPOKEN = {
  into: (percent: number): string =>
    `In the draft: ${String(Math.round(percent))} percent less drag.`,
  outOf: 'Out of the draft.',
} as const;

/**
 * Whether the rider has just gone into or out of the room's draft — #787,
 * #327's spoken cue (`announce.ts` rank 5f). Pure: the caller keeps `inDraft`
 * between frames, as `riderEvents` has its caller keep the riders seen.
 *
 * From the HUD's own figure ({@link draftReading}: the ROOM's frame, never this
 * client's prediction), so what is said is what the field shows. A room with
 * drafting off, and the time before the room's first frame, are never "in":
 * a rider who was is put out without a sentence, because nothing about their
 * riding changed.
 */
export function draftEvent(
  inDraft: boolean,
  draft: RoomHud['draft'],
): { readonly inDraft: boolean; readonly event?: AnnouncementEvent } {
  if (typeof draft !== 'number' || !Number.isFinite(draft)) return { inDraft: false };
  if (!inDraft && draft >= DRAFT_IN_PERCENT) {
    return { inDraft: true, event: { kind: 'room-draft', text: DRAFT_SPOKEN.into(draft) } };
  }
  if (inDraft && draft < DRAFT_OUT_PERCENT) {
    return { inDraft: false, event: { kind: 'room-draft', text: DRAFT_SPOKEN.outOf } };
  }
  return { inDraft };
}

/**
 * The next rider to follow, by the room's own rider id — never by who is
 * ahead, so pressing *Follow* walks the seats and says nothing about a
 * standing. Wraps; `undefined` with nobody near.
 */
export function nextToFollow(
  current: number | undefined,
  near: readonly RemoteRiderInput[],
): number | undefined {
  const ids = near.map((rider) => rider.riderId).sort((a, b) => a - b);
  if (ids.length === 0) return undefined;
  if (current === undefined) return ids[0];
  return ids.find((id) => id > current) ?? ids[0];
}

/**
 * Whether a race's rider is held on the start line — #785: from joining until
 * the room's first frame, whatever they pedal. `GameView` holds the simulation
 * (`simulation.ts` §`holdAt`) for exactly as long as this says so. A group ride
 * is held only where it is an upcoming one, which starts by the room's clock
 * (#5130); any other starts on its first rider (`apps/instance` §`room.ts`).
 */
export function heldOnTheLine(race: RoomRace | undefined): boolean {
  return race?.kind === 'waiting' || race?.kind === 'counting';
}

/** The label the HUD gives a race's notice. */
export const RACE_NOTICE_LABEL = 'Race';

/** And the label it gives an upcoming group ride's, on its line (#5130). ⚠️ Draft wording for the owner. */
export const RIDE_NOTICE_LABEL = 'Group ride';

/** Which of the two a notice carries. */
export function raceNoticeLabel(race: RoomRace | undefined): string {
  return heldRide(race) ? RIDE_NOTICE_LABEL : RACE_NOTICE_LABEL;
}

/** Whether `race` is an upcoming group ride held on its line (#5130), and no race. */
function heldRide(race: RoomRace | undefined): boolean {
  return (race?.kind === 'waiting' || race?.kind === 'counting') && race.ride === true;
}

/**
 * What the HUD says about a race while there is anything to say — ⚠️ draft
 * wording awaiting the owner's approval, like every sentence in the room work.
 * Nothing here ranks anybody: the standings are {@link raceStandings}'.
 *
 * Since #2546 a solo lap race's countdown says it in these same words, from
 * this one object ({@link countdownRace}), so the two cannot drift apart.
 */
export const RACE_TEXT = {
  /**
   * For the rider who made the room: only they may start it (the owner's
   * ruling of 2026-09-30, `apps/instance` §`room-host.ts` `start`).
   */
  waiting:
    'You are on the start line. You made this room: start the race when your riders are here.',
  /** For a rider who joined by the code, who is offered no *Start the race*. */
  waitingForItsMaker:
    'You are on the start line. The race starts when the rider who made the room starts it.',
  counting: (seconds: number): string =>
    `The race starts in ${String(seconds)} second${seconds === 1 ? '' : 's'}.`,
  /** An upcoming group ride (#5130), before the room has said how long is left. */
  rideWaiting: 'You are on the start line.',
  /** And once it has: in minutes while there are two or more. */
  rideCounting: (seconds: number): string =>
    seconds >= 120
      ? `The ride starts in ${String(Math.ceil(seconds / 60))} minutes.`
      : `The ride starts in ${String(seconds)} second${seconds === 1 ? '' : 's'}.`,
  finished: 'The race is over. End the ride to see its result.',
  go: 'Go.',
  /**
   * A solo race paused on its line (#2546): its countdown waits for the
   * rider, as a room's does not. ⚠️ Draft wording for the owner.
   */
  pausedCounting: (seconds: number): string =>
    `Paused. The race starts ${String(seconds)} second${seconds === 1 ? '' : 's'} after you resume.`,
} as const;

/**
 * How long "Go." stays on the HUD's *Race* notice after the race starts —
 * #2546: long enough to be read at a glance, and then out of the way. Chosen.
 */
export const RACE_GO_SHOWN_MS = 2_000;

/**
 * A solo lap race's start as the HUD and the region read a room's — #2546:
 * counting down with `countdownLeftMs` to go, and running once it is nought.
 * So {@link raceNotice}, {@link raceEvent} and {@link heldOnTheLine} say and do
 * for the solo race exactly what they say and do for a room's.
 */
export function countdownRace(countdownLeftMs: number, localMs: number): RoomRace {
  return countdownLeftMs > 0
    ? { kind: 'counting', endsAtLocalMs: localMs + countdownLeftMs }
    : { kind: 'running' };
}

/** The whole seconds left of a countdown at `localMs`, never below nought. */
export function countdownSeconds(endsAtLocalMs: number, localMs: number): number {
  return Math.max(0, Math.ceil((endsAtLocalMs - localMs) / 1000));
}

/** A countdown's words: a race's, or an upcoming group ride's (#5130). */
function countingWords(race: Extract<RoomRace, { kind: 'counting' }>, localMs: number): string {
  const left = countdownSeconds(race.endsAtLocalMs, localMs);
  return race.ride === true ? RACE_TEXT.rideCounting(left) : RACE_TEXT.counting(left);
}

/**
 * The race's notice now, or nothing while it runs. `madeIt` is whether this
 * rider made the room, and so is the one who starts it. `wentAtLocalMs` is
 * when this device saw the race start, and "Go." stands for
 * {@link RACE_GO_SHOWN_MS} from it (#2546).
 */
export function raceNotice(
  race: RoomRace | undefined,
  localMs: number,
  madeIt: boolean,
  wentAtLocalMs?: number,
): string | undefined {
  switch (race?.kind) {
    case 'waiting':
      if (race.ride === true) return RACE_TEXT.rideWaiting;
      return madeIt ? RACE_TEXT.waiting : RACE_TEXT.waitingForItsMaker;
    case 'counting':
      return countingWords(race, localMs);
    case 'running':
      return wentAtLocalMs !== undefined && localMs - wentAtLocalMs < RACE_GO_SHOWN_MS
        ? RACE_TEXT.go
        : undefined;
    case 'finished':
      return RACE_TEXT.finished;
    default:
      return undefined;
  }
}

/**
 * What the HUD's one region says when a race changes — #785, `announce.ts`
 * rank 5a″: the countdown as it begins, "Go" at the first frame, and its end.
 * `said` is the kind last announced; nothing is said twice for one kind.
 *
 * #2546: the countdown and "Go" are `race-start`, which follows the rider's
 * announcements setting (the owner's ruling of 2026-11-12: off is silence,
 * and the notice still counts down); the end is still `room-race`.
 */
export function raceEvent(
  said: RoomRace['kind'] | undefined,
  race: RoomRace | undefined,
  localMs: number,
): { readonly said: RoomRace['kind'] | undefined; readonly event?: AnnouncementEvent } {
  const kind = race?.kind;
  if (kind === said || race === undefined) return { said: kind };
  switch (race.kind) {
    case 'counting':
      return {
        said: kind,
        event: {
          kind: 'race-start',
          text: countingWords(race, localMs),
        },
      };
    case 'running':
      return { said: kind, event: { kind: 'race-start', text: RACE_TEXT.go } };
    case 'finished':
      return { said: kind, event: { kind: 'room-race', text: RACE_TEXT.finished } };
    default:
      return { said: kind };
  }
}

/**
 * Whether the ROOM has this rider across the line — #1360's re-review (R1):
 * the room's own last word on their distance (`own().rider.distanceMetres`,
 * floored to decimetres by the room, so it never overstates), against the
 * line. ADR 0028 D-2: the room's position wins, so the device's odometer —
 * corrected toward the room's but able to lead it by a little — is never
 * asked. `false` with no word from the room on this rider.
 */
export function acrossTheRoomsLine(
  room: Pick<RoomConnection, 'own'> | undefined,
  lineMetres: number | undefined,
): boolean {
  const own = room?.own();
  if (own === undefined || lineMetres === undefined) return false;
  return own.rider.distanceMetres >= lineMetres;
}

/** This rider's place among the riders across the line, and how many were — #1364. */
export interface PlaceAcross {
  readonly place: number;
  readonly across: number;
}

/**
 * Where the ROOM's newest standings have this rider among the riders already
 * across the line — #1364, from #1347's standings: the rows the room flags
 * {@link FLAG_FINISHED}, which it puts first, by their finish (ADR 0051).
 * The room's word and its order; nothing is worked out here but the count.
 * `undefined` with no standings, or where they do not have this rider across.
 */
export function placeAcrossOf(standings: RoomStandings | undefined): PlaceAcross | undefined {
  if (standings === undefined) return undefined;
  const across = standings.rows.filter((row) => (row.flags & FLAG_FINISHED) !== 0);
  const own = across.findIndex((row) => row.you);
  return own === -1 ? undefined : { place: own + 1, across: across.length };
}

/**
 * What the race this ride was in comes to on this device — #785, the owner's
 * ruling of 2026-10-14: the result is stored with the ride. The ROOM's word
 * where it has said it: its finish order and this rider's place in it. For a
 * race the rider left while it ran, that it was ridden and no order was heard
 * — and, when `crossedTheLine`, that the rider was across the line on this
 * room first (#1360's review, N2, and its re-review R1: the room's `finish` waits for every
 * rider, and a winner who ends their ride straight after the line did not
 * leave the race). No place then: nothing tells this device one before the
 * room's `finish`. `undefined` for a group ride, and for a race that never
 * left its start line: nothing was raced.
 */
export function raceFactOf(
  roomId: string | undefined,
  race: RoomRace | undefined,
  crossedTheLine: boolean,
  placeAcross?: PlaceAcross,
): RoomRaceFact | undefined {
  if (roomId === undefined || race === undefined) return undefined;
  switch (race.kind) {
    case 'finished':
      // The room's order is the word on who finished, whatever this device saw.
      return { roomId, place: race.place, finishers: race.order.length };
    case 'running':
      if (!crossedTheLine) return { roomId, place: null, finishers: null };
      // #1364: and where the room's standings had them among those across.
      return {
        roomId,
        place: null,
        finishers: null,
        crossedTheLine: true,
        ...(placeAcross === undefined
          ? {}
          : { placeAcross: placeAcross.place, across: placeAcross.across }),
      };
    default:
      return undefined;
  }
}

/** A rider joining or leaving, as the HUD's region says it (#784). */
export const RIDER_TEXT = {
  joined: (count: number): string =>
    count === 1 ? 'A rider joined the room.' : `${String(count)} riders joined the room.`,
  left: (count: number): string =>
    count === 1 ? 'A rider left the room.' : `${String(count)} riders left the room.`,
} as const;

/**
 * Riders who came into the room's frames and went out of them since the last
 * look — #784, `announce.ts` rank 5a‴, said only with announcements on. The
 * first look is the room as it was found, and nobody "joined" it. Nobody is
 * named: a frame carries a seat and never a person.
 */
export function riderEvents(
  seen: ReadonlySet<number> | undefined,
  now: readonly number[],
): { readonly seen: ReadonlySet<number>; readonly events: readonly AnnouncementEvent[] } {
  const current = new Set(now);
  if (seen === undefined) return { seen: current, events: [] };
  const joined = [...current].filter((id) => !seen.has(id)).length;
  const left = [...seen].filter((id) => !current.has(id)).length;
  const events: AnnouncementEvent[] = [];
  if (joined > 0) events.push({ kind: 'room-rider', text: RIDER_TEXT.joined(joined) });
  if (left > 0) events.push({ kind: 'room-rider', text: RIDER_TEXT.left(left) });
  return { seen: current, events };
}
