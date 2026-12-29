// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Tutorials 2, 3, 4 and 6 say what the maintainer approved, a chapter a line,
 * and name the app's own controls — #5011.
 */

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { NO_GAME_TRAINER, trainerRoadNotice } from '../../../../src/game/trainer-port';
import { END_RIDE_TEXT } from '../../../../src/ride/EndRideQuestion';
import { connectionWords, PAIRING_STEPS } from '../../../../src/ride/SensorPairing';
import { END_AND_SAVE, START } from '../../../../src/ride/WorkoutPanel';
import { CATEGORY_NAMES, lengthChoiceText } from '../../../../src/workouts/built-in';
import { lengthOptionText } from '../../../../src/workouts/tailor';
import { TRAINER_NAME } from '../radio-bench';
import { cardWords } from '../tutorial-cards';
import { tutorialLines, type TutorialScript } from '../tutorial-script';
import { CONNECT_TUTORIAL } from './connect';
import { FIRST_RIDE_TUTORIAL } from './first-ride';
import { NO_POWER_TUTORIAL } from './no-power';
import { RIDE_SCREEN_TUTORIAL } from './ride-screen';
import { WORKOUTS_TUTORIAL } from './workouts';

/** The words approved on 2026-12-29: each chapter's name, then what is said in it. */
const APPROVED: readonly {
  readonly script: TutorialScript;
  readonly chapters: Readonly<Record<string, string>>;
}[] = [
  {
    script: FIRST_RIDE_TUTORIAL,
    chapters: {
      'What you will have':
        "Hi, it's Zigs. In about two minutes, you'll know how to record a ride, mark a lap, and save it. Everything's connected, so hop on.",
      'Open Ride':
        'Open Ride, and start pedaling. Your numbers come alive. Power is how hard you push, in watts. Cadence is how fast your legs turn.',
      'Start recording':
        'Ready? Tap Start recording. The clock starts, and your ride is kept on this device as you go. There are no hills on this kind of ride, so use your gears to make it harder or easier.',
      'Mark a lap':
        "Want to mark a hard effort? Tap Lap. Tap it again at the end. You'll see your laps with the ride afterward.",
      'Take a break':
        'Need a drink? Tap Pause. Then tap Resume to carry on. Forgot to pause? After ten seconds without movement, your moving time stops by itself. Pedal, and it starts again.',
      'Stop and save':
        "All done? Slow down gently, and tap Stop. The app asks: End this ride? Tap Save ride to keep it, or Keep riding to go back. Discard ride deletes it. The app checks first, because you can't get it back.",
      'Find your ride':
        "Saved! Here's your moving time, distance and average power. To see it again, open History, then Activities. Your newest ride is at the top. Now try your own: ride for five minutes, and mark one lap. Next, let's fix missing power, cadence or resistance.",
    },
  },
  {
    script: NO_POWER_TUTORIAL,
    chapters: {
      'What you will have':
        "Hi, it's Zigs. See a dash where a number should be? Or can't feel the hills? Soon you'll know what to check.",
      'Read the note':
        'On the Ride screen, read the note by the missing number. No sensor paired? Open More, then Devices, and pair it. Waiting for the first reading? Turn the pedals. Unavailable means the readings have stopped. Wake the sensor, and bring it closer.',
      'Check Bluetooth':
        "Does the app say Bluetooth is off? Turn it on in your device's settings. Did you say no when asked to allow it? Change that in your device or browser settings. Then try again.",
      'Look for another app':
        'Is there power, but no resistance? Another app or a bike computer may have control of your trainer. Disconnect it there, or turn the trainer off and on. Then open Ride, and tap Ask the trainer for control.',
      'No cadence':
        'Power, but no cadence? Your trainer may not send it, but a cadence sensor can. In Devices, tap Pair a speed or cadence sensor.',
      "Can't feel the hills":
        "In the trainer game, look for a message about your trainer. A workout may be running, so the hills have to wait. End it on the Ride screen first. Or your trainer may be one the app can't control. You can still ride, using your gears.",
      'Do the numbers look wrong?':
        "Your trainer may need calibration, a check of its own readings. That's done in its maker's app, after ten minutes of riding. Disconnect it there, then come back. Now open Devices, and see that everything says Connected. Next, the ride screen.",
    },
  },
  {
    script: RIDE_SCREEN_TUTORIAL,
    chapters: {
      'What you will have':
        "Hi, it's Zigs. Soon you'll read this screen at a glance, and set it up your way. It's the one you see in the trainer game.",
      'The big four':
        "First, the big numbers. Power is how hard you push, averaged over three seconds, so it's easier to read. Cadence is how many times your legs turn in a minute. Then heart rate. Then gradient, which is how steep the road is. Plus is uphill. Minus is downhill.",
      'The rest of the screen':
        'Smaller numbers show things like your speed, how far is left, and your time. The route panel shows the hills, and where you are.',
      'Tuck a panel away':
        'On a tablet, tap a panel to tuck it away. Tap its tab to bring it back. The game remembers for next time.',
      'Find Pause and End ride':
        'Where did Pause and End ride go? They fade after a few seconds, so you can see the road. Touch the screen once to bring them back. Then tap the one you want.',
      'Full or Focus':
        'Want a calmer screen? Before you ride, open More, then Settings, then Ride screen. Full shows every reading. Focus makes power, cadence and heart rate large, with just four numbers below. It changes on your next ride.',
      'Add your totals':
        "On a larger tablet, you can add a strip of totals, like average speed and climb. It's in the same settings, under Advanced. Now try Focus on a short ride, and see which you like. Next, why hills feel hard or easy.",
    },
  },
  {
    script: WORKOUTS_TUTORIAL,
    chapters: {
      'What you will have':
        "Hi, it's Zigs. Soon you'll know how to pick a workout, start it, ease off and stop.",
      'Set your number':
        "Workouts are sized from one number, your threshold power. That's the hardest effort you could hold for most of an hour. Know yours? Open History, then Analysis, type it in, and tap Save thresholds. If not, a link on the Workouts screen helps you find it.",
      'Choose a workout':
        'Open Ride, then Workouts, and tap Built-in workouts. Pick a category and a length. Easy spin is very easy riding from start to finish. Open it, change the length if you like, and tap Ride it.',
      'Start it':
        "Tap Start. The app takes control of your trainer, and starts recording. You'll see your target, the time left in this block, and what's next.",
      'Keep your legs steady':
        "In most blocks, the trainer holds the power for you. That's called ERG. You just keep your legs turning steadily. Slow down, and the pedals get heavier, so spin a little faster.",
      'Ease off':
        'Too much? Tap Pause, and the app eases your trainer to its lowest target. If your legs slow right down, the app eases the target for you. Pedal steadily, and it comes back.',
      'Stop when you like':
        'To stop early, tap End workout and save. That ends the workout, asks your trainer to let go, and saves your ride. Slow down gently before you get off. Reached the end? Your ride is still recording, so tap Stop, then Save ride. Now try Easy spin. Next, ride with a pacer. Enjoy the ride!',
    },
  },
];

/** What `script` says in each of its chapters. */
function said(script: TutorialScript): Record<string, string> {
  const chapters: Record<string, string> = {};
  let name = '';
  for (const scene of script.scenes) {
    name = scene.chapter ?? name;
    chapters[name] = [chapters[name], ...tutorialLines({ ...script, scenes: [scene] })]
      .filter((words) => words !== undefined)
      .join(' ');
  }
  return chapters;
}

/** Every control a script names, by the words it names it with. */
const controlsOf = (script: TutorialScript): string => JSON.stringify(script.scenes);
const cardsOf = (script: TutorialScript) =>
  script.scenes.flatMap(({ steps }) => steps.flatMap(({ card }) => (card ? [card] : [])));
/** The source of a part of the app whose words are not exported. */
const source = (path: string): string =>
  readFileSync(new URL(`../../../../src/${path}`, import.meta.url), 'utf8');

describe('tutorials 2, 3, 4 and 6 — #5011', () => {
  it.each(APPROVED.map((each) => [each.script.title, each] as const))(
    '“%s” says the approved words in their chapters, all of them and no others',
    (_, { script, chapters }) => {
      expect(said(script)).toEqual(chapters);
    },
  );

  it('are the videos the epic numbers, each naming the one after it', () => {
    const scripts = [CONNECT_TUTORIAL, ...APPROVED.map(({ script }) => script)];
    expect(scripts.map(({ video }) => video)).toEqual([1, 2, 3, 4, 6]);
    const closing = scripts.map((script) => cardsOf(script).at(-1));
    expect(closing).toEqual([
      { kind: 'next', title: FIRST_RIDE_TUTORIAL.title },
      { kind: 'next', title: NO_POWER_TUTORIAL.title },
      { kind: 'next', title: RIDE_SCREEN_TUTORIAL.title },
      { kind: 'next', title: 'Why hills feel hard or easy' },
      { kind: 'next', title: 'Ride with a pacer' },
    ]);
  });

  it('press the app’s own controls, by the words the app has on them', () => {
    const { save, discard, keep } = END_RIDE_TEXT;
    for (const [script, words] of [
      [FIRST_RIDE_TUTORIAL, [save, discard, keep]],
      [
        NO_POWER_TUTORIAL,
        PAIRING_STEPS.filter(({ role }) => role === 'trainer').map((s) => s.label),
      ],
      [
        WORKOUTS_TUTORIAL,
        [
          START,
          END_AND_SAVE,
          save,
          CATEGORY_NAMES.recovery,
          lengthChoiceText(30),
          lengthOptionText(45),
        ],
      ],
    ] as const) {
      for (const each of words) expect(controlsOf(script)).toContain(`"${each}"`);
    }
    const labels = [...controlsOf(RIDE_SCREEN_TUTORIAL).matchAll(/"field":"([^"]+)"/gu)];
    expect(labels.length).toBeGreaterThan(2);
    const settings = source('views/settings/RideScreenGroup.tsx');
    for (const [, label = ''] of labels) expect(settings).toContain(`'${label}'`);
  });

  it('draw the road’s message and the trainer’s state in the app’s words', () => {
    const [title, ...reasons] = [
      ...new Set(
        cardsOf(NO_POWER_TUTORIAL)
          .filter((card) => card.kind === 'panel' && card.as === 'window')
          .flatMap(cardWords),
      ),
    ];
    expect(source('game/GameView.tsx')).toContain(`label="${title ?? ''}"`);
    const notices = [
      trainerRoadNotice({ ...NO_GAME_TRAINER, kind: 'workout' }, 'riding'),
      trainerRoadNotice({ ...NO_GAME_TRAINER, kind: 'not-controllable' }, 'riding'),
    ];
    expect(reasons).toHaveLength(2);
    for (const [at, reason] of reasons.entries()) {
      expect(notices[at]?.startsWith(`${reason},`)).toBe(true);
    }
    expect(cardsOf(NO_POWER_TUTORIAL).flatMap(cardWords)).toContain(
      `${TRAINER_NAME}: ${connectionWords('connected')}`,
    );
  });
});
