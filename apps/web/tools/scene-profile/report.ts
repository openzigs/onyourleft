// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What `scene:profile` (`main.ts`) is asked and what it prints — #4749. No
 * clock is read and no frame is built here, so `report.test.ts` holds it.
 */

/** A ride through the made-up town, as `scene:profile` is asked for one. */
export interface ProfileAsked {
  /** Which way the town's road runs, degrees east of north; a ride each. */
  readonly headings: readonly number[];
  /** How long the road is, metres. */
  readonly length: number;
  /** Where the ride starts along the road, metres. */
  readonly from: number;
  /** Where it ends: the road's end, where it is the road's length. */
  readonly to: number;
  /** How far apart the ride's frames are, metres. */
  readonly step: number;
  /** How many rides are timed, after one that is not. */
  readonly rides: number;
  /** How many functions the profile lists. */
  readonly top: number;
  /** A directory the CPU profiles are written to, one a heading; none if undefined. */
  readonly out: string | undefined;
}

/**
 * The ride #4709's profile rode: the middle of the town, 1 501 frames 0.36 m
 * apart, with the road running north. `--heading` and `--to` are what #4749
 * added, because this ride alone hid a cost on any other road and at its end.
 */
export const DEFAULT_ASKED: ProfileAsked = {
  headings: [0],
  length: 3_000,
  from: 950,
  to: 1_490,
  step: 0.36,
  rides: 3,
  top: 12,
  out: undefined,
};

export const USAGE =
  'usage: run.mjs [--heading <degrees>[,<degrees>]] [--length <metres>] [--from <metres>] ' +
  '[--to <metres>|end] [--step <metres>] [--rides <count>] [--top <count>] [--out <directory>]\n';

/** `text` as a number that is one, or `undefined`. */
function numberOf(text: string | undefined): number | undefined {
  if (text === undefined || text.trim() === '') return undefined;
  const value = Number(text);
  return Number.isFinite(value) ? value : undefined;
}

/** What `args` ask for, or `undefined` for a command that cannot be read. */
export function askedOf(args: readonly string[]): ProfileAsked | undefined {
  let asked = DEFAULT_ASKED;
  let toEnd = false;
  for (let at = 0; at < args.length; at += 2) {
    const name = args[at];
    const text = args[at + 1];
    if (text === undefined) return undefined;
    if (name === '--out') {
      asked = { ...asked, out: text };
      continue;
    }
    if (name === '--heading') {
      const headings = text.split(',').map(numberOf);
      if (headings.some((each) => each === undefined || each <= -360 || each >= 360)) {
        return undefined;
      }
      asked = { ...asked, headings: headings as number[] };
      continue;
    }
    if (name === '--to' && text === 'end') {
      toEnd = true;
      continue;
    }
    const value = numberOf(text);
    if (value === undefined) return undefined;
    if (name === '--length') asked = { ...asked, length: value };
    else if (name === '--from') asked = { ...asked, from: value };
    else if (name === '--to') {
      asked = { ...asked, to: value };
      toEnd = false;
    } else if (name === '--step') asked = { ...asked, step: value };
    else if (name === '--rides') asked = { ...asked, rides: value };
    else if (name === '--top') asked = { ...asked, top: value };
    else return undefined;
  }
  if (toEnd) asked = { ...asked, to: asked.length };
  const whole = (count: number): boolean => Number.isInteger(count) && count >= 1;
  const sound =
    asked.length > 0 &&
    asked.from >= 0 &&
    asked.to > asked.from &&
    asked.to <= asked.length &&
    asked.step > 0 &&
    whole(asked.rides) &&
    whole(asked.top);
  return sound ? asked : undefined;
}

/** Where along the road each frame of the ride is built, metres: `from`, then every `step`, up to `to`. */
export function frameDistances(asked: Pick<ProfileAsked, 'from' | 'to' | 'step'>): number[] {
  const distances: number[] = [];
  for (let frame = 0; asked.from + frame * asked.step <= asked.to + 1e-9; frame += 1) {
    distances.push(asked.from + frame * asked.step);
  }
  return distances;
}

/** A V8 CPU profile, as much of one as is read here (`Profiler.Profile`). */
export interface CpuProfile {
  readonly nodes: readonly {
    readonly id: number;
    readonly callFrame: { readonly functionName: string; readonly url: string };
  }[];
  readonly samples?: readonly number[];
  readonly timeDeltas?: readonly number[];
}

/** A function's own time in a profile, without what it calls. */
export interface SelfTime {
  readonly name: string;
  readonly file: string;
  readonly microseconds: number;
}

/**
 * Each function's own time in `profile`, the most first, and the time of the
 * whole. A function is its name and its file, so two of one name in two files
 * are two; where two are level the order is by name, so a report of the same
 * profile is the same text.
 */
export function selfTimes(profile: CpuProfile): {
  readonly total: number;
  readonly times: readonly SelfTime[];
} {
  const frames = new Map(profile.nodes.map((node) => [node.id, node.callFrame]));
  const byFunction = new Map<string, SelfTime>();
  const samples = profile.samples ?? [];
  const deltas = profile.timeDeltas ?? [];
  let total = 0;
  for (let at = 0; at < samples.length; at += 1) {
    const frame = frames.get(samples[at] as number);
    const microseconds = deltas[at] ?? 0;
    if (frame === undefined) continue;
    total += microseconds;
    const name = frame.functionName === '' ? '(anonymous)' : frame.functionName;
    const file = frame.url.slice(frame.url.lastIndexOf('/') + 1);
    const key = `${name}\n${file}`;
    const before = byFunction.get(key)?.microseconds ?? 0;
    byFunction.set(key, { name, file, microseconds: before + microseconds });
  }
  const times = [...byFunction.values()].sort(
    (a, b) => b.microseconds - a.microseconds || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  );
  return { total, times };
}

/** What one heading's rides measured. */
export interface Measured {
  /** Which way the road that was ridden runs, degrees east of north (`main.ts` §`roadHeading`). */
  readonly heading: number;
  /** How many frames one ride built. */
  readonly frames: number;
  /** The scene's CPU time for each timed ride, milliseconds a frame. */
  readonly cpuMillisecondsAFrame: readonly number[];
  readonly profile: CpuProfile;
}

/** `heading` in words: which way the town's road ran. */
export function headingText(heading: number): string {
  if (heading === 0) return 'due north';
  return heading > 0 ? `${String(heading)}° east of north` : `${String(-heading)}° west of north`;
}

/**
 * The lines printed for one heading's rides. **The first says which way the
 * road ran, how long it is and where it was ridden**, so that a figure quoted
 * from this report cannot be read as one for another road (#4749: #4709's
 * profile rode the town due north alone, and the figure it gave was a third of
 * what the row scan cost at 20° and a fifth of what it cost at 45°).
 */
export function reportLines(asked: ProfileAsked, measured: Measured): readonly string[] {
  const { total, times } = selfTimes(measured.profile);
  const frames = measured.frames * asked.rides;
  const end = asked.to === asked.length ? ", the road's end" : '';
  const lines = [
    `road ${headingText(measured.heading)}, ${String(asked.length)} m long; ridden from ` +
      `${String(asked.from)} m to ${String(asked.to)} m${end}, ${String(measured.frames)} frames ` +
      `${String(asked.step)} m apart, ${String(asked.rides)} ${asked.rides === 1 ? 'ride' : 'rides'} after one to warm up`,
    `scene, CPU ms a frame, each ride: ${[...measured.cpuMillisecondsAFrame]
      .sort((a, b) => a - b)
      .map((each) => each.toFixed(3))
      .join(' ')}`,
    'own time, ms a frame, and share of the profile:',
  ];
  for (const each of times.slice(0, asked.top)) {
    const share = total > 0 ? (each.microseconds / total) * 100 : 0;
    lines.push(
      `${(each.microseconds / 1_000 / frames).toFixed(4).padStart(9)} ${share
        .toFixed(1)
        .padStart(5)} %  ${each.name}  ${each.file}`,
    );
  }
  return lines;
}
