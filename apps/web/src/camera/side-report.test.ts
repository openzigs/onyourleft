// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The side camera's post-ride report** — #388. Sessions built from
 * arithmetic: a rider seen side-on, pedalling a circle, whose posture changes
 * half-way through in exactly one respect, so each observation is shown to
 * fire on its own change and on nothing else.
 */

import { MAXIMUM_SIDE_REPORT_SENTENCE } from '@onyourleft/store';
import { describe, expect, expectTypeOf, it } from 'vitest';

import { MAXIMUM_POSE_SAMPLES, PoseSamples } from './side-analysis';
import type { SidePose, SidePoseLandmark } from './side-analysis-port';
import {
  MEASURED_SPREAD_DEGREES,
  MINIMUM_SESSION_MILLISECONDS,
  OBSERVATION_THRESHOLDS,
  observedChanges,
  renderableChanges,
  sideSessionFrom,
  storedPoseSource,
  type SideReport,
  type SideReportLooked,
  type SideSessionLooked,
  type SideReportSample,
} from './side-report';
import {
  HELD_OBSERVATION_KINDS,
  isReportSentence,
  isReportSummary,
  REPORTED_OBSERVATION_KINDS,
  SIDE_OBSERVATION_KINDS,
  SIDE_OBSERVATION_SENTENCES,
  SIDE_OBSERVATION_VOCABULARY,
  SIDE_REPORT_NO_MODEL,
  SIDE_REPORT_OBSERVED,
  SIDE_REPORT_OBSERVED_IN_PART,
  SIDE_REPORT_SUMMARIES,
  SIDE_REPORT_TOO_SHORT,
  SIDE_REPORT_UNCHANGED,
  SIDE_REPORT_UNCHANGED_IN_PART,
  SIDE_REPORT_UNREADABLE,
} from './side-report-wording';
import type { SideSessionSummary } from '@onyourleft/analysis';

/** How the rider sits, as the camera sees them. Lengths are shares of the picture. */
interface Posture {
  /** Hip-to-shoulder line above the horizontal, degrees. */
  readonly torso: number;
  /** Interior elbow angle, degrees. */
  readonly elbow: number;
  /** Ear ahead of the shoulder, as a share of the torso. */
  readonly head: number;
  /** The hip's position in the picture. */
  readonly hipX: number;
  readonly hipY: number;
}

const BASE: Posture = { torso: 45, elbow: 150, head: 0.1, hipX: 0.44, hipY: 0.47 };
const THIGH = 0.21;
const SHIN = 0.21;
const TORSO = 0.2;
const ARM = 0.1;
/** The pedals' axle and the ankle's circle round it. */
const CENTRE = { x: 0.45, y: 0.8 };
const CIRCLE = 0.07;

const radians = (degrees: number): number => (degrees * Math.PI) / 180;

/** One picture's pose, facing right (or mirrored to face left), at crank phase `phase`. */
function poseAt(posture: Posture, phase: number, mirrored = false): SidePose {
  const hip = { x: posture.hipX, y: posture.hipY };
  const ankle = { x: CENTRE.x + CIRCLE * Math.cos(phase), y: CENTRE.y + CIRCLE * Math.sin(phase) };
  // Two-bone knee, forward of the line from hip to ankle.
  const reach = Math.min(Math.hypot(ankle.x - hip.x, ankle.y - hip.y), THIGH + SHIN - 1e-6);
  const toAnkle = Math.atan2(ankle.y - hip.y, ankle.x - hip.x);
  const atHip = Math.acos((THIGH ** 2 + reach ** 2 - SHIN ** 2) / (2 * THIGH * reach));
  const knee = {
    x: hip.x + THIGH * Math.cos(toAnkle - atHip),
    y: hip.y + THIGH * Math.sin(toAnkle - atHip),
  };
  const shoulder = {
    x: hip.x + TORSO * Math.cos(radians(posture.torso)),
    y: hip.y - TORSO * Math.sin(radians(posture.torso)),
  };
  const ear = { x: shoulder.x + posture.head * TORSO, y: shoulder.y - 0.06 };
  const upper = radians(60);
  const elbow = { x: shoulder.x + ARM * Math.cos(upper), y: shoulder.y + ARM * Math.sin(upper) };
  const fore = upper - radians(180 - posture.elbow);
  const wrist = { x: elbow.x + ARM * Math.cos(fore), y: elbow.y + ARM * Math.sin(fore) };
  const points: [SidePoseLandmark, { x: number; y: number }][] = [
    ['ear', ear],
    ['shoulder', shoulder],
    ['elbow', elbow],
    ['wrist', wrist],
    ['hip', hip],
    ['knee', knee],
    ['ankle', ankle],
  ];
  return {
    aspect: 1,
    nearSide: mirrored ? 'right' : 'left',
    landmarks: points.map(([name, point]) => ({
      name,
      x: mirrored ? 1 - point.x : point.x,
      y: point.y,
      visibility: 0.9,
    })),
  };
}

/** A session: `early` posture for the first half, `late` for the second, five pictures a second. */
function session(
  early: Posture,
  late: Posture = early,
  minutes = 9,
  mirrored = false,
): SideReportSample[] {
  const count = minutes * 60 * 5;
  return Array.from({ length: count }, (_, index) => ({
    milliseconds: index * 200,
    // About 80 rpm at five pictures a second, so the crank lands everywhere.
    pose: poseAt(index < count / 2 ? early : late, index * 1.7, mirrored),
  }));
}

/**
 * A session's sentences alone. #816: the product's `sideReportFrom` had no
 * caller and hard-coded where the poses came from, so it was deleted and these
 * tests read the one function the product calls, with the place the sentences
 * do not depend on stated here.
 */
function sideReportFrom(
  samples: readonly SideReportSample[],
  looked: SideReportLooked,
): SideReport | undefined {
  return sideSessionFrom(samples, { ...looked, place: 'tablet' }).report;
}

function lookedAt(samples: readonly SideReportSample[]): SideReportLooked {
  return { model: 'ready', posed: samples.length, noRider: 0, unreadable: 0 };
}

function report(samples: readonly SideReportSample[]) {
  return sideReportFrom(samples, lookedAt(samples));
}

describe('one change at a time, and nothing else', () => {
  it('says nothing changed when nothing did — and says it in a sentence, not with an empty list alone', () => {
    const samples = session(BASE);
    expect(report(samples)).toStrictEqual({ summary: SIDE_REPORT_UNCHANGED, observations: [] });
  });

  const changes: readonly [string, Posture, string][] = [
    [
      'a more upright upper body',
      { ...BASE, torso: 55 },
      SIDE_OBSERVATION_SENTENCES.torso.increased,
    ],
    ['a lower upper body', { ...BASE, torso: 35 }, SIDE_OBSERVATION_SENTENCES.torso.decreased],
    ['a straighter elbow', { ...BASE, elbow: 165 }, SIDE_OBSERVATION_SENTENCES.elbow.increased],
    ['a more bent elbow', { ...BASE, elbow: 130 }, SIDE_OBSERVATION_SENTENCES.elbow.decreased],
    ['the head further forward', { ...BASE, head: 0.2 }, SIDE_OBSERVATION_SENTENCES.head.increased],
    ['the head further back', { ...BASE, head: 0 }, SIDE_OBSERVATION_SENTENCES.head.decreased],
  ];

  it.each(changes)('%s, and only that', (_what, late, sentence) => {
    expect(report(session(BASE, late))).toStrictEqual({
      summary: SIDE_REPORT_OBSERVED,
      observations: [sentence],
    });
  });

  it.each(changes)('%s, facing the other way round', (_what, late, sentence) => {
    // Mirrored: the rider faces left, so "forward" is towards smaller x. A
    // report that read direction off the picture rather than off the rider
    // would say the opposite here.
    expect(report(session(BASE, late, 9, true))?.observations).toStrictEqual([sentence]);
  });

  it('does not mention a change smaller than its threshold', () => {
    // Two degrees of torso: a real change, below what the report mentions.
    expect(report(session(BASE, { ...BASE, torso: 47 }))?.summary).toBe(SIDE_REPORT_UNCHANGED);
  });

  it('reports several changes at once, in a fixed order', () => {
    const late = { ...BASE, torso: 35, elbow: 130 };
    expect(report(session(BASE, late))?.observations).toStrictEqual([
      SIDE_OBSERVATION_SENTENCES.torso.decreased,
      SIDE_OBSERVATION_SENTENCES.elbow.decreased,
    ]);
  });
});

/** `samples` with one landmark missing from every pose. */
function without(
  samples: readonly SideReportSample[],
  landmark: SidePoseLandmark,
): SideReportSample[] {
  return samples.map((sample) => ({
    ...sample,
    pose: {
      ...sample.pose,
      landmarks: sample.pose.landmarks.filter((mark) => mark.name !== landmark),
    },
  }));
}

/**
 * #3030: the knee and the saddle are compared and kept in the pose summary,
 * and said by nothing, until #3027's ground truth shows their sentences fire
 * on real changes. Each change here is one the report said before #3030.
 */
describe('the knee and saddle sentences are held (#3030)', () => {
  const held: readonly [string, Posture, 'knee' | 'saddle', 1 | -1][] = [
    ['a straighter knee at the bottom of the stroke', { ...BASE, hipY: 0.46 }, 'knee', 1],
    ['a more bent knee at the bottom of the stroke', { ...BASE, hipY: 0.49 }, 'knee', -1],
    ['sitting further forward', { ...BASE, hipX: 0.46 }, 'saddle', 1],
    ['sitting further back', { ...BASE, hipX: 0.42 }, 'saddle', -1],
  ];

  it('holds exactly the knee and the saddle, and says the other three', () => {
    expect([...HELD_OBSERVATION_KINDS].sort()).toEqual(['knee', 'saddle']);
    expect(REPORTED_OBSERVATION_KINDS).toEqual(['torso', 'elbow', 'head']);
  });

  it.each(held)(
    '%s: says nothing changed, and keeps the difference in the summary',
    (_what, late, kind, sign) => {
      for (const mirrored of [false, true]) {
        const samples = session(BASE, late, 9, mirrored);
        const { report: said, summary } = sideSessionFrom(samples, {
          ...lookedAt(samples),
          place: 'tablet',
        });
        expect(said).toStrictEqual({ summary: SIDE_REPORT_UNCHANGED, observations: [] });
        const difference = summary?.differences[kind];
        expect(difference, kind).toBeDefined();
        expect(Math.sign(difference ?? 0)).toBe(sign);
        expect(Math.abs(difference ?? 0)).toBeGreaterThanOrEqual(OBSERVATION_THRESHOLDS[kind]);
      }
    },
  );

  it('leaves no held sentence in the vocabulary, so a saved one is withheld on the ride’s page', () => {
    for (const kind of HELD_OBSERVATION_KINDS) {
      for (const sentence of Object.values(SIDE_OBSERVATION_SENTENCES[kind])) {
        expect(isReportSentence(sentence), sentence).toBe(false);
        expect(SIDE_OBSERVATION_VOCABULARY).not.toContain(sentence);
      }
    }
  });

  it('says the reported kinds alongside, and only them, when held kinds change too', () => {
    const late = { ...BASE, torso: 60, elbow: 130, head: 0.25, hipX: 0.47, hipY: 0.46 };
    expect(report(session(BASE, late))?.observations).toStrictEqual([
      SIDE_OBSERVATION_SENTENCES.torso.increased,
      SIDE_OBSERVATION_SENTENCES.elbow.decreased,
      SIDE_OBSERVATION_SENTENCES.head.increased,
    ]);
  });

  it('does not call the report partial for a held kind it could not compare', () => {
    // No ankle anywhere: the knee and the saddle need it, and neither is said.
    expect(report(without(session(BASE), 'ankle'))).toStrictEqual({
      summary: SIDE_REPORT_UNCHANGED,
      observations: [],
    });
  });
});

describe('what "nothing changed" claims (#561’s review, ADR 0030 R2)', () => {
  it('says only that the parts it could compare did not change, when some could not be compared', () => {
    // No ear anywhere: the head needs it, the torso and the elbow do not.
    const samples = without(session(BASE), 'ear');
    expect(report(samples)).toStrictEqual({
      summary: SIDE_REPORT_UNCHANGED_IN_PART,
      observations: [],
    });
  });

  it('keeps the plain "nothing changed" for a session where all five were compared', () => {
    expect(report(session(BASE))?.summary).toBe(SIDE_REPORT_UNCHANGED);
  });

  it('still reports a change it could see when another part could not be compared, and says once that some were not (#564)', () => {
    const samples = without(session(BASE, { ...BASE, torso: 35 }), 'ear');
    expect(report(samples)).toStrictEqual({
      summary: SIDE_REPORT_OBSERVED_IN_PART,
      observations: [SIDE_OBSERVATION_SENTENCES.torso.decreased],
    });
  });

  it('keeps the plain observed summary when every kind was compared', () => {
    expect(report(session(BASE, { ...BASE, torso: 35 }))?.summary).toBe(SIDE_REPORT_OBSERVED);
  });

  it('words the partial observed summary as the observed one, plus what was left out', () => {
    expect(SIDE_REPORT_OBSERVED_IN_PART.startsWith(SIDE_REPORT_OBSERVED)).toBe(true);
    expect(SIDE_REPORT_OBSERVED_IN_PART).toContain('only the parts it could');
    expect(isReportSummary(SIDE_REPORT_OBSERVED_IN_PART)).toBe(true);
  });

  it('does not word the partial sentence as though everything were compared', () => {
    expect(SIDE_REPORT_UNCHANGED_IN_PART).not.toBe(SIDE_REPORT_UNCHANGED);
    expect(SIDE_REPORT_UNCHANGED_IN_PART).toMatch(/^Nothing that could be compared changed/);
    expect(SIDE_REPORT_UNCHANGED_IN_PART).toContain('only the parts it could');
    expect(isReportSummary(SIDE_REPORT_UNCHANGED_IN_PART)).toBe(true);
  });
});

describe('a session longer than the pose bound (#561’s review)', () => {
  /** Four hours at five pictures a second, the last hour sitting lower. */
  function fourHours(): PoseSamples {
    const kept = new PoseSamples();
    const count = 4 * 60 * 60 * 5;
    const late = { ...BASE, torso: 35 };
    for (let index = 0; index < count; index += 1) {
      kept.offer({
        sequence: index,
        milliseconds: index * 200,
        pose: poseAt(index >= count * 0.75 ? late : BASE, index * 1.7),
      });
    }
    return kept;
  }

  it('compares the session’s real last third, not the last third of its first three hours', () => {
    const kept = fourHours().kept;
    expect(kept.length).toBeLessThanOrEqual(MAXIMUM_POSE_SAMPLES);
    // The kept poses reach the end of the session.
    expect(kept.at(-1)?.milliseconds).toBeGreaterThan((4 * 60 * 60 - 60) * 1000);
    // The last hour's change is in the last third, so it is reported.
    expect(
      sideReportFrom(kept, {
        model: 'ready',
        posed: 4 * 60 * 60 * 5,
        noRider: 0,
        unreadable: 0,
      }),
    ).toStrictEqual({
      summary: SIDE_REPORT_OBSERVED,
      observations: [SIDE_OBSERVATION_SENTENCES.torso.decreased],
    });
  });

  it('thins evenly: the first pose is kept, the spacing is one stride, and the bound holds', () => {
    const kept = new PoseSamples(10);
    for (let index = 0; index < 100; index += 1) {
      kept.offer({ sequence: index, milliseconds: index, pose: poseAt(BASE, 0) });
    }
    const sequences = kept.kept.map((each) => each.sequence);
    expect(sequences.length).toBeLessThanOrEqual(10);
    expect(sequences[0]).toBe(0);
    const gaps = new Set(sequences.slice(1).map((each, index) => each - (sequences[index] ?? 0)));
    expect(gaps.size).toBe(1);
    // Nothing offered after the last kept pose is a whole stride away.
    const stride = [...gaps][0] ?? 0;
    expect(99 - (sequences.at(-1) ?? 0)).toBeLessThan(stride);
  });

  it('refuses a bound it could not thin', () => {
    expect(() => new PoseSamples(1)).toThrow(RangeError);
    expect(() => new PoseSamples(2.5)).toThrow(RangeError);
  });
});

describe('when there is too little to compare', () => {
  it('says the session was too short, below six minutes', () => {
    const samples = session(BASE, { ...BASE, torso: 60 }, 5);
    expect(report(samples)).toStrictEqual({ summary: SIDE_REPORT_TOO_SHORT, observations: [] });
  });

  it('holds the "about six minutes" in the sentence to the constant', () => {
    expect(MINIMUM_SESSION_MILLISECONDS).toBe(6 * 60 * 1000);
    expect(SIDE_REPORT_TOO_SHORT).toContain('six minutes');
  });

  it('says the pictures could not be read when most of them had nobody usable in them', () => {
    const samples = session(BASE, { ...BASE, torso: 60 });
    const looked = { model: 'ready' as const, posed: samples.length, noRider: 0, unreadable: 0 };
    expect(sideReportFrom(samples, { ...looked, noRider: samples.length + 1 })?.summary).toBe(
      SIDE_REPORT_UNREADABLE,
    );
    expect(sideReportFrom(samples, { ...looked, unreadable: samples.length + 1 })?.summary).toBe(
      SIDE_REPORT_UNREADABLE,
    );
  });

  it('says the pictures could not be read when no kind had the landmarks it needs', () => {
    // No wrist anywhere: the rider's facing cannot be told, so nothing is compared.
    const samples = session(BASE, { ...BASE, torso: 60 }).map((sample) => ({
      ...sample,
      pose: {
        ...sample.pose,
        landmarks: sample.pose.landmarks.filter((mark) => mark.name !== 'wrist'),
      },
    }));
    expect(report(samples)).toStrictEqual({ summary: SIDE_REPORT_UNREADABLE, observations: [] });
  });

  it('says the model could not be loaded, when it could not', () => {
    expect(
      sideReportFrom([], { model: 'unavailable', posed: 0, noRider: 0, unreadable: 0 }),
    ).toStrictEqual({ summary: SIDE_REPORT_NO_MODEL, observations: [] });
  });

  it('has nothing to report for a pairing that never filmed', () => {
    expect(
      sideReportFrom([], { model: 'waiting', posed: 0, noRider: 0, unreadable: 0 }),
    ).toBeUndefined();
  });
});

describe('what a report may say (ADR 0030)', () => {
  const scenarios = [
    session(BASE),
    session(BASE, { ...BASE, torso: 60, elbow: 130, head: 0.25, hipX: 0.47, hipY: 0.46 }),
    session(BASE, { ...BASE, torso: 30 }, 5),
  ];

  it('says only sentences the vocabulary file holds', () => {
    for (const samples of scenarios) {
      const said = report(samples);
      expect(said).toBeDefined();
      expect(isReportSummary(said?.summary ?? '')).toBe(true);
      for (const observation of said?.observations ?? []) {
        expect(isReportSentence(observation)).toBe(true);
      }
    }
  });

  // #564: the store refuses a sentence longer than this, and the keeper would
  // then drop the whole report without a word. A wording edit past it is a red
  // test here rather than a report that silently never saves.
  it('says nothing longer than the store will keep', () => {
    expect(SIDE_REPORT_SUMMARIES.length + SIDE_OBSERVATION_VOCABULARY.length).toBeGreaterThan(10);
    for (const sentence of [...SIDE_REPORT_SUMMARIES, ...SIDE_OBSERVATION_VOCABULARY]) {
      expect(sentence.length, sentence).toBeLessThanOrEqual(MAXIMUM_SIDE_REPORT_SENTENCE);
    }
  });

  it('writes no number in any sentence it can say — the owner’s "words only"', () => {
    for (const sentence of [...SIDE_REPORT_SUMMARIES, ...SIDE_OBSERVATION_VOCABULARY]) {
      expect(sentence).not.toMatch(/\d/);
    }
  });

  it('words every observation as a possibility, in the same sentence', () => {
    for (const sentence of SIDE_OBSERVATION_VOCABULARY) {
      expect(sentence).toContain('possibly');
    }
    expect(SIDE_OBSERVATION_VOCABULARY).toHaveLength(REPORTED_OBSERVATION_KINDS.length * 2);
  });

  it('names both sides of the comparison in every observation (R2)', () => {
    for (const sentence of SIDE_OBSERVATION_VOCABULARY) {
      expect(sentence).toMatch(/late in the session than early in it/);
    }
  });
});

describe('degrees are computed and never rendered (the owner’s gate on #385)', () => {
  it('has no measured spread today — #385 is what sets one, and changes this line', () => {
    expect(MEASURED_SPREAD_DEGREES).toBeUndefined();
  });

  it('computes a knee change as a difference, with its direction', () => {
    const changes = observedChanges(session(BASE, { ...BASE, hipY: 0.46 }), 3);
    const knee = changes.find((change) => change.what === 'knee');
    expect(knee?.deltaDegrees).toBeGreaterThan(5);
    expect(knee?.spreadDegrees).toBe(3);
    expect(changes.every((change) => !('absoluteDegrees' in change))).toBe(true);
  });

  it('renders none of them while the spread is absent, and all of them once there is one', () => {
    const changes = observedChanges(session(BASE, { ...BASE, hipY: 0.46 }), 3);
    expect(changes.length).toBeGreaterThan(0);
    expect(renderableChanges(changes)).toStrictEqual([]);
    expect(renderableChanges(changes, 3)).toStrictEqual(changes);
  });

  it('computes nothing for a session too short to have thirds', () => {
    expect(observedChanges(session(BASE, BASE, 5), 3)).toStrictEqual([]);
  });
});

describe('the pose summary, from the same pass as the sentences (#801)', () => {
  function outcome(samples: readonly SideReportSample[], place: 'tablet' | 'computer' = 'tablet') {
    return sideSessionFrom(samples, { ...lookedAt(samples), place });
  }

  /** Which kind an observation sentence is about, and which way. */
  function sentenceOf(sentence: string): { kind: string; increased: boolean } {
    for (const kind of SIDE_OBSERVATION_KINDS) {
      if (SIDE_OBSERVATION_SENTENCES[kind].increased === sentence) {
        return { kind, increased: true };
      }
      if (SIDE_OBSERVATION_SENTENCES[kind].decreased === sentence) {
        return { kind, increased: false };
      }
    }
    throw new Error(`not an observation: ${sentence}`);
  }

  const sessions: readonly [string, SideReportSample[]][] = [
    ['nothing changed', session(BASE)],
    ['a lower upper body', session(BASE, { ...BASE, torso: 35 })],
    ['a straighter knee', session(BASE, { ...BASE, hipY: 0.46 })],
    ['a more bent elbow', session(BASE, { ...BASE, elbow: 130 })],
    ['the head further forward', session(BASE, { ...BASE, head: 0.2 })],
    ['sitting further back, facing left', session(BASE, { ...BASE, hipX: 0.42 }, 9, true)],
    [
      'several at once',
      session(BASE, { ...BASE, torso: 60, elbow: 130, head: 0.25, hipX: 0.47, hipY: 0.46 }),
    ],
    ['a change below its threshold', session(BASE, { ...BASE, torso: 47 })],
    ['no ankle anywhere', without(session(BASE, { ...BASE, torso: 35 }), 'ankle')],
  ];

  it.each(sessions)(
    '%s: every observation has a difference of its sign that clears its threshold, and no other kind does',
    (_what, samples) => {
      const { report: said, summary } = outcome(samples);
      expect(said).toStrictEqual(report(samples));
      expect(summary).toBeDefined();
      const differences = summary?.differences ?? {};
      const observed = new Set<string>();
      for (const sentence of said?.observations ?? []) {
        const { kind, increased } = sentenceOf(sentence);
        observed.add(kind);
        const difference = differences[kind as keyof typeof differences];
        expect(difference, kind).toBeDefined();
        expect(Math.sign(difference ?? 0), kind).toBe(increased ? 1 : -1);
        expect(Math.abs(difference ?? 0), kind).toBeGreaterThanOrEqual(
          OBSERVATION_THRESHOLDS[kind as keyof typeof OBSERVATION_THRESHOLDS],
        );
      }
      for (const [kind, difference] of Object.entries(differences)) {
        // #3030: a held kind is never said, whatever its difference.
        if (HELD_OBSERVATION_KINDS.includes(kind as (typeof HELD_OBSERVATION_KINDS)[number])) {
          continue;
        }
        if (!observed.has(kind)) {
          expect(Math.abs(difference), kind).toBeLessThan(
            OBSERVATION_THRESHOLDS[kind as keyof typeof OBSERVATION_THRESHOLDS],
          );
        }
      }
    },
  );

  it('carries the session’s counts and where its poses came from', () => {
    const samples = session(BASE, { ...BASE, torso: 35 });
    const looked: SideSessionLooked = {
      model: 'ready',
      posed: samples.length,
      noRider: 40,
      unreadable: 7,
      place: 'computer',
    };
    const { summary } = sideSessionFrom(samples, looked);
    expect(summary?.source).toBe('computer');
    expect(summary?.posed).toBe(samples.length);
    expect(summary?.noRider).toBe(40);
    expect(summary?.unreadable).toBe(7);
    expect(outcome(samples, 'tablet').summary?.source).toBe('tablet');
  });

  it('records the rider’s instance as `computer`: a general vision model off the tablet (#1106)', () => {
    const samples = session(BASE);
    const { summary } = sideSessionFrom(samples, { ...lookedAt(samples), place: 'instance' });
    expect(summary?.source).toBe('computer');
    expect(storedPoseSource('instance')).toBe('computer');
    expect(storedPoseSource('computer')).toBe('computer');
    expect(storedPoseSource('tablet')).toBe('tablet');
  });

  it('leaves out a kind it could not compare — absent, never zero', () => {
    // No ankle: the knee and the saddle need it.
    const { summary } = outcome(without(session(BASE), 'ankle'));
    expect(Object.keys(summary?.differences ?? {}).sort()).toStrictEqual([
      'elbow',
      'head',
      'torso',
    ]);
  });

  it('holds every kind when all five were compared', () => {
    const { summary } = outcome(session(BASE));
    expect(Object.keys(summary?.differences ?? {}).sort()).toStrictEqual(
      [...SIDE_OBSERVATION_KINDS].sort(),
    );
  });

  describe('is absent when nothing was compared', () => {
    const tooShort = session(BASE, { ...BASE, torso: 60 }, 5);
    const noWrist = session(BASE, { ...BASE, torso: 60 }).map((sample) => ({
      ...sample,
      pose: {
        ...sample.pose,
        landmarks: sample.pose.landmarks.filter((mark) => mark.name !== 'wrist'),
      },
    }));
    const long = session(BASE, { ...BASE, torso: 60 });
    const cases: readonly [string, SideReportSample[], SideSessionLooked, string | undefined][] = [
      ['too short', tooShort, { ...lookedAt(tooShort), place: 'tablet' }, SIDE_REPORT_TOO_SHORT],
      [
        'no kind readable',
        noWrist,
        { ...lookedAt(noWrist), place: 'tablet' },
        SIDE_REPORT_UNREADABLE,
      ],
      [
        'mostly nobody',
        long,
        { ...lookedAt(long), noRider: long.length + 1, place: 'computer' },
        SIDE_REPORT_UNREADABLE,
      ],
      [
        'no model',
        [],
        { model: 'unavailable', posed: 0, noRider: 0, unreadable: 0, place: 'tablet' },
        SIDE_REPORT_NO_MODEL,
      ],
      [
        'never filmed',
        [],
        { model: 'waiting', posed: 0, noRider: 0, unreadable: 0, place: 'tablet' },
        undefined,
      ],
    ];
    it.each(cases)('%s', (_what, samples, looked, summarySentence) => {
      const result = sideSessionFrom(samples, looked);
      expect(result.report?.summary).toBe(summarySentence);
      expect(result.summary).toBeUndefined();
    });
  });

  it('attaches nothing to a time in the ride (ADR 0033 D-3)', () => {
    expectTypeOf<keyof SideSessionSummary>().toEqualTypeOf<
      'source' | 'differences' | 'posed' | 'noRider' | 'unreadable'
    >();
    const { summary } = outcome(session(BASE, { ...BASE, torso: 35 }));
    expect(Object.keys(summary ?? {}).sort()).toStrictEqual([
      'differences',
      'noRider',
      'posed',
      'source',
      'unreadable',
    ]);
    const text = JSON.stringify(summary);
    expect(text).not.toMatch(/millisecond|sequence|time|offset|second|landmark|"x"|"y"/i);
    for (const value of Object.values(summary?.differences ?? {})) {
      expect(typeof value).toBe('number');
    }
  });
});
