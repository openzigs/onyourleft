// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The games' sounds through the port — #3012: Delivery's throw, delivery,
 * miss, crash, hazard warnings and a car's engine
 * (`delivery/delivery-sounds.ts` decides which), each on the **game** bus
 * (`web-audio.ts` §`BUS_OF`), so the ride's cues, the menus' sounds and the
 * music are not touched.
 *
 * ## On by default in a round, and *Mute sounds* mutes them
 *
 * The owner's ruling of 2026-11-29 on #3012's pull request: Delivery's sounds
 * play **on by default during a round**, not tied to Settings' *Menu sounds*
 * (the effects bus, off by default), and the ride's *Mute sounds* mutes them
 * too. So they follow the ride's own sound choice (`cue-preference.ts`) for
 * its mute and its volume only, never for whether the ride's cues are turned
 * on: a rider who has never opened Settings hears them. The header's *Mute
 * all sound*, the master, silences them as it silences everything
 * (`web-audio.ts`), and is their mute for a rider whose ride sounds are off,
 * whose ride screen shows no *Mute sounds* (`GameView.tsx` §`sound`).
 *
 * ⚠️ **The volume is applied here, once**: the game bus stands at 1
 * (`web-audio.ts` §"The graph"), so each sound is scheduled at
 * {@link GAME_EFFECT_LEVEL} times the ride's *Sound volume*, and nothing else
 * multiplies it.
 *
 * ## The press, and the battery
 *
 * The context is made and resumed only inside a press (`web-audio.ts`
 * §"Where the context is created"), so {@link GameEffects.begin} is called
 * from the *Ride* press of a ride that runs a round, and from each press on
 * the ride's sound controls. It resumes nothing where the ride's sounds or the
 * master are muted then: a rider who hears none of these is not made to pay
 * for a running audio thread (#447's reason), and a sound asked for meanwhile
 * is dropped rather than scheduled on a suspended context. The press that
 * unmutes begins them. {@link GameEffects.release} lets the platform stop the
 * audio when the ride ends, exactly as `RideCues.release` does, and only for
 * effects that began.
 */

import type { CueOutput, GameEffectName } from './audio-port';
import { RIDE_CUE_LEVEL } from './audio-cues';
import type { CuePreference } from './cue-preference';

/**
 * The level the games' sounds are scheduled at, before the ride's *Sound
 * volume*: the ride's cues' own (`audio-cues.ts` §`RIDE_CUE_LEVEL`), so a game
 * sound is never louder than a cue a rider needs mid-ride.
 */
export const GAME_EFFECT_LEVEL = RIDE_CUE_LEVEL;

/** One ride's game sounds. */
export class GameEffects {
  readonly #output: CueOutput;
  readonly #masterMuted: () => boolean;
  #preference: Pick<CuePreference, 'muted' | 'volume'>;
  #begun = false;

  /**
   * `preference` is the ride's sound choice (only its mute and volume are
   * read); `masterMuted` reads the header's *Mute all sound* as it is stored.
   */
  constructor(
    output: CueOutput,
    preference: Pick<CuePreference, 'muted' | 'volume'>,
    masterMuted: () => boolean,
  ) {
    this.#output = output;
    this.#preference = preference;
    this.#masterMuted = masterMuted;
  }

  /** Inside a press, and only there. @see the module note */
  begin(): void {
    if (this.#preference.muted || this.#masterMuted()) return;
    this.#begun = true;
    this.#output.resume();
  }

  /** The rider changed the ride's sounds on its own screen: *Mute sounds* or *Sound volume*. */
  set(preference: Pick<CuePreference, 'muted' | 'volume'>): void {
    this.#preference = preference;
  }

  /** One game sound, on the game bus. Nothing before {@link begin}, after {@link release}, or muted. */
  play(name: GameEffectName): void {
    if (!this.#begun || this.#preference.muted) return;
    this.#output.playCue(name, GAME_EFFECT_LEVEL * this.#preference.volume);
  }

  /**
   * The ride is over and no workout holds the audio: let the platform stop
   * running it, if these sounds began it. @see CueOutput.suspend
   */
  release(): void {
    const began = this.#begun;
    this.#begun = false;
    if (began) this.#output.suspend();
  }

  /** The ride ended while a workout still holds the audio: play no more, and suspend nothing. */
  end(): void {
    this.#begun = false;
  }
}
