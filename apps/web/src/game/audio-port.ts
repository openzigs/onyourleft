// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the ride's non-speech sounds may ask of the platform's audio — #400.
 *
 * ## A port, because jsdom has no Web Audio
 *
 * `AudioContext` cannot be constructed meaningfully in the fast suite, and a
 * test that constructs the real one is a test that runs nowhere. So every
 * decision — when a tone starts, what pitch it is, that a mute silences it,
 * that a dropped sensor silences it, that it stops when the ride does — is
 * made in `audio-cues.ts` against THIS interface, and asserted against a double
 * that counts calls. `web-audio.ts` is the one file that names `AudioContext`,
 * and what it does with these five calls is the half only a person with
 * headphones can check: `docs/validation/0003-screen-reader-and-assistive-technology.md`
 * Part I, whose table is empty.
 *
 * ⚠️ **A `*-port.ts` on purpose**: `check:wiring` then requires every method
 * here to have a production caller (§4j, `WIRE003`), which is what stops a
 * mute or a stop being declared, implemented, tested — and called by nobody.
 *
 * ⚠️ **No dependency.** Web Audio is part of the platform, available in the
 * Android WebView, so this raises no licence question at all (CLAUDE.md §3).
 * And it is **not speech**: `window.speechSynthesis` is unsupported in the
 * Android WebView, and a tone is not a sentence.
 */

/**
 * The group ride's short sounds — #3306 (ADR 0101 D-5.2): one for each event
 * kind of `@onyourleft/domain` §`CUE_EVENT_KINDS`, and **one shared by every
 * correction**. Which kind plays which is `audio-cues.ts`
 * §`GROUP_RIDE_CUE_SOUND`; their shapes are `web-audio.ts`'s, and this
 * project's own.
 */
export type GroupRideCueName =
  | 'group-next-up'
  | 'group-your-pull'
  | 'group-pull-off'
  | 'group-coming-through'
  | 'group-ease'
  | 'group-last-wheel'
  | 'group-back-in-line'
  | 'group-hold-place'
  | 'group-line-up'
  | 'group-climb'
  | 'group-regroup'
  | 'group-drop-warning'
  | 'group-dropped'
  | 'group-coaching-fades'
  | 'group-correction';

/**
 * The ride's short sounds: the interval and distance sounds (#400), the
 * countdown's one note before a block changes (#3664) and the group ride's
 * (#3306). Their shapes are `web-audio.ts`'s, and this project's own.
 * A Delivery parcel's landing has none here: it is heard once, as the game
 * bus's `delivery-delivered` or `delivery-missed` (#3012), the owner's ruling
 * of 2026-12-09 on #4038.
 */
export type RideCueName = 'interval' | 'countdown' | 'distance' | GroupRideCueName;

/**
 * The menus' three short sounds — #946: a soft *select*, a *confirm* and a
 * *back*. Played only by `shell/menu-sounds.ts`, only after a press, never
 * during a ride; their shapes are `web-audio.ts`'s, and this project's own.
 */
export type MenuCueName = 'select' | 'confirm' | 'back';

/**
 * The games' short sounds — #3012: Delivery's throw, delivery, miss and
 * crash, each moving hazard's warning, and a car's engine as it pulls out
 * (#2992). Played by `game-effects.ts` on the **game** bus, during a
 * round only; their shapes are `web-audio.ts`'s, and this project's own.
 */
export type GameEffectName =
  | 'delivery-throw'
  | 'delivery-delivered'
  | 'delivery-missed'
  | 'delivery-crash'
  | 'hazard-dog'
  | 'hazard-car'
  | 'hazard-rider'
  | 'car-engine';

/** Every short sound the port can play. */
export type CueName = RideCueName | MenuCueName | GameEffectName;

export interface CueOutput {
  /**
   * Create the audio context if there is none, and resume it if it is
   * suspended. ⚠️ **Only ever called from inside a user gesture** — a browser
   * refuses audio that starts without one, silently, so an implementation that
   * relied on autoplay would pass every test and be dead in the product.
   *
   * Also where a volume or a mute chosen since the last sound reaches the
   * graph's buses (#2055) — the press that moved it is this call.
   */
  resume(): void;
  /**
   * Whether a context already exists and is `running` — #400's review. A panel
   * that comes back mid-workout asks this rather than calling {@link resume},
   * because it is not inside a press. ⚠️ **Never creates or resumes anything**:
   * `false` where there is no context, and `false` for a suspended one, which
   * only the rider's next press can fix.
   */
  isRunning(): boolean;
  /**
   * Set the graph's buses from the rider's mix as it is stored now — #2056:
   * called after a press on the header's mute or a volume on Settings, so a
   * sound already playing follows the choice at once rather than at the next
   * sound. ⚠️ **Never creates or resumes a context**: a mute pressed before any
   * sound has played must not start the platform's audio thread, and with no
   * graph there is nothing to set — the mix is read when the graph is built.
   */
  applyMix(): void;
  /**
   * Route the menus' music element into the music bus — #2058. Once per
   * element, and only after {@link resume}, inside the press that starts the
   * music; a no-op with no context. The bus stays at 0 until
   * {@link setMusicOn}.
   */
  attachMusic(element: HTMLMediaElement): void;
  /**
   * Ramp the music bus up to the rider's music level, or down to 0 — #2058.
   * A ramp, never a step; it never makes or resumes a context.
   */
  setMusicOn(on: boolean): void;
  /**
   * Let the platform stop running the audio — #447. Suspends a context that is
   * running and does nothing otherwise; never creates one.
   *
   * ⚠️ **Called only when neither a ride nor a workout is running**, and that
   * is the whole of the safety argument. An idle `running` context still runs
   * the platform's audio thread — work a phone on a handlebar pays for in
   * battery for the rest of the session — and a suspended one costs the next
   * ride nothing, because its *Ride* press calls {@link resume} inside the
   * gesture anyway. What it WOULD cost is a panel coming back mid-workout
   * ({@link isRunning} would say no, and the tone would wait for a press),
   * which is why a workout still running is never suspended under.
   */
  suspend(): void;
  /**
   * Whether our own context may be holding the platform's output stream open
   * — #2253: `undefined` while it may be (running, a resume asked for, or a
   * suspend asked for that has not landed), and otherwise how many times it
   * has been made or woken, a number that moves whenever it may have opened
   * again. Android's `isMusicActive()` counts that stream as music playing,
   * even with every sound stopped (measured on the tablet, #2357), so a
   * reading of the rider's player is believed only when this was a number at
   * the ask and the SAME number at the answer (`shell/other-player.ts`).
   * ⚠️ A question: it never creates, resumes or suspends anything.
   */
  quietToken(): number | undefined;
  /** Start the one continuous tone. A second call while one sounds moves it rather than adding one. */
  startTone(frequencyHz: number, gain: number): void;
  /** Move the tone that is sounding. */
  setTone(frequencyHz: number, gain: number): void;
  /** Stop the tone. Nothing is left sounding. */
  stopTone(): void;
  /** One short sound, at a gain. */
  playCue(cue: CueName, gain: number): void;
}
